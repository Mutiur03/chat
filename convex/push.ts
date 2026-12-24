// Push to Android (FCM v1) and iOS (APNs). Without credentials, sending is skipped.
import { importPKCS8, SignJWT } from "jose";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { googleToken, serviceAccount } from "./google";

const pushValidator = v.union(
  v.object({ type: v.literal("message"), title: v.string(), body: v.string(), conversationId: v.string() }),
  v.object({ type: v.literal("incomingCall"), event: v.any() }),
  v.object({ type: v.literal("callEnded"), callId: v.string(), reason: v.string() }),
);
type Push = Infer<typeof pushValidator>;

export const send = internalAction({
  args: {
    devices: v.array(v.object({ token: v.string(), kind: v.union(v.literal("fcm"), v.literal("apns"), v.literal("apns_voip")) })),
    push: pushValidator,
  },
  handler: async (ctx, { devices, push }) => {
    // iOS must show a call for every VoIP push, so callEnded is never sent there: the running
    // app sees it in its live call list, and an unanswered ring stops at its 45s timeout.
    const wanted = devices.filter(({ kind }) =>
      kind === "fcm" || (kind === "apns" && push.type === "message") || (kind === "apns_voip" && push.type === "incomingCall"));
    const account = serviceAccount();
    const google = account && wanted.some((d) => d.kind === "fcm")
      ? await googleToken(account, "https://www.googleapis.com/auth/firebase.messaging") : null;
    const apple = process.env.APNS_KEY && wanted.some((d) => d.kind !== "fcm") ? await appleToken() : null;
    await Promise.all(wanted.map(async ({ token, kind }) => {
      try {
        const alive = kind === "fcm"
          ? !google || (await sendFcm(account!.project_id, google, token, push))
          : !apple || (await sendApns(apple, token, kind === "apns_voip", push));
        if (!alive) await ctx.runMutation(internal.push.forget, { token });
      } catch (e) {
        console.error("push failed", e); // one bad device must not stop the others
      }
    }));
  },
});

export const forget = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const row = await ctx.db.query("devices").withIndex("by_token", (q) => q.eq("token", token)).unique();
    if (row) await ctx.db.delete(row._id);
  },
});

/** Returns false when the token is dead and should be forgotten. */
async function sendFcm(project: string, auth: string, token: string, push: Push): Promise<boolean> {
  const message = push.type === "message"
    ? {
      notification: { title: push.title, body: push.body },
      data: { conversationId: push.conversationId },
      android: { priority: "HIGH", notification: { channel_id: "messages", tag: push.conversationId } },
    }
    : {
      // expo-callkit-telecom reads these natively, even when the app is closed.
      data: {
        messageType: push.type,
        [push.type]: JSON.stringify(
          push.type === "incomingCall"
            ? push.event
            : { eventId: crypto.randomUUID(), serverCallId: push.callId, reason: push.reason },
        ),
      },
      android: { priority: "HIGH", ttl: "45s" },
    };
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token, ...message } }),
  });
  if (res.ok) return true;
  const error = await res.text();
  console.error("FCM", res.status, error);
  return !(res.status === 404 || error.includes("UNREGISTERED"));
}

async function appleToken() {
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: process.env.APNS_KEY_ID! })
    .setIssuer(process.env.APNS_TEAM_ID!)
    .setIssuedAt()
    .sign(await importPKCS8(process.env.APNS_KEY!.replace(/\\n/g, "\n"), "ES256"));
}

// Not tried yet: needs a paid Apple account. Apple only accepts HTTP/2 here.
async function sendApns(auth: string, token: string, voip: boolean, push: Push): Promise<boolean> {
  const payload = push.type === "message"
    ? {
      aps: { alert: { title: push.title, body: push.body }, sound: "default", "thread-id": push.conversationId },
      conversationId: push.conversationId,
    }
    : { incomingCall: push.type === "incomingCall" ? push.event : undefined };
  const host = process.env.APNS_PRODUCTION === "true" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
  const res = await fetch(`https://${host}/3/device/${token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${auth}`,
      "apns-topic": process.env.APNS_BUNDLE_ID! + (voip ? ".voip" : ""),
      "apns-push-type": voip ? "voip" : "alert",
      "apns-priority": "10",
      "apns-expiration": voip ? "0" : String(Math.floor(Date.now() / 1000) + 86_400),
    },
    body: JSON.stringify(payload),
  });
  if (res.ok) return true;
  const error = await res.text();
  console.error("APNs", res.status, error);
  return !(res.status === 410 || error.includes("BadDeviceToken"));
}
