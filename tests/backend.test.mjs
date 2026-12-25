// Runs against the Convex dev deployment with throwaway Firebase logins: npm run test:backend
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ConvexClient, ConvexHttpClient } from "convex/browser";
import { anyApi as api } from "convex/server";
import * as e2e from "../src/lib/crypto.ts";

const { EXPO_PUBLIC_CONVEX_URL: url, EXPO_PUBLIC_CONVEX_SITE_URL: site = url.replace(".cloud", ".site"), EXPO_PUBLIC_FIREBASE_API_KEY: key } = process.env;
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
  const account = e2e.openAccount(e2e.newSecret());
  assert.equal(await m(api.keys.setMine, { public_key: account.publicKey, replace: false }), account.publicKey);
  return { id: login.localId, token: login.idToken, account, q, m, a };
}
const list = async (u, conversation_id) => (await u.q(api.messages.list, { conversation_id, paginationOpts: { numItems: 50, cursor: null } })).page;
const PUBLIC = (rows) => rows.filter((p) => p.public_key).map(({ user_id, public_key }) => ({ user_id, public_key }));
async function rotate(u, conversation_id) {
  const { epoch, people } = await u.q(api.keys.state, { conversation_id });
  const made = e2e.createEpoch(u.account, u.id, conversation_id, epoch + 1, PUBLIC(people));
  return { ...made, args: { ...made.epoch, shares: made.shares } };
}
/** The newest chat key this person has, made first when the members changed. */
async function keyOf(u, conversation_id) {
  if (!(await u.q(api.keys.state, { conversation_id })).fresh) await u.m(api.keys.rotate, (await rotate(u, conversation_id)).args);
  const rows = (await u.q(api.keys.mine)).filter((k) => k.conversation_id === conversation_id).sort((a, b) => b.epoch - a.epoch);
  return e2e.openEpoch(u.account, u.id, rows[0], rows[0].share);
}
/** A sealed message, ready for messages.send. */
async function text(u, conversation_id, body, content = { kind: "text", body }) {
  const key = await keyOf(u, conversation_id);
  const id = randomUUID();
  return { id, conversation_id, epoch: key.epoch, sealed: e2e.sealMessage(u.account, u.id, key, id, content) };
}
async function read(u, conversation_id, m) {
  const row = (await u.q(api.keys.mine)).find((k) => k.conversation_id === conversation_id && k.epoch === m.epoch);
  return e2e.openMessage(e2e.openEpoch(u.account, u.id, row, row.share), m.id, m.sender_id, m.sealed);
}
const refused = (promise, pattern = /./) => assert.rejects(promise, (e) => typeof e.data === "string" && pattern.test(e.data));
const dm = (a, b) => a.m(api.conversations.createDm, { other: b.id });

before(async () => {
  [ann, bob, cat] = await Promise.all(["Ann", "Bob", "Cat"].map(signUp));
});
after(() => Promise.all([ann, bob, cat].filter(Boolean).map((u) => u.a(api.users.deleteAccount))));

test("DM: one per pair, private to its two members, retry does not duplicate", async () => {
  const id = await dm(ann, bob);
  assert.equal(await dm(bob, ann), id);
  const msg = await text(ann, id, "hello");
  await ann.m(api.messages.send, msg);
  await ann.m(api.messages.send, msg);
  assert.equal((await list(bob, id)).length, 1);
  const got = (await list(bob, id))[0];
  assert.deepEqual([got.sender_id, got.kind, got.body, await read(bob, id, got)], [ann.id, "sealed", null, { kind: "text", body: "hello" }]);
  assert.equal((await list(cat, id)).length, 0);
  await refused(cat.m(api.messages.send, { ...msg, id: randomUUID() }));
  await refused(bob.m(api.messages.send, msg));
  await assert.rejects(ann.m(api.messages.send, { id: randomUUID(), conversation_id: id, kind: "text", body: "not encrypted" }));
  await refused(ann.m(api.messages.send, { ...msg, id: randomUUID(), sealed: "not encrypted at all ".repeat(9) }));

  const row = async () => (await bob.q(api.conversations.mine)).find((c) => c.id === id);
  assert.deepEqual([(await row()).title, (await row()).unread, (await row()).last_message.sealed], ["Ann", 1, msg.sealed]);
  await bob.m(api.conversations.markRead, { conversation_id: id });
  assert.equal((await row()).unread, 0);

  await refused(bob.m(api.messages.remove, { id: msg.id }));
  await ann.m(api.messages.remove, { id: msg.id });
  assert.equal((await list(bob, id))[0].sealed, null);
  assert.equal(!!(await row()).last_message.deleted_at, true);
});

test("ticks: sent, delivered, seen, with the time of each", async () => {
  const conversation_id = await ann.m(api.conversations.createGroup, { title: "Ticks", user_ids: [bob.id, cat.id] });
  const msg = await text(ann, conversation_id, "tick");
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

  await bob.m(api.messages.send, await text(bob, conversation_id, "answer")); // answering counts as seeing
  const later = await of(bob);
  assert.ok(later.seen && later.seen_at >= b.delivered_at && later.delivered_at === b.delivered_at);
  await bob.m(api.messages.send, await text(bob, conversation_id, "more"));
  assert.equal((await of(bob)).seen_at, later.seen_at, "the first time stays");
  assert.equal(await bob.q(api.messages.receipts, { id: msg.id }), null, "only the sender can look");
});

test("online: reading and writing count, and leaving is noted", async () => {
  const conversation_id = await dm(ann, bob);
  const online = async (u) => (await cat.q(api.users.presence)).find((p) => p.user_id === u.id)?.online;
  for (const u of [ann, bob]) assert.ok(Math.abs((await u.m(api.users.seen, { online: false })) - Date.now()) < 120_000);
  assert.deepEqual([await online(ann), await online(bob)], [false, false]);
  await ann.m(api.messages.send, await text(ann, conversation_id, "here"));
  assert.deepEqual([await online(ann), await online(bob)], [true, false]);
  await bob.m(api.conversations.markRead, { conversation_id });
  assert.equal(await online(bob), true);
});

test("signed-out callers get nothing, and server-only functions are closed", async () => {
  const anon = new ConvexHttpClient(url, { logger: false });
  for (const fn of [api.users.list, api.conversations.mine, api.calls.mine, api.users.presence, api.keys.mine]) assert.deepEqual(await anon.query(fn, {}), []);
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
  await refused(cat.m(api.messages.send, await text(cat, id, "hi")));
  await refused(ann.m(api.messages.send, await text(ann, id, "hi")));
  await refused(cat.a(api.calls.start, { conversation_id: id, video: false, epoch: 1 }), /cannot call/);
  assert.equal(await cat.q(api.users.isBlocked, { user_id: ann.id }), false, "cannot see who blocked you");
  await ann.m(api.users.block, { user_id: cat.id, blocked: false });
  await cat.m(api.messages.send, await text(cat, id, "hi"));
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
  await refused(ann.m(api.messages.send, { ...(await text(bob, conversation_id, "still here?")), id: randomUUID() }), /no longer/);
});

test("chat keys: a new one for every change of members, made only by a member, for exactly the members", async () => {
  const conversation_id = await ann.m(api.conversations.createGroup, { title: "Keys", user_ids: [bob.id] });
  const first = await text(ann, conversation_id, "before Cat");
  await ann.m(api.messages.send, first);
  const mine = async (u) => (await u.q(api.keys.mine)).filter((k) => k.conversation_id === conversation_id).map((k) => k.epoch);
  assert.deepEqual([await mine(bob), await mine(cat), await cat.q(api.keys.state, { conversation_id })], [[1], [], null]);

  await ann.m(api.conversations.addMembers, { conversation_id, user_ids: [cat.id] });
  assert.equal(await ann.m(api.messages.send, { ...first, id: randomUUID() }), "STALE_KEY");
  assert.equal(await ann.a(api.calls.start, { conversation_id, video: false, epoch: 1 }), "STALE_KEY");
  const next = (await rotate(bob, conversation_id)).args;
  const [slower, short] = [(await rotate(ann, conversation_id)).args, { ...next, shares: next.shares.slice(1) }];
  await refused(ann.m(api.keys.rotate, next), /Invalid/); // made by Bob
  await refused(bob.m(api.keys.rotate, short), /Invalid/);
  assert.equal(await bob.m(api.keys.rotate, { ...next, roster: next.roster.filter((p) => p.user_id !== cat.id) }), "STALE_KEY");
  await bob.m(api.keys.rotate, next);
  assert.equal(await ann.m(api.keys.rotate, slower), "STALE_KEY");
  const after = await text(cat, conversation_id, "hi, I am Cat");
  await cat.m(api.messages.send, after);
  assert.deepEqual([await mine(cat), (await list(cat, conversation_id)).map((m) => m.id)], [[2], [after.id]], "nothing from before");
  assert.equal((await read(ann, conversation_id, (await list(ann, conversation_id))[0])).body, "hi, I am Cat");

  await ann.m(api.conversations.removeMember, { conversation_id, user_id: cat.id });
  assert.equal(await bob.m(api.messages.send, { ...after, id: randomUUID() }), "STALE_KEY");
  await bob.m(api.messages.send, await text(bob, conversation_id, "without Cat"));
  assert.deepEqual([await mine(cat), await mine(ann)], [[2], [1, 2, 3]]);
});

test("account key: set once, replaced only on purpose, and then chats get a new key", async () => {
  const dan = await signUp("Dan");
  try {
    const conversation_id = await dm(dan, bob);
    await dan.m(api.messages.send, await text(dan, conversation_id, "old"));
    const other = e2e.openAccount(e2e.newSecret());
    assert.equal(await dan.m(api.keys.setMine, { public_key: other.publicKey, replace: false }), dan.account.publicKey);
    assert.deepEqual(await dan.m(api.users.ensure, {}), { public_key: dan.account.publicKey });
    await refused(dan.m(api.keys.setMine, { public_key: "x", replace: true }));
    await dan.m(api.keys.setMine, { public_key: other.publicKey, replace: true });
    assert.equal(await dan.q(api.keys.myPublicKey), other.publicKey);
    assert.equal((await bob.q(api.keys.state, { conversation_id })).fresh, false);
    const old = (await list(dan, conversation_id))[0];
    dan.account = other;
    await assert.rejects(read(dan, conversation_id, old), /another key/);
    await bob.m(api.messages.send, await text(bob, conversation_id, "new"));
    assert.equal((await read(dan, conversation_id, (await list(dan, conversation_id))[0])).body, "new");
  } finally {
    await dan.a(api.users.deleteAccount);
  }
});

test("files: only members upload, one file per message, deleting the message removes the file", async () => {
  const conversation_id = await dm(ann, bob);
  await refused(cat.m(api.messages.uploadUrl, { conversation_id }));
  const upload = async (type = "application/octet-stream") => {
    const to = await ann.m(api.messages.uploadUrl, { conversation_id });
    return (await (await fetch(to, { method: "POST", headers: { "Content-Type": type }, body: "hello" })).json()).storageId;
  };
  const media_key = await upload();
  const content = { kind: "file", name: "a.txt", mime: "text/plain", size: 5, file: "key" };
  const msg = { ...(await text(ann, conversation_id, "", content)), media_key };
  await ann.m(api.messages.send, msg);
  const got = (await list(bob, conversation_id))[0];
  assert.deepEqual([got.media_name, got.media_mime, got.media_key, await read(bob, conversation_id, got)], [null, null, media_key, content]);
  const get = (key, u) => fetch(`${site}/file/${key}`, { headers: u ? { Authorization: `Bearer ${u.token}` } : {} });
  const file = await get(media_key, bob);
  assert.deepEqual([file.status, file.headers.get("content-type"), await file.text()], [200, "application/octet-stream", "hello"]);
  assert.equal((await get(media_key)).status, 404, "a link without a login is worth nothing");
  assert.equal((await get(media_key, cat)).status, 404, "not in this chat");
  assert.equal((await get("nonsense", bob)).status, 404);
  assert.ok(!JSON.stringify([got, await bob.q(api.users.list), await bob.q(api.conversations.mine)]).match(/http|a\.txt/), "no storage links and no names");
  await refused(bob.m(api.messages.send, { ...(await text(bob, conversation_id, "", content)), media_key }), /already in use/);
  await refused(ann.m(api.users.update, { avatar_key: await upload("text/plain") }), /image/);
  await ann.m(api.users.update, { avatar_key: await upload("image/png") });
  const { avatar_key } = (await bob.q(api.conversations.mine)).find((c) => c.id === conversation_id);
  assert.deepEqual([(await get(avatar_key, cat)).status, (await get(avatar_key)).status], [200, 404]);
  await ann.m(api.messages.remove, { id: msg.id });
  assert.equal((await get(media_key, bob)).status, 404);
});

test("DM call: start, answer, hang up; then decline and cancel", async () => {
  const conversation_id = await dm(ann, bob);
  const start = async (u) => u.a(api.calls.start, { conversation_id, video: true, epoch: (await keyOf(u, conversation_id)).epoch });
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
  assert.equal(b.epoch, a.epoch, "both use the same key");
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
  const { call_id } = await ann.a(api.calls.start, { conversation_id, video: false, epoch: (await keyOf(ann, conversation_id)).epoch });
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
  const live = await text(ann, conversation_id, "live!");
  const seen = Promise.all([
    until(api.conversations.mine, {}, (rows) => rows.some((r) => r.last_message?.id === live.id)),
    until(api.conversations.typing, { conversation_id }, (rows) => rows[0]?.user_id === ann.id),
  ]);
  await ann.m(api.messages.send, live);
  await ann.m(api.conversations.setTyping, { conversation_id, typing: true });
  await seen;
  await socket.close();
});

test("deleting an account removes the login and keeps the other person's chat", async () => {
  const dan = await signUp("Dan");
  const conversation_id = await dm(dan, bob);
  await dan.m(api.messages.send, await text(dan, conversation_id, "bye"));
  await dan.a(api.users.deleteAccount);
  const row = (await bob.q(api.conversations.mine)).find((c) => c.id === conversation_id);
  assert.deepEqual([row.title, (await read(bob, conversation_id, row.last_message)).body, row.other_id], ["Deleted account", "bye", null]);
  assert.deepEqual(await dan.q(api.conversations.mine), [], "an old token no longer works");
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: dan.token }),
  });
  assert.match((await res.json()).error.message, /USER_NOT_FOUND/);
});
