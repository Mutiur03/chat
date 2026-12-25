import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// People are identified by their Firebase uid everywhere. Times are milliseconds.
export default defineSchema({
  users: defineTable({
    uid: v.string(),
    name: v.string(),
    avatar_key: v.optional(v.id("_storage")),
    public_key: v.optional(v.string()), // missing until the person opened an app with encryption
  })
    .index("by_uid", ["uid"])
    .index("by_avatar", ["avatar_key"]),

  // Apart from users, because it changes every minute and would refresh every screen that shows a name.
  presence: defineTable({ user_id: v.string(), seen_at: v.number(), online: v.boolean() }).index("by_user", ["user_id"]),

  conversations: defineTable({
    kind: v.union(v.literal("dm"), v.literal("group")),
    title: v.optional(v.string()), // groups only
    dm_key: v.optional(v.string()), // "smaller uid:larger uid": one DM per pair
    last_message_at: v.number(),
  }).index("by_dm_key", ["dm_key"]),

  members: defineTable({
    conversation_id: v.id("conversations"),
    user_id: v.string(),
    role: v.union(v.literal("admin"), v.literal("member")),
    last_read_at: v.number(), // everything up to this message time has been seen
    last_delivered_at: v.optional(v.number()), // the same for delivered; what was seen was delivered too
  })
    .index("by_user", ["user_id"])
    .index("by_conversation_user", ["conversation_id", "user_id"]),

  // When people got and saw messages. One row covers every message up to `up_to` that no earlier row covers.
  receipts: defineTable({
    conversation_id: v.id("conversations"),
    user_id: v.string(),
    kind: v.union(v.literal("delivered"), v.literal("seen")),
    up_to: v.number(),
    at: v.number(),
  }).index("by_user", ["user_id", "conversation_id", "kind", "up_to"]),

  // The key of a chat, by number. The server only ever has it locked, in key_shares. See docs/encryption.md.
  chat_keys: defineTable({
    conversation_id: v.id("conversations"),
    epoch: v.number(),
    creator_id: v.string(),
    roster: v.array(v.object({ user_id: v.string(), public_key: v.string() })), // who it was locked for
    commit: v.string(),
    signature: v.string(),
  }).index("by_conversation", ["conversation_id", "epoch"]),

  key_shares: defineTable({ chat_key_id: v.id("chat_keys"), user_id: v.string(), share: v.string() }).index("by_user", ["user_id"]),

  messages: defineTable({
    client_id: v.string(), // made by the app, so a retried send cannot duplicate
    conversation_id: v.id("conversations"),
    sender_id: v.string(),
    // Everything sent now is "sealed": what it says, and even what it is, only the members can read.
    kind: v.union(v.literal("sealed"), v.literal("text"), v.literal("image"), v.literal("file"), v.literal("voice")),
    epoch: v.optional(v.number()),
    sealed: v.optional(v.string()),
    media_key: v.optional(v.id("_storage")),
    // Only on messages from before encryption.
    body: v.optional(v.string()),
    media_name: v.optional(v.string()),
    media_mime: v.optional(v.string()),
    media_size: v.optional(v.number()),
    media_duration_ms: v.optional(v.number()),
    deleted_at: v.optional(v.number()),
  })
    .index("by_conversation", ["conversation_id"])
    .index("by_client_id", ["client_id"])
    .index("by_media", ["media_key"]),

  typing: defineTable({ conversation_id: v.id("conversations"), user_id: v.string(), at: v.number() })
    .index("by_conversation_user", ["conversation_id", "user_id"])
    .index("by_user", ["user_id"]),

  blocks: defineTable({ blocker_id: v.string(), blocked_id: v.string() })
    .index("by_pair", ["blocker_id", "blocked_id"])
    .index("by_blocked", ["blocked_id"]),

  reports: defineTable({
    reporter_id: v.string(),
    reported_id: v.optional(v.string()),
    conversation_id: v.id("conversations"),
    reason: v.string(),
  }),

  devices: defineTable({
    token: v.string(),
    user_id: v.string(),
    kind: v.union(v.literal("fcm"), v.literal("apns"), v.literal("apns_voip")),
  })
    .index("by_token", ["token"])
    .index("by_user", ["user_id"]),

  calls: defineTable({
    conversation_id: v.id("conversations"),
    caller_id: v.string(),
    video: v.boolean(),
    status: v.union(
      v.literal("ringing"), v.literal("active"), v.literal("ended"), v.literal("missed"), v.literal("declined"),
    ),
    meeting_id: v.optional(v.string()),
    epoch: v.optional(v.number()), // which chat key the sound and picture are encrypted with
    answered_at: v.optional(v.number()),
    ended_at: v.optional(v.number()),
  }).index("by_conversation_status", ["conversation_id", "status"]),

  call_members: defineTable({
    call_id: v.id("calls"),
    user_id: v.string(),
    joined_at: v.optional(v.number()),
    left_at: v.optional(v.number()),
  })
    .index("by_call_user", ["call_id", "user_id"])
    .index("by_user", ["user_id"]),
});
