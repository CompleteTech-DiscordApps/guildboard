import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  MemorySessionStore,
  SessionService,
  authenticateHeader,
  authenticateFirstMessage,
} from "@guildboard/api/session";

const binding = { userId: "1", guildId: "2", channelId: "3", generation: 1, evidenceVersion: 1 };
const codec = (value) => (value === "valid-frame" ? token : null);
let token;
const digest = (value) => createHash("sha256").update(value).digest("hex");

test("issuance stores a hash, authenticates both carriers and expires at the hard deadline", () => {
  let now = 1000;
  const store = new MemorySessionStore(2);
  const sessions = new SessionService(store, () => now);
  token = sessions.issue(binding);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(JSON.stringify(store.get(digest(token), now)).includes(token), false);
  const http = authenticateHeader(sessions, `Bearer ${token}`);
  assert.equal(http.ok, true);
  assert.equal(http.session.guildId, "2");
  assert.equal(Object.isFrozen(http.session), true);
  assert.equal(authenticateFirstMessage(sessions, "valid-frame", 100, 1, codec).ok, true);
  now += 3600000;
  assert.equal(authenticateHeader(sessions, `Bearer ${token}`).ok, false);
  assert.equal(authenticateFirstMessage(sessions, "valid-frame", 100, 1, codec).ok, false);
});

test("refusals do not mutate storage and revocation rejects every carrier", () => {
  let now = 10;
  const store = new MemorySessionStore(1);
  const sessions = new SessionService(store, () => now);
  token = sessions.issue(binding);
  const before = store.get(digest(token), now);
  for (const header of [undefined, "", `Basic ${token}`, `Bearer ${token} x`, "Bearer bad"]) {
    assert.equal(authenticateHeader(sessions, header).ok, false);
  }
  for (const [message, bytes, elapsed] of [
    ["invalid", 10, 1],
    ["valid-frame", 4097, 1],
    ["valid-frame", 10, 10000],
  ]) {
    assert.equal(authenticateFirstMessage(sessions, message, bytes, elapsed, codec).ok, false);
  }
  assert.deepEqual(store.get(digest(token), now), before);
  assert.throws(() => sessions.issue(binding));
  assert.deepEqual(store.get(digest(token), now), before);
  now++;
  assert.equal(sessions.revoke(token), true);
  assert.equal(sessions.revoke(token), false);
  assert.equal(authenticateHeader(sessions, `Bearer ${token}`).ok, false);
  assert.equal(authenticateFirstMessage(sessions, "valid-frame", 1, 1, codec).ok, false);
});

test("clock, store and codec failures fail closed without disclosing inputs", () => {
  const sessions = new SessionService(new MemorySessionStore(1), () => {
    throw Error("secret");
  });
  assert.throws(() => sessions.issue(binding), { message: "DEPENDENCY_UNAVAILABLE" });
  assert.deepEqual(authenticateHeader(sessions, `Bearer ${"a".repeat(43)}`), {
    ok: false,
    error: "DEPENDENCY_UNAVAILABLE",
  });
  assert.deepEqual(
    authenticateFirstMessage(sessions, "secret", 4, 0, () => {
      throw Error("secret");
    }),
    { ok: false, error: "UNAUTHENTICATED" },
  );
});

test("both carriers bind to the same unique session ID for each issuance", () => {
  const store = new MemorySessionStore(2, 2);
  const sessions = new SessionService(store, () => 10);
  const first = sessions.issue(binding);
  const second = sessions.issue(binding);
  const http = authenticateHeader(sessions, `Bearer ${first}`);
  const socket = authenticateFirstMessage(sessions, first, 100, 1, (frame) => frame);
  const replacement = authenticateHeader(sessions, `Bearer ${second}`);
  assert.equal(http.ok, true);
  assert.equal(socket.ok, true);
  assert.equal(replacement.ok, true);
  assert.match(http.session.sessionId, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(http.session, socket.session);
  assert.equal(http.session.generation, replacement.session.generation);
  assert.equal(http.session.issuedAt, replacement.session.issuedAt);
  assert.notEqual(http.session.sessionId, replacement.session.sessionId);
  assert.notEqual(http.session.sessionId, first);
});

test("per-user live limit is independent of scope and releases on revocation or expiry", () => {
  let now = 10;
  const store = new MemorySessionStore(8, 1);
  const sessions = new SessionService(store, () => now);
  const first = sessions.issue(binding);
  assert.throws(() => sessions.issue({ ...binding, guildId: "4" }));
  const other = sessions.issue({ ...binding, userId: "5" });
  assert.equal(sessions.authenticate(first).ok, true);
  assert.equal(sessions.authenticate(other).ok, true);
  assert.equal(sessions.revoke(first), true);
  const next = sessions.issue(binding);
  assert.throws(() => sessions.issue(binding));
  now += 3600000;
  assert.equal(sessions.authenticate(next).ok, false);
  assert.equal(sessions.authenticate(sessions.issue(binding)).ok, true);
  assert.equal(sessions.authenticate(sessions.issue({ ...binding, userId: "5" })).ok, true);
});

test("limits are validated and total capacity still includes inactive records", () => {
  for (const limit of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => new MemorySessionStore(2, limit));
  }
  let now = 10;
  const sessions = new SessionService(new MemorySessionStore(1, 2), () => now);
  sessions.issue(binding);
  now += 3600000;
  assert.throws(() => sessions.issue({ ...binding, userId: "5" }));
});

test("expiry and replacement cannot be undone by clock rollback across services", () => {
  let now = 1000;
  const store = new MemorySessionStore(4);
  const firstService = new SessionService(store, () => now);
  const secondService = new SessionService(store, () => now);
  const first = firstService.issue(binding);
  now += 3600000;
  assert.equal(firstService.authenticate(first).ok, false);
  const replacement = secondService.issue(binding);
  now--;
  assert.equal(firstService.authenticate(first).ok, false);
  assert.equal(secondService.authenticate(replacement).ok, false);
  assert.equal(firstService.revoke(first), false);
  assert.throws(() => firstService.issue({ ...binding, userId: "5" }));
  now++;
  assert.equal(firstService.authenticate(first).ok, false);
  assert.equal(secondService.authenticate(replacement).ok, true);
});

test("replacement issuance alone records expiry before a clock rollback", () => {
  let now = 1000;
  const store = new MemorySessionStore(3);
  const sessions = new SessionService(store, () => now);
  const first = sessions.issue(binding);
  now += 3600000;
  sessions.issue(binding);
  now--;
  assert.equal(sessions.authenticate(first).ok, false);
});

test("an authorized server can recover the user's slot after a lost exchange response", () => {
  const store = new MemorySessionStore(3);
  const issuer = new SessionService(store, () => 10);
  issuer.issue(binding);
  assert.throws(() => issuer.issue(binding));
  const recovery = new SessionService(
    store,
    () => 11,
    (userId) => userId === binding.userId,
  );
  const ids = recovery.listSessionIds(binding.userId);
  assert.equal(ids.length, 1);
  assert.match(ids[0], /^[A-Za-z0-9_-]{43}$/);
  assert.equal(recovery.revokeById(binding.userId, ids[0]), true);
  assert.equal(recovery.revokeById(binding.userId, ids[0]), false);
  assert.deepEqual(recovery.listSessionIds(binding.userId), []);
  assert.equal(recovery.authenticate(recovery.issue(binding)).ok, true);
});

test("recovery checks authority for each action and targets only the selected user's session", () => {
  const store = new MemorySessionStore(4, 2);
  const clock = () => 10;
  const issuer = new SessionService(store, clock);
  const first = issuer.issue(binding);
  const second = issuer.issue({ ...binding, guildId: "4" });
  const other = issuer.issue({ ...binding, userId: "5" });
  const id = (value) => issuer.authenticate(value).session.sessionId;
  const firstId = id(first);
  const otherId = id(other);
  const reader = new SessionService(
    store,
    clock,
    (user, action) => user === "1" && action === "list",
  );
  assert.deepEqual(new Set(reader.listSessionIds("1")), new Set([firstId, id(second)]));
  assert.equal(reader.listSessionIds("5"), null);
  assert.equal(reader.revokeById("1", firstId), false);
  assert.equal(issuer.listSessionIds("1"), null);
  assert.equal(issuer.revokeById("1", firstId), false);
  const recovery = new SessionService(store, clock, (user) => user === "1");
  assert.equal(recovery.revokeById("5", otherId), false);
  assert.equal(recovery.revokeById("1", otherId), false);
  assert.equal(recovery.revokeById("1", first), false);
  assert.equal(recovery.revokeById("1", firstId), true);
  assert.equal(issuer.authenticate(first).ok, false);
  assert.deepEqual(recovery.listSessionIds("1"), [id(second)]);
  assert.equal(id(other), otherId);
});

test("recovery excludes expired sessions and respects the shared clock across services", () => {
  let now = 10;
  const store = new MemorySessionStore(2);
  const sessions = new SessionService(
    store,
    () => now,
    () => true,
  );
  const original = sessions.issue(binding);
  const [id] = sessions.listSessionIds("1");
  now += 3600000;
  assert.deepEqual(sessions.listSessionIds("1"), []);
  const stale = new SessionService(
    store,
    () => now - 1,
    () => true,
  );
  assert.equal(stale.authenticate(original).ok, false);
  assert.equal(stale.listSessionIds("1"), null);
  assert.equal(stale.revokeById("1", id), false);
  assert.equal(sessions.revokeById("1", id), false);
});
