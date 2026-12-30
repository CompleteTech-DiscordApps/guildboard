import { test } from "node:test";
import assert from "node:assert/strict";
import { transition, type BoardState, type Command, type Context } from "../src/grants.js";

const initial = (): BoardState => ({
  guild: "guild",
  board: "board",
  lineage: "lineage",
  epoch: 7n,
  mode: "moderated",
  lockdown: false,
  boardGeneration: 0n,
  requests: [],
  grants: [],
  usedRequestIds: [],
  lastRequests: {},
});

const context = (actor: string, now: number, moderator = false, expectedGeneration = 0n): Context => ({
  actor,
  guild: "guild",
  board: "board",
  lineage: "lineage",
  now,
  guildGeneration: 0n,
  memberGeneration: 0n,
  expectedGeneration,
  read: true,
  moderate: moderator,
  editRestricted: false,
  actionRestricted: false,
  target: { exists: true, member: true, moderate: false, read: true, editRestricted: false },
  auditAvailable: true,
});

const submit = (requestId: string): Command => ({ kind: "submit", requestId });
const withdraw = (requestId: string): Command => ({ kind: "withdraw", requestId });
const deny = (target: string, requestId: string): Command => ({ kind: "deny", target, requestId });
const approve = (target: string, requestId: string): Command => ({
  kind: "approve",
  target,
  requestId,
  grantId: `grant-${requestId}`,
});

function queuedTwo(): { state: BoardState; cutoff: number } {
  const firstAt = 100_000;
  const firstCutoff = firstAt + 15 * 60_000;
  const first = transition(initial(), context("alice", firstAt), submit("request-alice-1"));
  assert.equal(first.outcome, "ALLOW");
  assert.equal(first.state.boardGeneration, 0n);
  const secondAt = firstAt + 1_000;
  const second = transition(first.state, context("bob", secondAt), submit("request-bob-1"));
  assert.equal(second.outcome, "ALLOW");
  assert.equal(second.state.boardGeneration, 0n);
  assert.deepEqual(second.state.usedRequestIds, ["request-alice-1", "request-bob-1"]);
  return { state: second.state, cutoff: firstCutoff };
}

test("request cutoff branches preserve the younger request for approval, denial, and withdrawal", () => {
  const { state: shared, cutoff } = queuedTwo();
  const points = [cutoff - 1, cutoff, cutoff + 1];

  for (const now of points) {
    const before = structuredClone(shared);
    const olderLive = now < cutoff;
    const expectedAlice = olderLive ? "ALLOW" : "CONFLICT";
    const expectedRequests = olderLive ? [shared.requests[1]] : [...shared.requests];

    const approvedAlice = transition(
      shared,
      context("moderator", now, true),
      approve("alice", "request-alice-1"),
    );
    assert.equal(approvedAlice.outcome, expectedAlice, `Alice approval at ${now}`);
    if (olderLive) {
      assert.equal(approvedAlice.state.boardGeneration, 1n);
      assert.deepEqual(approvedAlice.state.requests, expectedRequests);
      assert.deepEqual(approvedAlice.state.grants, [{
        id: "grant-request-alice-1",
        user: "alice",
        issuer: "moderator",
        epoch: shared.epoch,
        issuedAt: now,
        expiresAt: now + 10 * 60_000,
        state: "active",
        generation: 1n,
      }]);
    } else {
      assert.deepEqual(approvedAlice, { outcome: "CONFLICT", state: before });
    }

    const deniedAlice = transition(
      shared,
      context("moderator", now, true),
      deny("alice", "request-alice-1"),
    );
    assert.equal(deniedAlice.outcome, expectedAlice, `Alice denial at ${now}`);
    assert.equal(deniedAlice.state.boardGeneration, 0n);
    assert.deepEqual(deniedAlice.state.requests, expectedRequests);
    assert.deepEqual(deniedAlice.state.grants, []);
    if (!olderLive) assert.deepEqual(deniedAlice, { outcome: "CONFLICT", state: before });

    const withdrawnAlice = transition(
      shared,
      context("alice", now),
      withdraw("request-alice-1"),
    );
    assert.equal(withdrawnAlice.outcome, expectedAlice, `Alice withdrawal at ${now}`);
    assert.equal(withdrawnAlice.state.boardGeneration, 0n);
    assert.deepEqual(withdrawnAlice.state.requests, expectedRequests);
    assert.deepEqual(withdrawnAlice.state.usedRequestIds, shared.usedRequestIds);
    if (!olderLive) assert.deepEqual(withdrawnAlice, { outcome: "CONFLICT", state: before });

    const approvedBob = transition(
      shared,
      context("moderator", now, true),
      approve("bob", "request-bob-1"),
    );
    assert.equal(approvedBob.outcome, "ALLOW", `Bob approval at ${now}`);
    assert.equal(approvedBob.state.boardGeneration, 1n);
    assert.deepEqual(approvedBob.state.requests, [shared.requests[0]]);
    assert.deepEqual(approvedBob.state.usedRequestIds, shared.usedRequestIds);
    assert.equal(approvedBob.state.grants[0]?.user, "bob");
    assert.equal(approvedBob.state.grants[0]?.issuer, "moderator");
    assert.equal(approvedBob.state.grants[0]?.generation, 1n);

    const deniedBob = transition(
      shared,
      context("moderator", now, true),
      deny("bob", "request-bob-1"),
    );
    assert.equal(deniedBob.outcome, "ALLOW", `Bob denial at ${now}`);
    assert.equal(deniedBob.state.boardGeneration, 0n);
    assert.deepEqual(deniedBob.state.requests, [shared.requests[0]]);
    assert.deepEqual(deniedBob.state.usedRequestIds, shared.usedRequestIds);

    const withdrawnBob = transition(
      shared,
      context("bob", now),
      withdraw("request-bob-1"),
    );
    assert.equal(withdrawnBob.outcome, "ALLOW", `Bob withdrawal at ${now}`);
    assert.equal(withdrawnBob.state.boardGeneration, 0n);
    assert.deepEqual(withdrawnBob.state.requests, [shared.requests[0]]);
    assert.deepEqual(withdrawnBob.state.usedRequestIds, shared.usedRequestIds);

    assert.deepEqual(shared, before, "each branch starts from unchanged shared state");
  }
});

test("resubmission gets a fresh ID and stale request decisions cannot consume it", () => {
  const firstAt = 200_000;
  const first = transition(initial(), context("alice", firstAt), submit("request-old"));
  assert.equal(first.outcome, "ALLOW");
  const withdrawn = transition(first.state, context("alice", firstAt + 1), withdraw("request-old"));
  assert.equal(withdrawn.outcome, "ALLOW");
  assert.equal(withdrawn.state.boardGeneration, 0n);
  assert.deepEqual(withdrawn.state.requests, []);
  assert.deepEqual(withdrawn.state.usedRequestIds, ["request-old"]);

  const tooSoon = transition(
    withdrawn.state,
    context("alice", firstAt + 9_999),
    submit("request-too-soon"),
  );
  assert.deepEqual(tooSoon, { outcome: "RATE_LIMITED", state: withdrawn.state });

  const replacementAt = firstAt + 10_000;
  const replacement = transition(
    withdrawn.state,
    context("alice", replacementAt),
    submit("request-new"),
  );
  assert.equal(replacement.outcome, "ALLOW");
  assert.equal(replacement.state.boardGeneration, 0n);
  assert.deepEqual(replacement.state.requests, [{
    id: "request-new",
    user: "alice",
    epoch: replacement.state.epoch,
    at: replacementAt,
  }]);
  assert.deepEqual(replacement.state.usedRequestIds, ["request-old", "request-new"]);

  for (const [caller, command] of [
    [context("alice", replacementAt), withdraw("request-old")],
    [context("moderator", replacementAt, true), deny("alice", "request-old")],
    [context("moderator", replacementAt, true), approve("alice", "request-old")],
  ] as const) {
    const before = structuredClone(replacement.state);
    assert.deepEqual(transition(replacement.state, caller, command), {
      outcome: "CONFLICT",
      state: before,
    });
    assert.deepEqual(replacement.state, before);
  }

  const approved = transition(
    replacement.state,
    context("moderator", replacementAt, true),
    approve("alice", "request-new"),
  );
  assert.equal(approved.outcome, "ALLOW");
  assert.equal(approved.state.boardGeneration, 1n);
  assert.deepEqual(approved.state.usedRequestIds, ["request-old", "request-new"]);
  assert.deepEqual(approved.state.requests, []);
  assert.deepEqual(approved.state.grants, [{
    id: "grant-request-new",
    user: "alice",
    issuer: "moderator",
    epoch: replacement.state.epoch,
    issuedAt: replacementAt,
    expiresAt: replacementAt + 10 * 60_000,
    state: "active",
    generation: 1n,
  }]);
});
