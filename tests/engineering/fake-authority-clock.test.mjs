import assert from "node:assert/strict";
import test from "node:test";
import { createDiscordFixtures, createFakeDiscord, FakeDiscordError } from "../support/discord.mjs";

function expectCode(action, code) {
  assert.throws(action, (error) => error instanceof FakeDiscordError && error.code === code);
}

for (const [name, value] of [
  ["throwing", new Error("clock unavailable")],
  ["unsafe positive", Number.MAX_SAFE_INTEGER + 1],
  ["unsafe negative", Number.MIN_SAFE_INTEGER - 1],
  ["fractional", 10.5],
  ["deadline overflow", Number.MAX_SAFE_INTEGER - 9],
]) {
  test(`exchange preserves a valid code after ${name} clock failure`, () => {
    const fixture = createDiscordFixtures();
    let now = value;
    const authority = createFakeDiscord({
      fixture,
      sessionTtlMs: 10,
      nowMs: () => {
        if (now instanceof Error) throw now;
        return now;
      },
    });
    authority.issueCode("synthetic-code", fixture.actors.viewer.id, Number.MAX_SAFE_INTEGER);
    expectCode(() => authority.exchangeCode("synthetic-code"), "DEPENDENCY_UNAVAILABLE");
    now = 100;
    const session = authority.exchangeCode("synthetic-code");
    assert.equal(
      authority.lookupMember(session, fixture.guilds.subject).actorId,
      fixture.actors.viewer.id,
    );
    expectCode(() => authority.exchangeCode("synthetic-code"), "INVALID_CODE");
    assert.deepEqual(authority.callLog(), [
      "exchangeCode",
      "exchangeCode",
      "lookupMember",
      "exchangeCode",
    ]);
  });
}

test("maximum safe session deadline is accepted and expires at equality", () => {
  const fixture = createDiscordFixtures();
  let now = Number.MAX_SAFE_INTEGER - 10;
  const authority = createFakeDiscord({ fixture, nowMs: () => now, sessionTtlMs: 10 });
  authority.issueCode("boundary-code", fixture.actors.viewer.id, Number.MAX_SAFE_INTEGER);
  const session = authority.exchangeCode("boundary-code");
  now = Number.MAX_SAFE_INTEGER - 1;
  assert.equal(authority.lookupMember(session, fixture.guilds.subject).role, "viewer");
  now = Number.MAX_SAFE_INTEGER;
  expectCode(() => authority.lookupMember(session, fixture.guilds.subject), "INVALID_SESSION");
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember", "lookupMember"]);
});

test("clock outage masks neither revocation nor membership removal after recovery", () => {
  const fixture = createDiscordFixtures();
  let available = true;
  const authority = createFakeDiscord({
    fixture,
    nowMs: () => {
      if (!available) throw new Error("clock unavailable");
      return 100;
    },
    sessionTtlMs: 100,
  });
  for (const role of ["viewer", "editor", "moderator"]) {
    authority.issueCode(role, fixture.actors[role].id, 200);
  }
  const revoked = authority.exchangeCode("viewer");
  const removed = authority.exchangeCode("editor");
  const control = authority.exchangeCode("moderator");
  for (const session of [revoked, removed, control]) {
    assert.equal(
      authority.lookupMember(session, fixture.guilds.subject).guildId,
      fixture.guilds.subject,
    );
  }
  available = false;
  expectCode(
    () => authority.lookupMember(revoked, fixture.guilds.subject),
    "DEPENDENCY_UNAVAILABLE",
  );
  authority.revokeSession(revoked);
  expectCode(
    () => authority.lookupMember(revoked, fixture.guilds.subject),
    "DEPENDENCY_UNAVAILABLE",
  );
  expectCode(
    () => authority.lookupMember(removed, fixture.guilds.subject),
    "DEPENDENCY_UNAVAILABLE",
  );
  authority.removeMember(fixture.guilds.subject, fixture.actors.editor.id);
  expectCode(
    () => authority.lookupMember(removed, fixture.guilds.subject),
    "DEPENDENCY_UNAVAILABLE",
  );
  expectCode(
    () => authority.lookupMember(control, fixture.guilds.subject),
    "DEPENDENCY_UNAVAILABLE",
  );
  available = true;
  expectCode(() => authority.lookupMember(revoked, fixture.guilds.subject), "INVALID_SESSION");
  expectCode(() => authority.lookupMember(removed, fixture.guilds.subject), "MEMBERSHIP_DENIED");
  assert.equal(
    authority.lookupMember(control, fixture.guilds.subject).actorId,
    fixture.actors.moderator.id,
  );
  assert.deepEqual(authority.callLog(), [
    ...Array(3).fill("exchangeCode"),
    ...Array(11).fill("lookupMember"),
  ]);
});
