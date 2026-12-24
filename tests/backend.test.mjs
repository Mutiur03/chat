// Runs against the Convex dev deployment with throwaway Firebase logins: npm run test:backend
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ConvexClient, ConvexHttpClient } from "convex/browser";
import { anyApi as api } from "convex/server";

const { EXPO_PUBLIC_CONVEX_URL: url, EXPO_PUBLIC_FIREBASE_API_KEY: key } = process.env;
const run = Date.now();
let ann, bob, cat;

async function signUp(name) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${name}-${run}@test.example.com`.toLowerCase(), password: randomUUID(), returnSecureToken: true }),
  });
  const login = await res.json();
  assert.ok(res.ok, JSON.stringify(login.error));
  const client = new ConvexHttpClient(url, { logger: false });
  client.setAuth(login.idToken);
  await client.mutation(api.users.ensure, { name });
  const q = (fn, args = {}) => client.query(fn, args), m = (fn, args = {}) => client.mutation(fn, args), a = (fn, args = {}) => client.action(fn, args);
  return { id: login.localId, token: login.idToken, q, m, a };
}
const list = async (u, conversation_id) => (await u.q(api.messages.list, { conversation_id, paginationOpts: { numItems: 50, cursor: null } })).page;
const text = (conversation_id, body) => ({ id: randomUUID(), conversation_id, kind: "text", body });
const refused = (promise, pattern = /./) => assert.rejects(promise, (e) => typeof e.data === "string" && pattern.test(e.data));
const dm = (a, b) => a.m(api.conversations.createDm, { other: b.id });

before(async () => {
  [ann, bob, cat] = await Promise.all(["Ann", "Bob", "Cat"].map(signUp));
});
after(() => Promise.all([ann, bob, cat].filter(Boolean).map((u) => u.a(api.users.deleteAccount))));

test("DM: one per pair, private to its two members, retry does not duplicate", async () => {
  const id = await dm(ann, bob);
  assert.equal(await dm(bob, ann), id);
  const msg = text(id, "hello");
  await ann.m(api.messages.send, msg);
  await ann.m(api.messages.send, msg);
  assert.equal((await list(bob, id)).length, 1);
  assert.equal((await list(bob, id))[0].sender_id, ann.id);
  assert.equal((await list(cat, id)).length, 0);
  await refused(cat.m(api.messages.send, text(id, "intruder")));
  await refused(bob.m(api.messages.send, { ...msg, body: "take over" }));
  await refused(ann.m(api.messages.send, text(id, "   ")));
  await refused(ann.m(api.messages.send, text(id, "x".repeat(4001))));

  const row = async () => (await bob.q(api.conversations.mine)).find((c) => c.id === id);
  assert.deepEqual([(await row()).title, (await row()).unread, (await row()).last_body], ["Ann", 1, "hello"]);
  await bob.m(api.conversations.markRead, { conversation_id: id });
  assert.equal((await row()).unread, 0);

  await refused(bob.m(api.messages.remove, { id: msg.id }));
  await ann.m(api.messages.remove, { id: msg.id });
  assert.equal((await list(bob, id))[0].body, null);
  assert.equal((await row()).last_deleted, true);
});

test("ticks: sent, delivered, seen, with the time of each", async () => {
  const conversation_id = await ann.m(api.conversations.createGroup, { title: "Ticks", user_ids: [bob.id, cat.id] });
  const msg = text(conversation_id, "tick");
  await ann.m(api.messages.send, msg);
  const status = async () => (await ann.q(api.conversations.mine)).find((c) => c.id === conversation_id).last_status;
  const of = async (u) => (await ann.q(api.messages.receipts, { id: msg.id })).people.find((p) => p.user_id === u.id);
  assert.equal(await status(), "sent");
  await bob.m(api.conversations.markDelivered);
  assert.equal(await status(), "sent", "not everyone has it yet");
  await cat.m(api.conversations.markRead, { conversation_id });
  assert.equal(await status(), "delivered");
  const b = await of(bob), c = await of(cat);
  assert.ok(b.delivered && b.delivered_at && !b.seen && b.seen_at === null);
  assert.ok(c.seen && c.seen_at && c.delivered_at === c.seen_at);

  await bob.m(api.messages.send, text(conversation_id, "answer")); // answering counts as seeing
  const later = await of(bob);
  assert.ok(later.seen && later.seen_at >= b.delivered_at && later.delivered_at === b.delivered_at);
  await bob.m(api.messages.send, text(conversation_id, "more"));
  assert.equal((await of(bob)).seen_at, later.seen_at, "the first time stays");
  assert.equal(await bob.q(api.messages.receipts, { id: msg.id }), null, "only the sender can look");
});

test("online: reading and writing count, and leaving is noted", async () => {
  const conversation_id = await dm(ann, bob);
  const online = async (u) => (await cat.q(api.users.presence)).find((p) => p.user_id === u.id)?.online;
  for (const u of [ann, bob]) assert.ok(Math.abs((await u.m(api.users.seen, { online: false })) - Date.now()) < 120_000);
  assert.deepEqual([await online(ann), await online(bob)], [false, false]);
  await ann.m(api.messages.send, text(conversation_id, "here"));
  assert.deepEqual([await online(ann), await online(bob)], [true, false]);
  await bob.m(api.conversations.markRead, { conversation_id });
  assert.equal(await online(bob), true);
});

test("signed-out callers get nothing, and server-only functions are closed", async () => {
  const anon = new ConvexHttpClient(url, { logger: false });
  for (const fn of [api.users.list, api.conversations.mine, api.calls.mine, api.users.presence]) assert.deepEqual(await anon.query(fn, {}), []);
  await refused(anon.mutation(api.conversations.createDm, { other: bob.id }), /Not signed in/);
  await assert.rejects(ann.m(api.users.purge, { uid: bob.id }));
  await assert.rejects(ann.a(api.push.send, { devices: [], push: { type: "callEnded", callId: "x", reason: "x" } }));
  const forged = new ConvexHttpClient(url, { logger: false });
  forged.setAuth(ann.token.slice(0, -6) + "AAAAAA");
  await assert.rejects(forged.query(api.users.me, {}));
});

test("blocking stops messages and calls both ways", async () => {
  const id = await dm(ann, cat);
  await ann.m(api.users.block, { user_id: cat.id, blocked: true });
  await refused(cat.m(api.messages.send, text(id, "hi")));
  await refused(ann.m(api.messages.send, text(id, "hi")));
  await refused(cat.a(api.calls.start, { conversation_id: id, video: false }), /cannot call/);
  assert.equal(await cat.q(api.users.isBlocked, { user_id: ann.id }), false, "cannot see who blocked you");
  await ann.m(api.users.block, { user_id: cat.id, blocked: false });
  await cat.m(api.messages.send, text(id, "hi"));
});

test("groups: only admins manage, an admin always remains", async () => {
  const conversation_id = await ann.m(api.conversations.createGroup, { title: "Trip", user_ids: [bob.id] });
  await refused(bob.m(api.conversations.addMembers, { conversation_id, user_ids: [cat.id] }));
  await refused(bob.m(api.conversations.rename, { conversation_id, title: "Mine" }));
  await refused(bob.m(api.conversations.removeMember, { conversation_id, user_id: ann.id }));
  await ann.m(api.conversations.addMembers, { conversation_id, user_ids: [cat.id] });
  await ann.m(api.conversations.removeMember, { conversation_id, user_id: ann.id });
  assert.deepEqual((await bob.q(api.conversations.members, { conversation_id })).map((m) => m.role), ["admin", "member"]);
  assert.deepEqual(await ann.q(api.conversations.members, { conversation_id }), []);
  await refused(ann.m(api.messages.send, text(conversation_id, "still here?")));
});

test("files: only members upload, one file per message, deleting the message removes the file", async () => {
  const conversation_id = await dm(ann, bob);
  await refused(cat.m(api.messages.uploadUrl, { conversation_id }));
  const upload = async (type) => {
    const to = await ann.m(api.messages.uploadUrl, { conversation_id });
    return (await (await fetch(to, { method: "POST", headers: { "Content-Type": type }, body: "hello" })).json()).storageId;
  };
  const media_key = await upload("text/plain");
  const msg = { id: randomUUID(), conversation_id, kind: "file", media_key, media_name: "a.txt", media_mime: "text/plain" };
  await ann.m(api.messages.send, msg);
  const got = (await list(bob, conversation_id))[0];
  assert.deepEqual([got.media_name, got.media_size], ["a.txt", 5]);
  const get = (key, u) => fetch(`${url.replace(".cloud", ".site")}/file/${key}`, { headers: u ? { Authorization: `Bearer ${u.token}` } : {} });
  const file = await get(media_key, bob);
  assert.deepEqual([file.status, file.headers.get("content-type"), await file.text()], [200, "text/plain", "hello"]);
  assert.equal((await get(media_key)).status, 404, "a link without a login is worth nothing");
  assert.equal((await get(media_key, cat)).status, 404, "not in this chat");
  assert.equal((await get("nonsense", bob)).status, 404);
  assert.ok(!JSON.stringify([got, await bob.q(api.users.list), await bob.q(api.conversations.mine)]).includes("http"), "no storage links");
  await refused(bob.m(api.messages.send, { ...msg, id: randomUUID() }), /already in use/);
  await refused(ann.m(api.users.update, { avatar_key: await upload("text/plain") }), /image/);
  await ann.m(api.users.update, { avatar_key: await upload("image/png") });
  const { avatar_key } = (await bob.q(api.conversations.mine)).find((c) => c.id === conversation_id);
  assert.deepEqual([(await get(avatar_key, cat)).status, (await get(avatar_key)).status], [200, 404]);
  await ann.m(api.messages.remove, { id: msg.id });
  assert.equal((await get(media_key, bob)).status, 404);
});

test("DM call: start, answer, hang up; then decline and cancel", async () => {
  const conversation_id = await dm(ann, bob);
  const start = (u) => u.a(api.calls.start, { conversation_id, video: true });
  const leave = (u, call_id) => u.m(api.calls.leave, { call_id });
  const status = async (id) => (await bob.q(api.calls.mine)).find((c) => c.id === id).status;

  const a = await start(ann);
  assert.ok(a.token.length > 100 && a.video);
  assert.equal(await status(a.call_id), "ringing");
  await refused(cat.a(api.calls.join, { call_id: a.call_id }), /not found/);
  await refused(leave(cat, a.call_id), /not found/);
  const b = await start(bob);
  assert.equal(b.call_id, a.call_id, "calling back joins the same call");
  assert.notEqual(b.token, a.token);
  assert.equal(await status(a.call_id), "active");
  await leave(bob, a.call_id);
  assert.equal(await status(a.call_id), "ended");

  const c = await start(ann);
  await leave(bob, c.call_id);
  assert.equal(await status(c.call_id), "declined");
  const d = await start(ann);
  await leave(ann, d.call_id);
  assert.equal(await status(d.call_id), "missed");
  await refused(bob.a(api.calls.join, { call_id: d.call_id }), /ended/);

  const history = await bob.q(api.calls.history, { conversation_id });
  assert.deepEqual(history.map((x) => [x.id, x.status]), [[d.call_id, "missed"], [c.call_id, "declined"], [a.call_id, "ended"]]);
  assert.deepEqual(await cat.q(api.calls.history, { conversation_id }), [], "not a member");
  const chat = (await bob.q(api.conversations.mine)).find((x) => x.id === conversation_id);
  assert.deepEqual(chat.last_call, { caller_id: ann.id, video: true, status: "missed" });
});

test("group call runs until the last person leaves", async () => {
  const conversation_id = await ann.m(api.conversations.createGroup, { title: "Call", user_ids: [bob.id, cat.id] });
  const { call_id } = await ann.a(api.calls.start, { conversation_id, video: false });
  const live = () => bob.q(api.calls.live, { conversation_id });
  await bob.a(api.calls.join, { call_id });
  await cat.m(api.calls.leave, { call_id });
  await ann.m(api.calls.leave, { call_id });
  assert.equal(await live(), true);
  await cat.a(api.calls.join, { call_id });
  await bob.m(api.calls.leave, { call_id });
  assert.equal(await live(), true);
  await cat.m(api.calls.leave, { call_id });
  assert.equal(await live(), false);
});

test("new messages and typing arrive live", async () => {
  const conversation_id = await dm(ann, bob);
  const socket = new ConvexClient(url);
  socket.setAuth(async () => bob.token);
  const until = (fn, args, done) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("nothing arrived")), 8000);
    socket.onUpdate(fn, args, (value) => done(value) && (clearTimeout(timer), resolve()));
  });
  const seen = Promise.all([
    until(api.conversations.mine, {}, (rows) => rows.some((r) => r.last_body === "live!")),
    until(api.conversations.typing, { conversation_id }, (rows) => rows[0]?.user_id === ann.id),
  ]);
  await ann.m(api.messages.send, text(conversation_id, "live!"));
  await ann.m(api.conversations.setTyping, { conversation_id, typing: true });
  await seen;
  await socket.close();
});

test("deleting an account removes the login and keeps the other person's chat", async () => {
  const dan = await signUp("Dan");
  const conversation_id = await dm(dan, bob);
  await dan.m(api.messages.send, text(conversation_id, "bye"));
  await dan.a(api.users.deleteAccount);
  const row = (await bob.q(api.conversations.mine)).find((c) => c.id === conversation_id);
  assert.deepEqual([row.title, row.last_body, row.other_id], ["Deleted account", "bye", null]);
  assert.deepEqual(await dan.q(api.conversations.mine), [], "an old token no longer works");
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: dan.token }),
  });
  assert.match((await res.json()).error.message, /USER_NOT_FOUND/);
});
