import assert from "node:assert/strict";
import test from "node:test";
import { createDiscordFixtures, createFakeDiscord } from "../support/discord.mjs";
import { createDiscordCallBarriers } from "../support/discord-call-barriers.mjs";

function setup(options) {
  const fixture = createDiscordFixtures();
  const authority = createFakeDiscord({ fixture });
  authority.issueCode("barrier-code", fixture.actors.editor.id, 10);
  const session = authority.exchangeCode("barrier-code");
  const barriers = createDiscordCallBarriers(authority, options);
  return { fixture, authority, session, barriers };
}

test("before barrier observes role removal before the fake lookup runs", async () => {
  const { fixture, authority, session, barriers } = setup();
  const pending = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  assert.deepEqual(authority.callLog(), ["exchangeCode"]);
  authority.removeRole(fixture.guilds.subject, fixture.actors.editor.id);
  assert.equal(pending.release(), true);
  assert.deepEqual(await pending.result, {
    actorId: fixture.actors.editor.id,
    guildId: fixture.guilds.subject,
    role: null,
    roles: [],
  });
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember"]);
  assert.equal(barriers.pendingCount(), 0);
  barriers.assertClean();
});

test("after barrier keeps per-call handles independently releasable in reverse order", async () => {
  const { fixture, authority, session, barriers } = setup();
  const first = barriers.lookupMember(session, fixture.guilds.subject, { hold: "after" });
  const second = barriers.lookupMember(session, fixture.guilds.subject, { hold: "after" });
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember", "lookupMember"]);
  assert.notEqual(first.id, second.id);
  assert.equal(second.release(), true);
  assert.equal(first.release(), true);
  assert.equal((await second.result).role, "editor");
  assert.equal((await first.result).role, "editor");
  assert.equal(first.release(), false);
  assert.equal(barriers.pendingCount(), 0);
  barriers.assertClean();
});

test("after barrier represents the captured lookup result across later role removal", async () => {
  const { fixture, authority, session, barriers } = setup();
  const held = barriers.lookupMember(session, fixture.guilds.subject, { hold: "after" });
  authority.removeRole(fixture.guilds.subject, fixture.actors.editor.id);
  assert.equal(held.release(), true);
  assert.equal((await held.result).role, "editor");
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember"]);
  barriers.assertClean();
});

test("cancelling a before barrier does not call the fake or cancel another consumer", async () => {
  const { fixture, authority, session, barriers } = setup();
  const cancelled = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  const survivor = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  assert.equal(cancelled.cancel(), true);
  await assert.rejects(cancelled.result);
  assert.deepEqual(authority.callLog(), ["exchangeCode"]);
  assert.equal(survivor.release(), true);
  assert.equal((await survivor.result).role, "editor");
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember"]);
  barriers.assertClean();
});

test("later lookup failure is delivered to its own handle", async () => {
  const { fixture, authority, session, barriers } = setup();
  const earlier = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  const later = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  assert.equal(earlier.release(), true);
  assert.equal((await earlier.result).role, "editor");
  authority.setFault("unavailable");
  assert.equal(later.release(), true);
  await assert.rejects(later.result, (error) => error.code === "DEPENDENCY_UNAVAILABLE");
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember", "lookupMember"]);
  barriers.assertClean();
});

test("pending work is bounded and diagnostics omit session values", async () => {
  const { fixture, authority, session, barriers } = setup({ maxPending: 1 });
  const pending = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  assert.throws(
    () => barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" }),
    (error) => error.code === "CAPACITY_EXCEEDED",
  );
  assert.throws(() => barriers.assertClean(), (error) => {
    assert.match(error.message, /1 membership lookup barrier/);
    assert.doesNotMatch(error.message, new RegExp(session));
    return true;
  });
  assert.equal(pending.cancel(), true);
  await assert.rejects(pending.result);
  assert.equal(barriers.pendingCount(), 0);
  barriers.assertClean();
  assert.deepEqual(authority.callLog(), ["exchangeCode"]);
});

test("cleanup rejects outstanding waits and leaves the driver clean", async () => {
  const { fixture, authority, session, barriers } = setup();
  const waitingBefore = barriers.lookupMember(session, fixture.guilds.subject, { hold: "before" });
  const waitingAfter = barriers.lookupMember(session, fixture.guilds.subject, { hold: "after" });
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember"]);
  barriers.cleanup();
  await Promise.all([
    assert.rejects(waitingBefore.result),
    assert.rejects(waitingAfter.result),
  ]);
  assert.equal(barriers.pendingCount(), 0);
  barriers.assertClean();
  assert.deepEqual(authority.callLog(), ["exchangeCode", "lookupMember"]);
});
