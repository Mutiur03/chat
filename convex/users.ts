import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { avatarUrl, claimFile, cleanText, dropMember, refuse, requireUser, userByUid, viewer } from "./lib";
import { googleToken, serviceAccount } from "./google";

/** Called after every sign-in. Creates the profile the first time. */
export const ensure = mutation({
  args: { name: v.optional(v.string()) },
  handler: async (ctx, { name }) => {
    const uid = (await ctx.auth.getUserIdentity())?.subject;
    if (!uid) throw refuse("Not signed in");
    if (await userByUid(ctx, uid)) return;
    await ctx.db.insert("users", { uid, name: name?.trim().slice(0, 60) || "New user" });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const uid = await viewer(ctx);
    const user = uid ? await userByUid(ctx, uid) : null;
    return user && { id: user.uid, name: user.name, avatar_url: await avatarUrl(ctx, user) };
  },
});

// ponytail: everyone signed in can see every name and photo, up to 1000 people. Right for a small
// private group; a public launch needs contacts or invites, and search on the server.
export const list = query({
  args: {},
  handler: async (ctx) => {
    const uid = await viewer(ctx);
    if (!uid) return [];
    const users = (await ctx.db.query("users").take(1000)).filter((u) => u.uid !== uid);
    users.sort((a, b) => a.name.localeCompare(b.name));
    return Promise.all(users.map(async (u) => ({ id: u.uid, name: u.name, avatar_url: await avatarUrl(ctx, u) })));
  },
});

export const update = mutation({
  args: { name: v.optional(v.string()), avatar_key: v.optional(v.id("_storage")) },
  handler: async (ctx, { name, avatar_key }) => {
    const user = (await userByUid(ctx, await requireUser(ctx)))!;
    if (name !== undefined) await ctx.db.patch(user._id, { name: cleanText(name, 60, "Name") });
    if (!avatar_key) return;
    const file = await claimFile(ctx, avatar_key);
    if (!file.contentType?.startsWith("image/")) throw refuse("Profile photo must be an image");
    await ctx.db.patch(user._id, { avatar_key });
    if (user.avatar_key) await ctx.storage.delete(user.avatar_key);
  },
});

/** The app calls this once a minute while open, and with online = false when it goes to the background. */
export const seen = mutation({
  args: { online: v.boolean() },
  handler: async (ctx, { online }) => {
    const user_id = await requireUser(ctx);
    const row = await ctx.db.query("presence").withIndex("by_user", (q) => q.eq("user_id", user_id)).unique();
    if (row) await ctx.db.patch(row._id, { online, seen_at: Date.now() });
    else await ctx.db.insert("presence", { user_id, online, seen_at: Date.now() });
  },
});

// ponytail: each minute-beat refreshes this for everyone who is online. Fine for tens of people;
// past that, ask only about the people on screen.
export const presence = query({
  args: {},
  handler: async (ctx) => {
    if (!(await viewer(ctx))) return [];
    const rows = await ctx.db.query("presence").take(1000);
    return rows.map(({ user_id, seen_at, online }) => ({ user_id, seen_at, online }));
  },
});

/** A phone has one owner at a time, so a token moves when another account signs in on it. */
export const registerDevice = mutation({
  args: { token: v.string(), kind: v.union(v.literal("fcm"), v.literal("apns"), v.literal("apns_voip")) },
  handler: async (ctx, { token, kind }) => {
    const user_id = await requireUser(ctx);
    const row = await ctx.db.query("devices").withIndex("by_token", (q) => q.eq("token", token)).unique();
    if (row) await ctx.db.patch(row._id, { user_id, kind });
    else await ctx.db.insert("devices", { token, user_id, kind });
  },
});

export const removeDevices = mutation({
  args: { tokens: v.array(v.string()) },
  handler: async (ctx, { tokens }) => {
    const uid = await requireUser(ctx);
    for (const token of tokens) {
      const row = await ctx.db.query("devices").withIndex("by_token", (q) => q.eq("token", token)).unique();
      if (row?.user_id === uid) await ctx.db.delete(row._id);
    }
  },
});

export const block = mutation({
  args: { user_id: v.string(), blocked: v.boolean() },
  handler: async (ctx, { user_id, blocked }) => {
    const uid = await requireUser(ctx);
    if (uid === user_id) throw refuse("You cannot block yourself");
    const row = await ctx.db.query("blocks").withIndex("by_pair", (q) => q.eq("blocker_id", uid).eq("blocked_id", user_id)).unique();
    if (blocked && !row) await ctx.db.insert("blocks", { blocker_id: uid, blocked_id: user_id });
    if (!blocked && row) await ctx.db.delete(row._id);
  },
});

/** Whether I blocked them. Being blocked by them is never revealed. */
export const isBlocked = query({
  args: { user_id: v.string() },
  handler: async (ctx, { user_id }) => {
    const uid = await viewer(ctx);
    if (!uid) return false;
    return !!(await ctx.db.query("blocks").withIndex("by_pair", (q) => q.eq("blocker_id", uid).eq("blocked_id", user_id)).unique());
  },
});

/** Removes login, profile, devices and memberships. Sent messages stay, shown as "Deleted account". */
export const deleteAccount = action({
  args: {},
  handler: async (ctx) => {
    const uid = (await ctx.auth.getUserIdentity())?.subject;
    if (!uid) throw refuse("Not signed in");
    const account = serviceAccount();
    if (!account) throw refuse("Deleting accounts is not set up yet");
    // First, so a failure here leaves the account whole and the person can try again.
    const token = await googleToken(account, "https://www.googleapis.com/auth/identitytoolkit");
    await ctx.runMutation(internal.users.purge, { uid });
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${account.project_id}/accounts:delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ localId: uid }),
    });
    if (res.ok) return;
    const error = await res.text();
    if (error.includes("USER_NOT_FOUND")) return;
    console.error("Firebase delete", res.status, error);
    throw refuse("Your data is gone, but the login could not be removed. Try again.");
  },
});

export const purge = internalMutation({
  args: { uid: v.string() },
  handler: async (ctx, { uid }) => {
    const user = await userByUid(ctx, uid);
    if (user?.avatar_key) await ctx.storage.delete(user.avatar_key);
    if (user) await ctx.db.delete(user._id);
    for (const table of ["presence", "devices", "typing", "call_members"] as const) {
      const rows = await ctx.db.query(table).withIndex("by_user", (q) => q.eq("user_id", uid)).collect();
      for (const row of rows) await ctx.db.delete(row._id);
    }
    const mine = await ctx.db.query("blocks").withIndex("by_pair", (q) => q.eq("blocker_id", uid)).collect();
    const ofMe = await ctx.db.query("blocks").withIndex("by_blocked", (q) => q.eq("blocked_id", uid)).collect();
    for (const row of [...mine, ...ofMe]) await ctx.db.delete(row._id);
    const members = await ctx.db.query("members").withIndex("by_user", (q) => q.eq("user_id", uid)).collect();
    for (const m of members) {
      for (const status of ["ringing", "active"] as const) {
        const live = await ctx.db.query("calls").withIndex("by_conversation_status", (q) => q.eq("conversation_id", m.conversation_id).eq("status", status)).collect();
        const isDm = (await ctx.db.get(m.conversation_id))?.kind === "dm";
        for (const c of live) if (isDm) await ctx.db.patch(c._id, { status: c.answered_at ? "ended" : "missed", ended_at: Date.now() });
      }
      await dropMember(ctx, m);
    }
  },
});
