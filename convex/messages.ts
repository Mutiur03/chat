import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalQuery, mutation, query } from "./_generated/server";
import { claimFile, deliveredUpTo, devicesOf, dmBlocked, isFresh, membership, membersOf, messageForApp, receive, refuse, requireUser, setOnline, STALE_KEY, userByUid, viewer, visibleMessages } from "./lib";

/** Newest first. */
export const list = query({
  args: { conversation_id: v.id("conversations"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { conversation_id, paginationOpts }) => {
    const uid = await viewer(ctx);
    const my = uid && (await membership(ctx, conversation_id, uid));
    if (!my) return { page: [], isDone: true, continueCursor: "" };
    const result = await visibleMessages(ctx, my).order("desc").paginate(paginationOpts);
    return { ...result, page: result.page.map(messageForApp) };
  },
});

/** Who got and saw one of my messages, and when. Null for anyone else's message. */
export const receipts = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const uid = await viewer(ctx);
    const m = await ctx.db.query("messages").withIndex("by_client_id", (q) => q.eq("client_id", id)).unique();
    if (!uid || !m || m.sender_id !== uid || !(await membership(ctx, m.conversation_id, uid))) return null;
    const sent_at = m._creationTime;
    const people = (await membersOf(ctx, m.conversation_id)).filter((x) => x.user_id !== uid && x._creationTime < sent_at);
    return {
      sent_at,
      people: await Promise.all(people.map(async (x) => {
        const first = async (kind: "delivered" | "seen") =>
          (await ctx.db.query("receipts")
            .withIndex("by_user", (q) => q.eq("user_id", x.user_id).eq("conversation_id", m.conversation_id).eq("kind", kind).gte("up_to", sent_at))
            .first())?.at ?? null;
        const user = await userByUid(ctx, x.user_id);
        const seen_at = await first("seen");
        return {
          user_id: x.user_id, name: user?.name ?? "Deleted account", avatar_key: user?.avatar_key ?? null,
          // The times are null for messages from before they were recorded.
          seen: x.last_read_at >= sent_at, seen_at,
          delivered: deliveredUpTo(x) >= sent_at, delivered_at: (await first("delivered")) ?? seen_at,
        };
      })),
    };
  },
});

/** The file, when the caller may read it: from a chat they are in now, or a profile photo. */
export const readableFile = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const uid = await viewer(ctx);
    const key = ctx.db.system.normalizeId("_storage", args.key);
    if (!uid || !key) return null;
    const m = await ctx.db.query("messages").withIndex("by_media", (q) => q.eq("media_key", key)).first();
    if (m) return (await membership(ctx, m.conversation_id, uid)) ? key : null;
    // Everyone signed in sees everyone's name and photo, see users.list.
    return (await ctx.db.query("users").withIndex("by_avatar", (q) => q.eq("avatar_key", key)).first()) ? key : null;
  },
});

/** Where to upload a file: for a chat, or for a profile photo when no chat is given. */
// ponytail: an upload that is never sent stays in storage. Add a daily clean-up if storage grows.
export const uploadUrl = mutation({
  args: { conversation_id: v.optional(v.id("conversations")) },
  handler: async (ctx, { conversation_id }) => {
    const uid = await requireUser(ctx);
    if (conversation_id && !(await membership(ctx, conversation_id, uid))) throw refuse("You can no longer send messages here.");
    return ctx.storage.generateUploadUrl();
  },
});

/** Takes only sealed messages. What is in them is checked by the apps that open them: the server cannot. */
export const send = mutation({
  args: {
    id: v.string(),
    conversation_id: v.id("conversations"),
    epoch: v.number(),
    sealed: v.string(),
    media_key: v.optional(v.id("_storage")),
  },
  handler: async (ctx, { id, conversation_id, epoch, sealed, media_key }) => {
    const sender_id = await requireUser(ctx);
    const my = await membership(ctx, conversation_id, sender_id);
    const conversation = await ctx.db.get(conversation_id);
    if (!my || !conversation || (await dmBlocked(ctx, conversation))) throw refuse("You can no longer send messages here.");

    if (!id || id.length > 64) throw refuse("Invalid message");
    const sent = await ctx.db.query("messages").withIndex("by_client_id", (q) => q.eq("client_id", id)).unique();
    if (sent?.sender_id === sender_id && sent.conversation_id === conversation_id) return; // an earlier try got through
    if (sent) throw refuse("Invalid message");

    if (sealed.length < 100 || sealed.length > 32_000 || !/^[A-Za-z0-9+/]+=*$/.test(sealed)) throw refuse("Invalid message");
    if (!(await isFresh(ctx, conversation_id, epoch))) return STALE_KEY;
    if (media_key) await claimFile(ctx, media_key);
    await receive(ctx, my, "seen"); // whoever answers has seen what came before
    const messageId = await ctx.db.insert("messages", { client_id: id, conversation_id, sender_id, kind: "sealed", epoch, sealed, media_key });
    const at = (await ctx.db.get(messageId))!._creationTime;
    await ctx.db.patch(conversation_id, { last_message_at: at });
    await ctx.db.patch(my._id, { last_read_at: at });
    await setOnline(ctx, sender_id, true);

    const others = (await membersOf(ctx, conversation_id)).map((m) => m.user_id).filter((x) => x !== sender_id);
    const devices = await devicesOf(ctx, others);
    if (!devices.length) return;
    const name = (await userByUid(ctx, sender_id))!.name;
    await ctx.scheduler.runAfter(0, internal.push.send, {
      devices,
      push: {
        type: "message", conversationId: conversation_id,
        // Google and Apple carry this, and we cannot read the message anyway.
        title: conversation.title ?? name, body: conversation.title ? `${name}: New message` : "New message",
      },
    });
  },
});

export const remove = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const uid = await requireUser(ctx);
    const m = await ctx.db.query("messages").withIndex("by_client_id", (q) => q.eq("client_id", id)).unique();
    if (!m || m.sender_id !== uid) throw refuse("Only the sender can delete a message");
    if (m.deleted_at) return;
    if (m.media_key) await ctx.storage.delete(m.media_key);
    await ctx.db.patch(m._id, {
      deleted_at: Date.now(), epoch: undefined, sealed: undefined, body: undefined, media_key: undefined, media_name: undefined,
      media_mime: undefined, media_size: undefined, media_duration_ms: undefined,
    });
  },
});
