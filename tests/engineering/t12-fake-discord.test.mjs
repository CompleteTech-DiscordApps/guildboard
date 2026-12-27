import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createFakeDiscord,
  createDiscordFixtures,
  createFakeEmbeddedSdk,
} from "../support/index.mjs";

const assertCode = (fn, code) => assert.throws(fn, (error) => error.code === code);

test("isolated colliding tenants and server authority refuse stale or forged evidence", () => {
  const fixture = createDiscordFixtures();
  const other = createDiscordFixtures();
  assert.equal(fixture.boards.subject.id, fixture.boards.foreign.id);
  assert.notEqual(fixture.boards.subject.guildId, fixture.boards.foreign.guildId);
  const authority = createFakeDiscord({ nowMs: () => 1000, fixture });
  const viewer = fixture.actors.viewer;
  authority.issueCode("code", viewer.id, 1100);
  const session = authority.exchangeCode("code");
  assert.equal(authority.lookupMember(session, fixture.guilds.subject).role, "viewer");
  assertCode(() => authority.exchangeCode("code"), "INVALID_CODE");
  assertCode(() => authority.lookupMember(session, fixture.guilds.foreign), "MEMBERSHIP_DENIED");
  assertCode(() => authority.lookupMember("forged", fixture.guilds.subject), "INVALID_SESSION");
  authority.removeRole(fixture.guilds.subject, viewer.id);
  assert.deepEqual(authority.lookupMember(session, fixture.guilds.subject).roles, []);
  authority.removeMember(fixture.guilds.subject, viewer.id);
  assertCode(() => authority.lookupMember(session, fixture.guilds.subject), "MEMBERSHIP_DENIED");
  assert.equal(other.actors.viewer.role, "viewer");
});

test("expiry, faults, replay and failure do not consume valid credentials", () => {
  let now = 1000;
  const fixture = createDiscordFixtures();
  const authority = createFakeDiscord({ nowMs: () => now, fixture, sessionTtlMs: 100 });
  authority.issueCode("good", fixture.actors.editor.id, 1050);
  authority.issueCode("expired", fixture.actors.editor.id, 1001);
  authority.setFault("rate_limit");
  assertCode(() => authority.exchangeCode("good"), "RATE_LIMITED");
  authority.setFault("timeout");
  assertCode(() => authority.exchangeCode("good"), "DEPENDENCY_UNAVAILABLE");
  authority.setFault(null);
  now = 1001;
  assertCode(() => authority.exchangeCode("expired"), "INVALID_CODE");
  const session = authority.exchangeCode("good");
  assert.equal(authority.lookupMember(session, fixture.guilds.subject).role, "editor");
  authority.setFault("unavailable");
  assertCode(
    () => authority.lookupMember(session, fixture.guilds.subject),
    "DEPENDENCY_UNAVAILABLE",
  );
  authority.setFault(null);
  now = 1101;
  assertCode(() => authority.lookupMember(session, fixture.guilds.subject), "INVALID_SESSION");
});

test("client SDK events remain separate from server authority", async () => {
  const sdk = createFakeEmbeddedSdk();
  const events = [];
  const off = sdk.on("viewport", (event) => events.push(event));
  sdk.emit("viewport", { mode: "compact" });
  off();
  sdk.emit("viewport", { mode: "expanded" });
  assert.deepEqual(events, [{ mode: "compact" }]);
  sdk.queueAuthorization({ status: "grant", code: "client-claim" });
  assert.deepEqual(await sdk.authorize(), { status: "grant", code: "client-claim" });
  assertCode(() => createFakeDiscord().exchangeCode("client-claim"), "INVALID_CODE");
  await assert.rejects(sdk.authorize(), { code: "UNEXPECTED_CALL" });
});

test("authority failures and revocation preserve isolated state", () => {
  const f = createDiscordFixtures();
  const a = createFakeDiscord({ fixture: f });
  const b = createFakeDiscord({ fixture: f });
  a.issueCode("a", f.actors.moderator.id, 10);
  b.issueCode("a", f.actors.moderator.id, 10);
  const session = a.exchangeCode("a");
  assertCode(() => a.lookupMember(session, "unknown"), "MEMBERSHIP_DENIED");
  a.revokeSession(session);
  assertCode(() => a.lookupMember(session, f.guilds.subject), "INVALID_SESSION");
  const independent = b.exchangeCode("a");
  assert.equal(b.lookupMember(independent, f.guilds.subject).role, "moderator");
  assert.deepEqual(a.callLog(), ["exchangeCode", "lookupMember", "lookupMember"]);
});

test("session handles cannot cross authority boundaries", () => {
  const f = createDiscordFixtures();
  const a = createFakeDiscord({ fixture: f });
  const b = createFakeDiscord({ fixture: f });
  a.issueCode("viewer", f.actors.viewer.id, 10);
  b.issueCode("moderator", f.actors.moderator.id, 10);
  const viewer = a.exchangeCode("viewer");
  const moderator = b.exchangeCode("moderator");

  assert.equal(a.lookupMember(viewer, f.guilds.subject).role, "viewer");
  assert.equal(b.lookupMember(moderator, f.guilds.subject).role, "moderator");
  assertCode(() => a.lookupMember(moderator, f.guilds.subject), "INVALID_SESSION");
  assertCode(() => b.lookupMember(viewer, f.guilds.subject), "INVALID_SESSION");
  assertCode(() => a.revokeSession(moderator), "INVALID_SESSION");
  assertCode(() => b.revokeSession(viewer), "INVALID_SESSION");
  a.revokeSession(viewer);
  assertCode(() => b.lookupMember(viewer, f.guilds.subject), "INVALID_SESSION");
  assert.equal(b.lookupMember(moderator, f.guilds.subject).role, "moderator");
});
