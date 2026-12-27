import { test } from "node:test";
import assert from "node:assert/strict";
import {
  transition,
  generation,
  activeGrant,
  type BoardState,
  type Context,
  type Command,
} from "../src/grants.js";

const state = (): BoardState => ({
  guild: "g",
  board: "b",
  lineage: "l",
  epoch: 1,
  mode: "moderated",
  lockdown: false,
  boardGeneration: 0n,
  requests: [],
  grants: [],
  usedRequestIds: [],
  lastRequests: {},
});
const ctx = (): Context => ({
  actor: "u",
  guild: "g",
  board: "b",
  lineage: "l",
  now: 1000,
  guildGeneration: 0n,
  memberGeneration: 0n,
  expectedGeneration: 0n,
  read: true,
  moderate: false,
  editRestricted: false,
  actionRestricted: false,
  target: { exists: true, member: true, read: true, editRestricted: false },
  auditAvailable: true,
});
const mod = (): Context => ({ ...ctx(), actor: "m", moderate: true });
const submit: Command = { kind: "submit", requestId: "r" };
const approve: Command = { kind: "approve", target: "u", requestId: "r", grantId: "x" };

test("request, approval, strict expiry and stale revoke fence", () => {
  const s = state();
  const r = transition(s, ctx(), submit);
  assert.equal(r.outcome, "ALLOW");
  const a = transition(r.state, mod(), approve);
  assert.equal(a.outcome, "ALLOW");
  assert.equal(a.state.boardGeneration, 1n);
  assert.equal(activeGrant(a.state, "u", 600999), true);
  assert.equal(activeGrant(a.state, "u", 601000), false);
  const revoked = transition(
    a.state,
    { ...mod(), expectedGeneration: 1n },
    { kind: "revoke", target: "u" },
  );
  assert.equal(revoked.outcome, "ALLOW");
  assert.equal(revoked.state.boardGeneration, 2n);
  assert.equal(
    transition(
      revoked.state,
      { ...mod(), expectedGeneration: 1n },
      { kind: "issue", target: "u", grantId: "y" },
    ).outcome,
    "POLICY_STALE",
  );
});

test("refusals preserve all state", () => {
  const s = state();
  const before = structuredClone(s);
  const cases: [Context, Command, string][] = [
    [{ ...ctx(), read: false }, submit, "FORBIDDEN"],
    [{ ...ctx(), guild: "other" }, submit, "NOT_FOUND"],
    [{ ...ctx(), editRestricted: true }, submit, "FORBIDDEN"],
    [{ ...ctx(), moderate: true }, submit, "FORBIDDEN"],
    [ctx(), approve, "FORBIDDEN"],
    [mod(), { ...approve, target: "m" }, "FORBIDDEN"],
    [{ ...mod(), target: { ...mod().target, read: false } }, approve, "FORBIDDEN"],
    [mod(), approve, "CONFLICT"],
    [{ ...mod(), expectedGeneration: 4n }, approve, "POLICY_STALE"],
    [
      { ...mod(), auditAvailable: false },
      { kind: "issue", target: "u", grantId: "x" },
      "DEPENDENCY_UNAVAILABLE",
    ],
    [mod(), { kind: "issue", target: "u", grantId: "x", minutes: 61 }, "INVALID_MESSAGE"],
  ];
  for (const [c, cmd, outcome] of cases) {
    const result = transition(s, c, cmd);
    assert.equal(result.outcome, outcome);
    assert.deepEqual(result.state, before);
  }
  assert.deepEqual(s, before);
});

test("replacement requests, queue rate, direct grant, lockdown and generation overflow", () => {
  let s = transition(state(), ctx(), submit).state;
  assert.equal(transition(s, ctx(), submit).outcome, "CONFLICT");
  assert.equal(transition(s, mod(), { ...approve, requestId: "wrong" }).outcome, "CONFLICT");
  s = transition(s, ctx(), { kind: "withdraw", requestId: "r" }).state;
  assert.equal(
    transition(s, { ...ctx(), now: 2000 }, { kind: "submit", requestId: "new" }).outcome,
    "RATE_LIMITED",
  );
  s = transition(s, { ...ctx(), now: 11000 }, { kind: "submit", requestId: "new" }).state;
  const issued = transition(
    s,
    { ...mod(), now: 11000 },
    { kind: "issue", target: "u", grantId: "x" },
  );
  assert.equal(issued.outcome, "ALLOW");
  assert.equal(issued.state.requests.length, 0);
  assert.equal(
    transition(
      issued.state,
      { ...mod(), now: 11000, expectedGeneration: 1n },
      { kind: "issue", target: "u", grantId: "y" },
    ).outcome,
    "CONFLICT",
  );
  const locked = { ...issued.state, lockdown: true };
  assert.equal(activeGrant(locked, "u", 11000), false);
  assert.equal(
    transition(
      locked,
      { ...mod(), expectedGeneration: 1n },
      { kind: "issue", target: "v", grantId: "y" },
    ).outcome,
    "FORBIDDEN",
  );
  assert.equal(generation(1n << 64n, 0n, 0n), null);
  assert.equal(
    transition(
      { ...state(), boardGeneration: (1n << 64n) - 1n },
      { ...mod(), expectedGeneration: (1n << 64n) - 1n },
      { kind: "issue", target: "u", grantId: "x" },
    ).outcome,
    "DEPENDENCY_UNAVAILABLE",
  );
});

test("cleanup voids grants and pending requests without reviving them", async () => {
  const { cleanup, retireMember } = await import("../src/grants.js");
  const granted = transition(state(), mod(), { kind: "issue", target: "u", grantId: "x" }).state;
  const cleaned = cleanup(granted, { kind: "member", user: "u" });
  assert.equal(activeGrant(cleaned, "u", 1000), false);
  assert.equal(activeGrant({ ...cleaned, lockdown: false }, "u", 1000), false);
  assert.equal(cleaned.boardGeneration, granted.boardGeneration);
  assert.equal(retireMember(3n, 7n), 8n);
  assert.equal(retireMember(3n, (1n << 64n) - 1n), null);
});

test("serialized competing approvals and fresh evidence fail closed", () => {
  const pending = transition(state(), ctx(), submit).state;
  const first = transition(pending, mod(), approve);
  assert.equal(first.outcome, "ALLOW");
  const second = transition(first.state, mod(), approve);
  assert.equal(second.outcome, "POLICY_STALE");
  assert.deepEqual(second.state, first.state);
  const lostRead = transition(
    pending,
    { ...mod(), target: { ...mod().target, member: false } },
    approve,
  );
  assert.equal(lostRead.outcome, "FORBIDDEN");
  assert.deepEqual(lostRead.state, pending);
  const expired = transition(pending, { ...mod(), now: 901000 }, approve);
  assert.equal(expired.outcome, "CONFLICT");
});
