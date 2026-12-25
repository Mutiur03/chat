// The encryption by itself, without a server: npm run test:crypto
import assert from "node:assert/strict";
import { test } from "node:test";
import * as c from "../src/lib/crypto.ts";

const person = (user_id) => {
  const account = c.openAccount(c.newSecret());
  return { user_id, account, public_key: account.publicKey };
};
const [ann, bob, cat, eve] = ["ann", "bob", "cat", "eve"].map(person);
const shareOf = (made, who) => made.shares.find((s) => s.user_id === who.user_id).share;
const open = (made, who, epoch = made.epoch) => c.openEpoch(who.account, who.user_id, epoch, shareOf(made, who));
const flip = (b64, at = -1) => { const b = c.fromBase64(b64); b[at < 0 ? b.length + at : at] ^= 1; return c.toBase64(b); };

test("base64 and recovery code", () => {
  for (let n = 0; n < 70; n++) {
    const bytes = c.randomBytes(n);
    assert.equal(c.toBase64(bytes), Buffer.from(bytes).toString("base64"));
    assert.deepEqual(c.fromBase64(c.toBase64(bytes)), bytes);
  }
  const secret = c.newSecret();
  const code = c.secretToCode(secret);
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4} ){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.deepEqual(c.codeToSecret(` ${code.toLowerCase().replaceAll(" ", "-").replaceAll("0", "o").replaceAll("1", "l")} `), secret);
  assert.equal(c.openAccount(c.codeToSecret(code)).publicKey, c.openAccount(secret).publicKey);
  for (const bad of ["", "ABCD", code.slice(1), code.slice(0, -1) + "U"]) assert.equal(c.codeToSecret(bad), null);
});

test("chat key: every member opens it, nobody else does", () => {
  const made = c.createEpoch(ann.account, "ann", "chat1", 1, [bob, ann]);
  for (const who of [ann, bob]) assert.deepEqual(open(made, who).key, made.chatKey.key);
  assert.throws(() => c.openEpoch(eve.account, "eve", made.epoch, shareOf(made, bob)), /another key/);
  assert.throws(() => c.openEpoch({ ...eve.account, publicKey: bob.public_key }, "bob", made.epoch, shareOf(made, bob)));
  assert.ok(!JSON.stringify([made.epoch, made.shares]).includes(c.toBase64(made.chatKey.key)));
});

test("chat key: the server cannot change or invent one", () => {
  const made = c.createEpoch(ann.account, "ann", "chat1", 1, [ann, bob]);
  const { epoch } = made;
  for (const change of [
    { epoch: 2 }, { conversation_id: "chat2" }, { creator_id: "bob" }, { commit: flip(epoch.commit) }, { signature: flip(epoch.signature) },
    { roster: [...epoch.roster, { user_id: "eve", public_key: eve.public_key }] },
    { roster: epoch.roster.map((p) => (p.user_id === "ann" ? { ...p, public_key: eve.public_key } : p)) },
  ]) assert.throws(() => open(made, bob, { ...epoch, ...change }), JSON.stringify(change));
  // A key of its own, put under Ann's signature.
  const own = c.createEpoch(eve.account, "eve", "chat1", 1, [eve, bob]);
  assert.throws(() => c.openEpoch(bob.account, "bob", epoch, shareOf(own, bob)), /signed/);
  assert.throws(() => c.createEpoch(eve.account, "ann", "chat1", 1, [ann, bob]));
});

test("messages: only as sent, by whom it was sent, where it was sent", () => {
  const made = c.createEpoch(ann.account, "ann", "chat1", 1, [ann, bob, cat]);
  const [a, b] = [open(made, ann), open(made, bob)];
  const content = { kind: "text", body: "Hello 👋 কেমন আছো" };
  const sealed = c.sealMessage(ann.account, "ann", a, "m1", content);
  assert.deepEqual(c.openMessage(b, "m1", "ann", sealed), content);
  assert.notEqual(c.sealMessage(ann.account, "ann", a, "m1", content), sealed);
  assert.equal(c.sealMessage(ann.account, "ann", a, "m1", { kind: "text", body: "a" }).length, c.sealMessage(ann.account, "ann", a, "m1", { kind: "text", body: "a bit more" }).length);
  assert.throws(() => c.openMessage(b, "m2", "ann", sealed), "another id");
  assert.throws(() => c.openMessage(b, "m1", "bob", sealed), "another sender");
  assert.throws(() => c.openMessage(b, "m1", "eve", sealed), /not in this chat/);
  assert.throws(() => c.openMessage({ ...b, epoch: 2 }, "m1", "ann", sealed));
  assert.throws(() => c.openMessage({ ...b, conversation_id: "chat2" }, "m1", "ann", sealed));
  for (const at of [0, 30, -1]) assert.throws(() => c.openMessage(b, "m1", "ann", flip(sealed, at)));
  // Cat has the chat key too, but cannot write as Ann.
  assert.throws(() => c.openMessage(b, "m1", "ann", c.sealMessage(cat.account, "ann", open(made, cat), "m1", content)), /signature/);
});

test("someone who left cannot read the next epoch", () => {
  const next = c.createEpoch(ann.account, "ann", "chat1", 2, [ann, bob]);
  assert.equal(next.shares.length, 2);
  assert.throws(() => c.openEpoch(cat.account, "cat", next.epoch, shareOf(next, bob)));
});

test("who belongs: nobody extra in a chat for two, and a notice in a group", () => {
  const dm = { dm: "bob" };
  assert.equal(c.admit(dm, "ann", [ann, bob]), dm);
  assert.equal(c.admit(dm, "ann", [ann]), dm);
  for (const people of [[ann, bob, eve], [ann, eve]]) assert.throws(() => c.admit(dm, "ann", people), /does not belong/);
  assert.throws(() => c.admit({ dm: "" }, "ann", [ann, bob, eve]));
  let group = c.admit({}, "ann", [ann, bob]);
  assert.deepEqual(group.joined, []);
  group = c.admit(group, "ann", [ann, bob, eve]);
  assert.deepEqual(group.joined, ["eve"]);
  assert.deepEqual(c.admit(group, "ann", [ann, bob, eve]).joined, ["eve"], "stays until seen");
  assert.deepEqual(c.admit(group, "ann", [ann, bob]).joined, []);
});

test("public keys: made-up ones are refused", () => {
  assert.ok(c.isPublicKey(ann.public_key));
  const half = ann.public_key.slice(0, 43);
  for (const bad of ["", "A".repeat(88), Buffer.alloc(64).toString("base64"), ann.public_key.slice(4), half, flip(ann.public_key, 0).replace(/=/g, "")]) assert.ok(!c.isPublicKey(bad), bad);
});

test("safety number: the same for both, different with someone in between", () => {
  const n = c.safetyNumber(ann, bob);
  assert.deepEqual(n, c.safetyNumber(bob, ann));
  assert.ok(n.length === 12 && n.every((x) => /^\d{5}$/.test(x)));
  assert.notDeepEqual(n, c.safetyNumber(ann, { ...bob, public_key: eve.public_key }));
});

test("files and calls: no nonce twice, own key per call and sender", () => {
  const seen = new Set([0, 1, 255, 256, 65536].flatMap((i) => [false, true].map((last) => Buffer.from(c.pieceNonce(i, last)).toString("hex"))));
  assert.equal(seen.size, 10);
  assert.deepEqual([c.pieces(0), c.pieces(c.PIECE), c.pieces(c.PIECE + 1), c.sealedSize(5)], [1, 1, 2, 21]);
  const { chatKey } = c.createEpoch(ann.account, "ann", "chat1", 1, [ann, bob]);
  assert.equal(new Set([c.callKey(chatKey, "1", "ann"), c.callKey(chatKey, "1", "bob"), c.callKey(chatKey, "2", "ann")]).size, 3);
});
