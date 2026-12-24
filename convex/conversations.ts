import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { avatarUrl, cleanText, deliveredUpTo, dropMember, membership, membersOf, receive, refuse, requireUser, userByUid, viewer } from "./lib";

/** My chats, newest first, with the last message and the unread count (stops at 100). */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const uid = await viewer(ctx);
    if (!uid) return [];
    const memberships = await ctx.db.query("members").withIndex("by_user", (q) => q.eq("user_id", uid)).collect();
    const rows = await Promise.all(
      memberships.map(async (my) => {
        const c = (await ctx.db.get(my.conversation_id))!;
        const messages = () => ctx.db.query("messages").withIndex("by_conversation", (q) => q.eq("conversation_id", c._id));
        const last = await messages().order("desc").first();
        const calls = await Promise.all(
          (["ringing", "active", "ended", "missed", "declined"] as const).map((status) =>
            ctx.db.query("calls").withIndex("by_conversation_status", (q) => q.eq("conversation_id", c._id).eq("status", status)).order("desc").first(),
          ),
        );
        const call = calls.filter((x) => x !== null).sort((a, b) => b._creationTime - a._creationTime)[0];
        const recent = await ctx.db
          .query("messages")
          .withIndex("by_conversation", (q) => q.eq("conversation_id", c._id).gt("_creationTime", my.last_read_at))
          .take(100);
        const otherId = c.dm_key?.split(":").find((x) => x !== uid);
        const people = last?.sender_id === uid && !last.deleted_at ? (await membersOf(ctx, c._id)).filter((m) => m.user_id !== uid) : [];
        const other = otherId ? await userByUid(ctx, otherId) : null;
        return {
          id: c._id,
          kind: c.kind,
          title: c.title ?? other?.name ?? "Deleted account",
          avatar_url: await avatarUrl(ctx, other),
          other_id: other?.uid ?? null,
          last_message_at: Math.max(c.last_message_at, call?._creationTime ?? 0),
          last_sender_id: last?.sender_id ?? null,
          last_kind: last?.kind ?? null,
          last_body: last?.body?.slice(0, 200) ?? null,
          last_deleted: !!last?.deleted_at,
          /** How far my own last message got. Null when the last message is not mine. */
          last_status: !last || !people.length ? null
            : people.every((m) => m.last_read_at >= last._creationTime) ? ("seen" as const)
            : people.every((m) => deliveredUpTo(m) >= last._creationTime) ? ("delivered" as const) : ("sent" as const),
          /** Set when the newest thing in the chat is a call. */
          last_call: call && call._creationTime > (last?._creationTime ?? 0) ? { caller_id: call.caller_id, video: call.video, status: call.status } : null,
          unread: recent.filter((m) => m.sender_id !== uid && !m.deleted_at).length,
        };
      }),
    );
    return rows.sort((a, b) => b.last_message_at - a.last_message_at);
  },
});

export const members = query({
  args: { conversation_id: v.id("conversations") },
  handler: async (ctx, { conversation_id }) => {
    const uid = await viewer(ctx);
    if (!uid || !(await membership(ctx, conversation_id, uid))) return [];
    const rows = (await membersOf(ctx, conversation_id)).sort((a, b) => a._creationTime - b._creationTime);
    return Promise.all(
      rows.map(async (m) => {
        const user = await userByUid(ctx, m.user_id);
        return {
          user_id: m.user_id, role: m.role, last_read_at: m.last_read_at, last_delivered_at: deliveredUpTo(m),
          name: user?.name ?? "Deleted account", avatar_url: await avatarUrl(ctx, user),
        };
      }),
    );
  },
});

async function addPeople(ctx: MutationCtx, conversation_id: Id<"conversations">, uids: string[], role: "admin" | "member" = "member") {
  if (uids.length > 200) throw refuse("Too many people at once");
  for (const user_id of new Set(uids)) {
    if (!(await userByUid(ctx, user_id)) || (await membership(ctx, conversation_id, user_id))) continue;
    await ctx.db.insert("members", { conversation_id, user_id, role, last_read_at: Date.now() });
  }
}

export const createDm = mutation({
  args: { other: v.string() },
  handler: async (ctx, { other }) => {
    const uid = await requireUser(ctx);
    if (other === uid || !(await userByUid(ctx, other))) throw refuse("Person not found");
    const dm_key = [uid, other].sort().join(":");
    const found = await ctx.db.query("conversations").withIndex("by_dm_key", (q) => q.eq("dm_key", dm_key)).unique();
    const id = found?._id ?? (await ctx.db.insert("conversations", { kind: "dm", dm_key, last_message_at: Date.now() }));
    await addPeople(ctx, id, [uid, other]);
    return id;
  },
});

export const createGroup = mutation({
  args: { title: v.string(), user_ids: v.array(v.string()) },
  handler: async (ctx, { title, user_ids }) => {
    const uid = await requireUser(ctx);
    const id = await ctx.db.insert("conversations", {
      kind: "group", title: cleanText(title, 80, "Group name"), last_message_at: Date.now(),
    });
    await addPeople(ctx, id, [uid], "admin");
    await addPeople(ctx, id, user_ids);
    return id;
  },
});

async function requireGroup(ctx: MutationCtx, id: Id<"conversations">, needAdmin: boolean) {
  const uid = await requireUser(ctx);
  const my = await membership(ctx, id, uid);
  if (!my || (await ctx.db.get(id))?.kind !== "group") throw refuse("Not your group");
  if (needAdmin && my.role !== "admin") throw refuse("Only group admins can do this");
  return uid;
}

export const addMembers = mutation({
  args: { conversation_id: v.id("conversations"), user_ids: v.array(v.string()) },
  handler: async (ctx, { conversation_id, user_ids }) => {
    await requireGroup(ctx, conversation_id, true);
    await addPeople(ctx, conversation_id, user_ids);
  },
});

/** Admins remove anyone; everyone can remove themselves (leave). */
export const removeMember = mutation({
  args: { conversation_id: v.id("conversations"), user_id: v.string() },
  handler: async (ctx, { conversation_id, user_id }) => {
    const uid = await requireGroup(ctx, conversation_id, false);
    if (user_id !== uid) await requireGroup(ctx, conversation_id, true);
    const target = await membership(ctx, conversation_id, user_id);
    if (target) await dropMember(ctx, target);
  },
});

export const rename = mutation({
  args: { conversation_id: v.id("conversations"), title: v.string() },
  handler: async (ctx, { conversation_id, title }) => {
    await requireGroup(ctx, conversation_id, true);
    await ctx.db.patch(conversation_id, { title: cleanText(title, 80, "Group name") });
  },
});

export const markRead = mutation({
  args: { conversation_id: v.id("conversations") },
  handler: async (ctx, { conversation_id }) => {
    const my = await membership(ctx, conversation_id, await requireUser(ctx));
    if (my) await receive(ctx, my, "seen");
  },
});

/** The app has everything that was sent to me so far, in all my chats. */
export const markDelivered = mutation({
  args: {},
  handler: async (ctx) => {
    const uid = await requireUser(ctx);
    const rows = await ctx.db.query("members").withIndex("by_user", (q) => q.eq("user_id", uid)).collect();
    for (const my of rows) await receive(ctx, my, "delivered");
  },
});

export const setTyping = mutation({
  args: { conversation_id: v.id("conversations"), typing: v.boolean() },
  handler: async (ctx, { conversation_id, typing }) => {
    const user_id = await requireUser(ctx);
    if (!(await membership(ctx, conversation_id, user_id))) return;
    const row = await ctx.db.query("typing").withIndex("by_conversation_user", (q) => q.eq("conversation_id", conversation_id).eq("user_id", user_id)).unique();
    if (!typing) return void (row && (await ctx.db.delete(row._id)));
    if (row) await ctx.db.patch(row._id, { at: Date.now() });
    else await ctx.db.insert("typing", { conversation_id, user_id, at: Date.now() });
  },
});

export const typing = query({
  args: { conversation_id: v.id("conversations") },
  handler: async (ctx, { conversation_id }) => {
    const uid = await viewer(ctx);
    if (!uid || !(await membership(ctx, conversation_id, uid))) return [];
    const rows = await ctx.db.query("typing").withIndex("by_conversation_user", (q) => q.eq("conversation_id", conversation_id)).collect();
    return rows.filter((r) => r.user_id !== uid).map(({ user_id, at }) => ({ user_id, at }));
  },
});

export const report = mutation({
  args: { conversation_id: v.id("conversations"), reported_id: v.optional(v.string()), reason: v.string() },
  handler: async (ctx, { conversation_id, reported_id, reason }) => {
    const reporter_id = await requireUser(ctx);
    if (!(await membership(ctx, conversation_id, reporter_id))) throw refuse("Not a member of this chat");
    await ctx.db.insert("reports", { reporter_id, reported_id, conversation_id, reason: cleanText(reason, 1000, "Report") });
  },
});
