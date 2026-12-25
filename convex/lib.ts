import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/** An error whose text is safe to show to the user. Retrying the same request will not help. */
export const refuse = (message: string) => new ConvexError(message);

/** The signed-in person's id, or null. Queries answer with nothing instead of failing the screen. */
export async function viewer(ctx: QueryCtx) {
  const uid = (await ctx.auth.getUserIdentity())?.subject;
  // A login token outlives a deleted account by up to an hour, so the profile must exist too.
  return uid && (await userByUid(ctx, uid)) ? uid : null;
}

export async function requireUser(ctx: QueryCtx) {
  const uid = await viewer(ctx);
  if (!uid) throw refuse("Not signed in");
  return uid;
}

export const userByUid = (ctx: QueryCtx, uid: string) =>
  ctx.db.query("users").withIndex("by_uid", (q) => q.eq("uid", uid)).unique();

export const membership = (ctx: QueryCtx, conversation: Id<"conversations">, uid: string) =>
  ctx.db.query("members").withIndex("by_conversation_user", (q) => q.eq("conversation_id", conversation).eq("user_id", uid)).unique();

export const membersOf = (ctx: QueryCtx, conversation: Id<"conversations">) =>
  ctx.db.query("members").withIndex("by_conversation_user", (q) => q.eq("conversation_id", conversation)).collect();

export async function setOnline(ctx: MutationCtx, user_id: string, online: boolean) {
  const row = await ctx.db.query("presence").withIndex("by_user", (q) => q.eq("user_id", user_id)).unique();
  if (row) await ctx.db.patch(row._id, { online, seen_at: Date.now() });
  else await ctx.db.insert("presence", { user_id, online, seen_at: Date.now() });
}

export const deliveredUpTo = (m: Doc<"members">) => Math.max(m.last_read_at, m.last_delivered_at ?? 0);

/** Notes that this person got, or saw, everything in the chat so far. Writes nothing when nothing is new. */
export async function receive(ctx: MutationCtx, my: Doc<"members">, kind: "delivered" | "seen") {
  const { conversation_id, user_id } = my;
  const last = await ctx.db.query("messages").withIndex("by_conversation", (q) => q.eq("conversation_id", conversation_id)).order("desc").first();
  const up_to = last?._creationTime ?? 0;
  if (up_to <= (kind === "seen" ? my.last_read_at : deliveredUpTo(my))) return;
  await ctx.db.patch(my._id, kind === "seen" ? { last_read_at: up_to } : { last_delivered_at: up_to });
  await ctx.db.insert("receipts", { conversation_id, user_id, kind, up_to, at: Date.now() });
  if (kind === "seen") await setOnline(ctx, user_id, true); // nobody reads while offline
}

/** A message as the apps get it. */
export const messageForApp = (m: Doc<"messages">) => ({
  id: m.client_id,
  sender_id: m.sender_id,
  kind: m.kind,
  epoch: m.epoch ?? null,
  sealed: m.sealed ?? null,
  body: m.body ?? null,
  media_key: m.media_key ?? null,
  media_name: m.media_name ?? null,
  media_mime: m.media_mime ?? null,
  media_size: m.media_size ?? null,
  media_duration_ms: m.media_duration_ms ?? null,
  created_at: m._creationTime,
  deleted_at: m.deleted_at ?? null,
});

/** The messages this member may see: those from after they joined. */
export const visibleMessages = (ctx: QueryCtx, my: Doc<"members">) =>
  ctx.db.query("messages").withIndex("by_conversation", (q) => q.eq("conversation_id", my.conversation_id).gt("_creationTime", my._creationTime));

export const latestKey = (ctx: QueryCtx, conversation: Id<"conversations">) =>
  ctx.db.query("chat_keys").withIndex("by_conversation", (q) => q.eq("conversation_id", conversation)).order("desc").first();

/** Everyone in the chat now, with the key to lock things for them. */
export const peopleOf = async (ctx: QueryCtx, conversation: Id<"conversations">) =>
  Promise.all((await membersOf(ctx, conversation)).map(async ({ user_id }) => {
    const user = await userByUid(ctx, user_id);
    return { user_id, name: user?.name ?? "Deleted account", public_key: user?.public_key ?? null };
  }));

type Roster = Doc<"chat_keys">["roster"];
/** True when a key was locked for exactly the people who are in the chat now, with their present keys. */
export function fits(roster: Roster, people: { user_id: string; public_key: string | null }[]) {
  const now = people.filter((p) => p.public_key);
  return now.length === roster.length && now.every((p) => roster.some((r) => r.user_id === p.user_id && r.public_key === p.public_key));
}

/** The answer when a chat key is out of date. The app then makes a new one and tries again. */
export const STALE_KEY = "STALE_KEY" as const;
export async function isFresh(ctx: QueryCtx, conversation: Id<"conversations">, epoch: number) {
  const key = await latestKey(ctx, conversation);
  return key?.epoch === epoch && fits(key.roster, await peopleOf(ctx, conversation));
}

const blocks = (ctx: QueryCtx, a: string, b: string) =>
  ctx.db.query("blocks").withIndex("by_pair", (q) => q.eq("blocker_id", a).eq("blocked_id", b)).unique();

/** True when either side of a DM has blocked the other. Groups are never blocked. */
export async function dmBlocked(ctx: QueryCtx, conversation: Doc<"conversations">) {
  if (!conversation.dm_key) return false;
  const [a, b] = conversation.dm_key.split(":");
  return !!(await blocks(ctx, a, b)) || !!(await blocks(ctx, b, a));
}

export function cleanText(value: string, max: number, what: string) {
  const text = value.trim();
  if (!text || text.length > max) throw refuse(`${what} must be 1 to ${max} characters`);
  return text;
}

export const MAX_BYTES = 51 * 1024 * 1024; // 50 MB of file, and what encryption adds
/** Checks a finished upload. One file belongs to one message or profile, so deleting that never breaks another. */
export async function claimFile(ctx: MutationCtx, key: Id<"_storage">) {
  const file = await ctx.db.system.get(key);
  if (!file) throw refuse("The file was not uploaded");
  if (file.size > MAX_BYTES) throw refuse("Files can be up to 50 MB");
  const used =
    (await ctx.db.query("messages").withIndex("by_media", (q) => q.eq("media_key", key)).first()) ??
    (await ctx.db.query("users").withIndex("by_avatar", (q) => q.eq("avatar_key", key)).first());
  if (used) throw refuse("This file is already in use");
  return file;
}

export async function devicesOf(ctx: QueryCtx, uids: string[]) {
  const lists = await Promise.all(
    uids.map((uid) => ctx.db.query("devices").withIndex("by_user", (q) => q.eq("user_id", uid)).collect()),
  );
  return lists.flat().map(({ token, kind }) => ({ token, kind }));
}

/** A group must keep an admin after one leaves or deletes their account. */
export async function dropMember(ctx: MutationCtx, member: Doc<"members">) {
  await ctx.db.delete(member._id);
  if (member.role !== "admin") return;
  const left = await membersOf(ctx, member.conversation_id);
  if (left.some((m) => m.role === "admin")) return;
  const oldest = left.sort((a, b) => a._creationTime - b._creationTime)[0];
  if (oldest) await ctx.db.patch(oldest._id, { role: "admin" });
}
