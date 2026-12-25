import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalMutation, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { devicesOf, dmBlocked, isFresh, membership, membersOf, refuse, requireUser, STALE_KEY, userByUid, viewer } from "./lib";

const HOUR = 3600_000;
const RING_LIMIT = 60_000; // the apps stop ringing after 45 seconds by themselves

const over = (c: Doc<"calls">) => c.status !== "ringing" && c.status !== "active";
const inCall = (ctx: QueryCtx, call: Id<"calls">, uid: string) =>
  ctx.db.query("call_members").withIndex("by_call_user", (q) => q.eq("call_id", call).eq("user_id", uid)).unique();
async function liveCall(ctx: QueryCtx, conversation: Id<"conversations">) {
  for (const status of ["ringing", "active"] as const) {
    const call = await ctx.db.query("calls").withIndex("by_conversation_status", (q) => q.eq("conversation_id", conversation).eq("status", status)).first();
    if (call) return call;
  }
  return null;
}

const forApp = async (ctx: QueryCtx, c: Doc<"calls">) => ({
  id: c._id,
  conversation_id: c.conversation_id,
  caller_id: c.caller_id,
  caller_name: (await userByUid(ctx, c.caller_id))?.name ?? "Unknown",
  video: c.video,
  status: c.status,
  ready: !!c.meeting_id,
  created_at: c._creationTime,
  answered_at: c.answered_at ?? null,
  ended_at: c.ended_at ?? null,
});

/** My last 100 calls, newest first. The apps ring, stop and show history from this one live list. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const uid = await viewer(ctx);
    if (!uid) return [];
    const rows = await ctx.db.query("call_members").withIndex("by_user", (q) => q.eq("user_id", uid)).order("desc").take(100);
    const calls = await Promise.all(rows.map((r) => ctx.db.get(r.call_id)));
    return Promise.all(calls.filter((c) => c !== null).map((c) => forApp(ctx, c)));
  },
});

/** The finished calls of one chat, newest first, to show between its messages. */
// ponytail: only the last 100. Page them like messages if chats get more calls than that.
export const history = query({
  args: { conversation_id: v.id("conversations") },
  handler: async (ctx, { conversation_id }) => {
    const uid = await viewer(ctx);
    if (!uid || !(await membership(ctx, conversation_id, uid))) return [];
    const calls = await Promise.all(
      (["ended", "missed", "declined"] as const).map((status) =>
        ctx.db.query("calls").withIndex("by_conversation_status", (q) => q.eq("conversation_id", conversation_id).eq("status", status)).order("desc").take(100),
      ),
    );
    const newest = calls.flat().sort((a, b) => b._creationTime - a._creationTime).slice(0, 100);
    return Promise.all(newest.map((c) => forApp(ctx, c)));
  },
});

/** Is there a call to join in this chat? */
export const live = query({
  args: { conversation_id: v.id("conversations") },
  handler: async (ctx, { conversation_id }) => {
    const uid = await viewer(ctx);
    return !!uid && !!(await membership(ctx, conversation_id, uid)) && !!(await liveCall(ctx, conversation_id));
  },
});

type Session = { call_id: Id<"calls">; token: string; video: boolean; epoch: number };

export const start = action({
  args: { conversation_id: v.id("conversations"), video: v.boolean(), epoch: v.number() },
  handler: async (ctx, args): Promise<Session | typeof STALE_KEY> => {
    const begun = await ctx.runMutation(internal.calls.begin, args);
    if (begun === STALE_KEY) return begun;
    const { call_id, created } = begun;
    if (!created) return connect(ctx, call_id); // someone is already calling here
    try {
      const meeting = await realtimeKit("/meetings", { title: `call ${call_id}` });
      await ctx.runMutation(internal.calls.ready, { call_id, meeting_id: meeting.id });
      const session = await connect(ctx, call_id);
      await ctx.runMutation(internal.calls.ringPhones, { call_id });
      return session;
    } catch (e) {
      await ctx.runMutation(internal.calls.close, { call_id }); // do not leave a dead call ringing
      throw e;
    }
  },
});

export const join = action({
  args: { call_id: v.id("calls") },
  handler: (ctx, { call_id }): Promise<Session> => connect(ctx, call_id),
});

/** Marks the caller of this function as in the call and returns what their app needs to connect. */
async function connect(ctx: ActionCtx, call_id: Id<"calls">): Promise<Session> {
  const { meeting_id, video, epoch, uid, name } = await ctx.runMutation(internal.calls.enter, { call_id });
  const participant = await realtimeKit(`/meetings/${meeting_id}/participants`, {
    name,
    custom_participant_id: uid,
    preset_name: process.env.REALTIMEKIT_PRESET ?? "group_call_participant",
  });
  return { call_id, token: participant.token, video, epoch };
}

async function realtimeKit(path: string, body: unknown) {
  const { REALTIMEKIT_ACCOUNT_ID: account, REALTIMEKIT_APP_ID: app, REALTIMEKIT_API_TOKEN: token } = process.env;
  if (!account || !app || !token) throw refuse("Calling is not set up yet");
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/realtime/kit/${app}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.data) {
    console.error("RealtimeKit", res.status, JSON.stringify(result?.errors ?? result?.error));
    throw refuse("The call service did not respond");
  }
  return result.data;
}

async function end(ctx: MutationCtx, c: Doc<"calls">, status: "ended" | "missed" | "declined", by?: string) {
  await ctx.db.patch(c._id, { status, ended_at: Date.now() });
  const others = (await membersOf(ctx, c.conversation_id)).map((m) => m.user_id).filter((x) => x !== by);
  const devices = await devicesOf(ctx, others);
  if (!devices.length) return;
  await ctx.scheduler.runAfter(0, internal.push.send, {
    devices, push: { type: "callEnded", callId: c._id, reason: c.answered_at ? "remoteEnded" : "unanswered" },
  });
}

// Mutations run one after the other on the same rows, so two people calling each other at once
// end up in the same call.
export const begin = internalMutation({
  args: { conversation_id: v.id("conversations"), video: v.boolean(), epoch: v.number() },
  handler: async (ctx, { conversation_id, video, epoch }) => {
    const uid = await requireUser(ctx);
    const conversation = await ctx.db.get(conversation_id);
    if (!conversation || !(await membership(ctx, conversation_id, uid))) throw refuse("Not a member of this chat");
    if (await dmBlocked(ctx, conversation)) throw refuse("You cannot call this person");

    const old = await liveCall(ctx, conversation_id);
    if (old) {
      // ponytail: a crashed app never reports leaving, so stale answered calls are closed on the
      // next start. RealtimeKit webhooks would close them at once.
      const stale = old._creationTime < Date.now() - (old.status === "ringing" ? RING_LIMIT : 6 * HOUR);
      if (!stale && !(conversation.kind === "dm" && old.caller_id === uid)) return { call_id: old._id, created: false };
      await end(ctx, old, old.answered_at ? "ended" : "missed", uid);
    }
    if (!(await isFresh(ctx, conversation_id, epoch))) return STALE_KEY;
    const call_id = await ctx.db.insert("calls", { conversation_id, caller_id: uid, video, status: "ringing", epoch });
    for (const { user_id } of await membersOf(ctx, conversation_id)) {
      await ctx.db.insert("call_members", { call_id, user_id, joined_at: user_id === uid ? Date.now() : undefined });
    }
    await ctx.scheduler.runAfter(RING_LIMIT, internal.calls.close, { call_id });
    return { call_id, created: true };
  },
});

export const ready = internalMutation({
  args: { call_id: v.id("calls"), meeting_id: v.string() },
  handler: (ctx, { call_id, meeting_id }) => ctx.db.patch(call_id, { meeting_id }),
});

export const enter = internalMutation({
  args: { call_id: v.id("calls") },
  handler: async (ctx, { call_id }) => {
    const uid = await requireUser(ctx);
    const c = await ctx.db.get(call_id);
    if (!c || !(await membership(ctx, c.conversation_id, uid))) throw refuse("Call not found");
    if (over(c)) throw refuse("This call has ended");
    if (!c.meeting_id || c.epoch === undefined) throw refuse("The call is still starting, try again");
    const row = await inCall(ctx, call_id, uid);
    if (row) await ctx.db.patch(row._id, { joined_at: Date.now(), left_at: undefined });
    else await ctx.db.insert("call_members", { call_id, user_id: uid, joined_at: Date.now() });
    if (uid !== c.caller_id) await ctx.db.patch(call_id, { status: "active", answered_at: c.answered_at ?? Date.now() });
    return { meeting_id: c.meeting_id, video: c.video, epoch: c.epoch, uid, name: (await userByUid(ctx, uid))!.name };
  },
});

export const ringPhones = internalMutation({
  args: { call_id: v.id("calls") },
  handler: async (ctx, { call_id }) => {
    const c = (await ctx.db.get(call_id))!;
    if (over(c)) return;
    const others = (await membersOf(ctx, c.conversation_id)).map((m) => m.user_id).filter((x) => x !== c.caller_id);
    const devices = await devicesOf(ctx, others);
    if (!devices.length) return;
    const name = (await userByUid(ctx, c.caller_id))?.name ?? "Unknown";
    const group = (await ctx.db.get(c.conversation_id))?.title;
    await ctx.scheduler.runAfter(0, internal.push.send, {
      devices,
      push: {
        type: "incomingCall",
        event: {
          eventId: call_id, serverCallId: call_id, hasVideo: c.video,
          startedAt: new Date(c._creationTime).toISOString(),
          caller: { id: c.caller_id, displayName: group ? `${name} (${group})` : name },
          metadata: { conversationId: c.conversation_id },
        },
      },
    });
  },
});

/** Ends a call nobody answered: the time ran out, or it never got going. */
export const close = internalMutation({
  args: { call_id: v.id("calls") },
  handler: async (ctx, { call_id }) => {
    const c = await ctx.db.get(call_id);
    if (c?.status === "ringing") await end(ctx, c, "missed");
  },
});

/** Covers hang up, cancel and decline. */
export const leave = mutation({
  args: { call_id: v.id("calls") },
  handler: async (ctx, { call_id }) => {
    const uid = await requireUser(ctx);
    const c = await ctx.db.get(call_id);
    const row = await inCall(ctx, call_id, uid);
    if (!c || !row) throw refuse("Call not found");
    if (over(c)) return;
    await ctx.db.patch(row._id, { left_at: Date.now() });
    const isDm = (await ctx.db.get(c.conversation_id))?.kind === "dm";
    const everyone = await ctx.db.query("call_members").withIndex("by_call_user", (q) => q.eq("call_id", call_id)).collect();
    if (!isDm && everyone.some((m) => m.joined_at && !m.left_at)) return;
    await end(ctx, c, c.answered_at ? "ended" : uid === c.caller_id ? "missed" : "declined", uid);
  },
});
