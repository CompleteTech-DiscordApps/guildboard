import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeDiscord, createDiscordFixtures, createTestSupport } from "../support/index.mjs";

const assertCode = (action, code) => assert.throws(action, (error) => error.code === code);

test("revoking one overlapping session preserves its fresh sibling and observer", (t) => {
  const { clock } = createTestSupport(t, { initialTime: "2026-12-30T12:00:00.000Z" });
  const fixture = createDiscordFixtures();
  const authority = createFakeDiscord({
    fixture,
    nowMs: () => clock.nowMs(),
    sessionTtlMs: 100,
  });

  authority.issueCode("first-session-code", fixture.actors.viewer.id, clock.nowMs() + 1_000);
  const first = authority.exchangeCode("first-session-code");
  clock.advanceBy(10);
  authority.issueCode("second-session-code", fixture.actors.viewer.id, clock.nowMs() + 1_000);
  const second = authority.exchangeCode("second-session-code");
  authority.issueCode("observer-code", fixture.actors.observer.id, clock.nowMs() + 1_000);
  const observer = authority.exchangeCode("observer-code");

  authority.revokeSession(first);
  assertCode(() => authority.lookupMember(first, fixture.guilds.subject), "INVALID_SESSION");
  assert.equal(
    authority.lookupMember(second, fixture.guilds.subject).actorId,
    fixture.actors.viewer.id,
  );
  assert.equal(
    authority.lookupMember(observer, fixture.guilds.subject).actorId,
    fixture.actors.observer.id,
  );

  assert.deepEqual(authority.callLog(), [
    "exchangeCode",
    "exchangeCode",
    "exchangeCode",
    "lookupMember",
    "lookupMember",
    "lookupMember",
  ]);
});

test("staggered session deadlines expire at their own exact instants", (t) => {
  const { clock } = createTestSupport(t, { initialTime: "2026-12-30T12:05:00.000Z" });
  const fixture = createDiscordFixtures();
  const authority = createFakeDiscord({
    fixture,
    nowMs: () => clock.nowMs(),
    sessionTtlMs: 100,
  });

  authority.issueCode("deadline-first-code", fixture.actors.viewer.id, clock.nowMs() + 1_000);
  const first = authority.exchangeCode("deadline-first-code");
  clock.advanceBy(10);
  authority.issueCode("deadline-second-code", fixture.actors.viewer.id, clock.nowMs() + 1_000);
  const second = authority.exchangeCode("deadline-second-code");

  clock.advanceBy(90);
  assertCode(() => authority.lookupMember(first, fixture.guilds.subject), "INVALID_SESSION");
  assert.equal(
    authority.lookupMember(second, fixture.guilds.subject).actorId,
    fixture.actors.viewer.id,
  );
  clock.advanceBy(10);
  assertCode(() => authority.lookupMember(second, fixture.guilds.subject), "INVALID_SESSION");

  assert.deepEqual(authority.callLog(), [
    "exchangeCode",
    "exchangeCode",
    "lookupMember",
    "lookupMember",
    "lookupMember",
  ]);
});

test("role and membership changes apply to both active sessions only", (t) => {
  const { clock } = createTestSupport(t, { initialTime: "2026-12-30T12:10:00.000Z" });
  const fixture = createDiscordFixtures();
  const authority = createFakeDiscord({
    fixture,
    nowMs: () => clock.nowMs(),
    sessionTtlMs: 1_000,
  });

  authority.issueCode("role-first-code", fixture.actors.editor.id, clock.nowMs() + 2_000);
  const first = authority.exchangeCode("role-first-code");
  clock.advanceBy(5);
  authority.issueCode("role-second-code", fixture.actors.editor.id, clock.nowMs() + 2_000);
  const second = authority.exchangeCode("role-second-code");
  authority.issueCode("role-observer-code", fixture.actors.observer.id, clock.nowMs() + 2_000);
  const observer = authority.exchangeCode("role-observer-code");

  clock.advanceBy(5);
  authority.removeRole(fixture.guilds.subject, fixture.actors.editor.id);
  for (const session of [first, second]) {
    const member = authority.lookupMember(session, fixture.guilds.subject);
    assert.equal(member.actorId, fixture.actors.editor.id);
    assert.deepEqual(member.roles, []);
  }
  assert.equal(authority.lookupMember(observer, fixture.guilds.subject).role, "observer");

  clock.advanceBy(10);
  authority.removeMember(fixture.guilds.subject, fixture.actors.editor.id);
  for (const session of [first, second]) {
    assertCode(() => authority.lookupMember(session, fixture.guilds.subject), "MEMBERSHIP_DENIED");
  }
  assert.equal(authority.lookupMember(observer, fixture.guilds.subject).role, "observer");

  assert.deepEqual(authority.callLog(), [
    "exchangeCode",
    "exchangeCode",
    "exchangeCode",
    "lookupMember",
    "lookupMember",
    "lookupMember",
    "lookupMember",
    "lookupMember",
    "lookupMember",
  ]);
});
