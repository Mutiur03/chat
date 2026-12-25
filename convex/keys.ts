// Hands public keys and locked chat keys around. Nothing here can open a message. See docs/encryption.md.
import { v } from "convex/values";
import { isPublicKey } from "../src/lib/crypto";
import { mutation, query } from "./_generated/server";
import { fits, latestKey, membership, peopleOf, refuse, requireUser, STALE_KEY, userByUid, viewer } from "./lib";

const isBase64 = (text: string, bytes: number) => /^[A-Za-z0-9+/]+=*$/.test(text) && text.length === Math.ceil(bytes / 3) * 4;

/** Sets my public key when I have none, or a new one after the recovery code was lost. Returns the one that counts. */
export const setMine = mutation({
  args: { public_key: v.string(), replace: v.boolean() },
  handler: async (ctx, { public_key, replace }) => {
    const user = (await userByUid(ctx, await requireUser(ctx)))!;
    if (!isPublicKey(public_key)) throw refuse("Invalid key");
    if (user.public_key && !replace) return user.public_key;
    await ctx.db.patch(user._id, { public_key });
    return public_key;
  },
});

/** My public key as the server has it. Changes when I start over on another device. */
export const myPublicKey = query({
  args: {},
  handler: async (ctx) => {
    const uid = await viewer(ctx);
    return uid ? ((await userByUid(ctx, uid))?.public_key ?? null) : null;
  },
});

/** Every chat key that was locked for me. */
// ponytail: all of them at once, one row per chat and change of members. Page it past a few thousand.
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const uid = await viewer(ctx);
    if (!uid) return [];
    const shares = await ctx.db.query("key_shares").withIndex("by_user", (q) => q.eq("user_id", uid)).collect();
    return Promise.all(shares.map(async ({ chat_key_id, share }) => {
      const { conversation_id, epoch, creator_id, roster, commit, signature } = (await ctx.db.get(chat_key_id))!;
      return { conversation_id, epoch, creator_id, roster, commit, signature, share };
    }));
  },
});

/** What is needed to make the next chat key. */
export const state = query({
  args: { conversation_id: v.id("conversations") },
  handler: async (ctx, { conversation_id }) => {
    const uid = await viewer(ctx);
    if (!uid || !(await membership(ctx, conversation_id, uid))) return null;
    const [key, people] = await Promise.all([latestKey(ctx, conversation_id), peopleOf(ctx, conversation_id)]);
    return { epoch: key?.epoch ?? 0, fresh: !!key && fits(key.roster, people), people };
  },
});

export const rotate = mutation({
  args: {
    conversation_id: v.id("conversations"),
    epoch: v.number(),
    creator_id: v.string(),
    roster: v.array(v.object({ user_id: v.string(), public_key: v.string() })),
    commit: v.string(),
    signature: v.string(),
    shares: v.array(v.object({ user_id: v.string(), share: v.string() })),
  },
  handler: async (ctx, { shares, ...key }) => {
    const uid = await requireUser(ctx);
    if (!(await membership(ctx, key.conversation_id, uid))) throw refuse("You can no longer send messages here.");
    // Someone else was faster, or the members changed while this key was made.
    if (key.epoch !== ((await latestKey(ctx, key.conversation_id))?.epoch ?? 0) + 1) return STALE_KEY;
    if (!fits(key.roster, await peopleOf(ctx, key.conversation_id))) return STALE_KEY;
    const complete = shares.length === key.roster.length && key.roster.every((p) => shares.some((s) => s.user_id === p.user_id));
    if (key.creator_id !== uid || !complete || !isBase64(key.commit, 32) || !isBase64(key.signature, 64) || shares.some((s) => !isBase64(s.share, 104))) {
      throw refuse("Invalid key");
    }
    const chat_key_id = await ctx.db.insert("chat_keys", key);
    for (const { user_id, share } of shares) await ctx.db.insert("key_shares", { chat_key_id, user_id, share });
  },
});
