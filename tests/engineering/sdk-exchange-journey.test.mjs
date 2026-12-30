import assert from "node:assert/strict";
import { test } from "node:test";
import { createSdkExchangeJourney } from "../support/sdk-exchange-journey.mjs";

const expectCode = (action, code) => assert.throws(action, (error) => error.code === code);

test("queued SDK grant exchanges and resolves a member through public fake methods", async () => {
  const journey = createSdkExchangeJourney();
  journey.queueGrant("editor", "journey-code");
  const authorization = await journey.authorize();
  const session = journey.exchange(authorization.code);
  const member = journey.resolveMember(session);

  assert.equal(member.actorId, journey.fixture.actors.editor.id);
  assert.equal(member.role, "editor");
  assert.deepEqual(journey.browserTrace(), ["authorization:grant"]);
  assert.deepEqual(journey.authority.callLog(), ["exchangeCode", "lookupMember"]);
  assert.equal(
    JSON.stringify({ trace: journey.browserTrace(), calls: journey.authority.callLog() }).includes(
      "journey-code",
    ),
    false,
  );
  assert.equal(
    JSON.stringify({ trace: journey.browserTrace(), calls: journey.authority.callLog() }).includes(
      session,
    ),
    false,
  );
});

test("cancelled authorization never reaches exchange", async () => {
  const journey = createSdkExchangeJourney();
  journey.queueCancellation({ reason: "user-cancelled" });

  assert.deepEqual(await journey.authorize(), {
    status: "cancel",
    detail: { reason: "user-cancelled" },
  });
  assert.deepEqual(journey.browserTrace(), ["authorization:cancel"]);
  assert.deepEqual(journey.authority.callLog(), []);
});

test("dependency outage leaves the code usable for a fresh authorization start", async () => {
  const journey = createSdkExchangeJourney();
  journey.queueGrant("viewer", "retryable-code");
  const first = await journey.authorize();
  journey.authority.setFault("unavailable");
  expectCode(() => journey.exchange(first.code), "DEPENDENCY_UNAVAILABLE");

  journey.authority.setFault(null);
  journey.queueGrant("viewer", "fresh-start-code");
  const second = await journey.authorize();
  const session = journey.exchange(second.code);
  assert.equal(journey.resolveMember(session).role, "viewer");
  assert.deepEqual(journey.browserTrace(), ["authorization:grant", "authorization:grant"]);
  assert.deepEqual(journey.authority.callLog(), ["exchangeCode", "exchangeCode", "lookupMember"]);
  const logged = JSON.stringify({
    trace: journey.browserTrace(),
    calls: journey.authority.callLog(),
  });
  assert.equal(logged.includes("retryable-code"), false);
  assert.equal(logged.includes("fresh-start-code"), false);
  assert.equal(logged.includes(session), false);
});

test("a code expires while the client is paused before exchange", async () => {
  const journey = createSdkExchangeJourney({ codeTtlMs: 25 });
  journey.queueGrant("moderator", "paused-code");
  const authorization = await journey.authorize();
  await journey.clock.advanceByAsync(25);

  expectCode(() => journey.exchange(authorization.code), "INVALID_CODE");
  assert.deepEqual(journey.browserTrace(), ["authorization:grant"]);
  assert.deepEqual(journey.authority.callLog(), ["exchangeCode"]);
  assert.equal(
    JSON.stringify({ trace: journey.browserTrace(), calls: journey.authority.callLog() }).includes(
      "paused-code",
    ),
    false,
  );
});

test("two actors may finish exchange and member resolution in reverse order", async () => {
  const journey = createSdkExchangeJourney();
  journey.queueGrant("viewer", "actor-one-code");
  journey.queueGrant("editor", "actor-two-code");
  const firstAuthorization = await journey.authorize();
  const secondAuthorization = await journey.authorize();

  const secondSession = journey.exchange(secondAuthorization.code);
  const secondMember = journey.resolveMember(secondSession);
  const firstSession = journey.exchange(firstAuthorization.code);
  const firstMember = journey.resolveMember(firstSession);

  assert.equal(secondMember.actorId, journey.fixture.actors.editor.id);
  assert.equal(firstMember.actorId, journey.fixture.actors.viewer.id);
  assert.deepEqual(journey.browserTrace(), ["authorization:grant", "authorization:grant"]);
  assert.deepEqual(journey.authority.callLog(), [
    "exchangeCode",
    "lookupMember",
    "exchangeCode",
    "lookupMember",
  ]);
  const logged = JSON.stringify({
    trace: journey.browserTrace(),
    calls: journey.authority.callLog(),
  });
  assert.equal(logged.includes("actor-one-code"), false);
  assert.equal(logged.includes("actor-two-code"), false);
  assert.equal(logged.includes(firstSession), false);
  assert.equal(logged.includes(secondSession), false);
});
