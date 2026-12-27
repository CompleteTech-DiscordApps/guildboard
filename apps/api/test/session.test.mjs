import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  MemorySessionStore,
  SessionService,
  authenticateHeader,
  authenticateFirstMessage,
} from "../dist/session.js";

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
  assert.equal(JSON.stringify(store.get(digest(token))).includes(token), false);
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
  const before = store.get(digest(token));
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
  assert.deepEqual(store.get(digest(token)), before);
  assert.throws(() => sessions.issue(binding));
  assert.deepEqual(store.get(digest(token)), before);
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
