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

export const avatarUrl = async (ctx: QueryCtx, user: Doc<"users"> | null) =>
  user?.avatar_key ? await ctx.storage.getUrl(user.avatar_key) : null;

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

export const MAX_BYTES = 50 * 1024 * 1024;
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
