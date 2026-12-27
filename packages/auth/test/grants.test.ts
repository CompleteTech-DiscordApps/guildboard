import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanup,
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
  epoch: 1n,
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
  target: { exists: true, member: true, moderate: false, read: true, editRestricted: false },
  auditAvailable: true,
});
const mod = (): Context => ({ ...ctx(), actor: "m", moderate: true });
const deny: Command = { kind: "deny", target: "u", requestId: "r" };
const revoke: Command = { kind: "revoke", target: "u" };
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
  assert.equal(activeGrant(a.state, "v", 600999), false);
  const reader = { ...ctx(), actor: "v", now: 600999, expectedGeneration: 1n };
  const queued = transition(a.state, reader, { ...submit, requestId: "other" });
  assert.equal(queued.outcome, "ALLOW");
  assert.deepEqual(queued.state.requests, [
    { id: "other", user: "v", epoch: a.state.epoch, at: reader.now },
  ]);
  assert.deepEqual(queued.state.grants, a.state.grants);
  assert.equal(activeGrant(a.state, "u", 601000), false);
  const before = structuredClone(a.state);
  for (const moderate of [false, true]) {
    const recipient = {
      ...ctx(),
      moderate,
      target: { ...ctx().target, moderate },
      expectedGeneration: 1n,
    };
    assert.deepEqual(transition(a.state, recipient, revoke), {
      outcome: "FORBIDDEN",
      state: before,
    });
    assert.deepEqual(a.state, before);
  }
  const moderator = {
    ...mod(),
    target: { ...mod().target, moderate: true },
    expectedGeneration: 1n,
  };
  const revoked = transition(a.state, moderator, revoke);
  assert.deepEqual(revoked.state.grants, [{ ...before.grants[0], state: "revoked" }]);
  assert.equal(activeGrant(revoked.state, "u", moderator.now), false);
  assert.deepEqual(a.state, before);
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

test("submit checks edit restrictions before a stale generation", () => {
  const s = { ...state(), boardGeneration: 1n };
  const before = structuredClone(s);
  assert.deepEqual(transition(s, { ...ctx(), editRestricted: true }, submit), {
    outcome: "FORBIDDEN",
    state: before,
  });
  assert.deepEqual(transition(s, ctx(), submit), { outcome: "POLICY_STALE", state: before });
  assert.deepEqual(s, before);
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

test("the board accepts 50 live requests and frees a slot at the oldest expiry", () => {
  let s = state();
  const start = ctx().now;
  for (let i = 1; i <= 50; i++) {
    const reader = { ...ctx(), actor: `u${i}`, now: start + (i - 1) * 1000 };
    const queued = transition(s, reader, { ...submit, requestId: `r${i}` });
    assert.equal(queued.outcome, "ALLOW");
    s = queued.state;
    assert.equal(s.requests.length, i);
  }

  const expiry = start + 15 * 60000;
  const reader = { ...ctx(), actor: "u51", now: expiry - 1 };
  const request = { ...submit, requestId: "r51" };
  const before = structuredClone(s);
  assert.deepEqual(transition(s, reader, request), { outcome: "RATE_LIMITED", state: before });
  assert.deepEqual(s, before);

  const retry = transition(s, { ...reader, now: expiry }, request);
  assert.equal(retry.outcome, "ALLOW");
  assert.deepEqual(retry.state.requests, [
    ...before.requests.slice(1),
    { id: request.requestId, user: reader.actor, epoch: s.epoch, at: expiry },
  ]);
});

test("replacement requests, queue rate, direct grant, lockdown and generation overflow", () => {
  let s = transition(state(), ctx(), submit).state;
  const pending = structuredClone(s);
  assert.deepEqual(transition(s, ctx(), { ...submit, requestId: "new" }), {
    outcome: "CONFLICT",
    state: pending,
  });
  assert.deepEqual(s, pending);
  assert.equal(transition(s, mod(), { ...approve, requestId: "wrong" }).outcome, "CONFLICT");
  s = transition(s, ctx(), { kind: "withdraw", requestId: "r" }).state;
  const withdrawn = structuredClone(s);
  assert.deepEqual(transition(s, { ...ctx(), now: 11000 }, submit), {
    outcome: "CONFLICT",
    state: withdrawn,
  });
  assert.deepEqual(s, withdrawn);
  assert.deepEqual(transition(s, { ...ctx(), now: 10999 }, { ...submit, requestId: "new" }), {
    outcome: "RATE_LIMITED",
    state: withdrawn,
  });
  assert.deepEqual(s, withdrawn);
  const replacement = transition(s, { ...ctx(), now: 11000 }, { ...submit, requestId: "new" });
  assert.equal(replacement.outcome, "ALLOW");
  s = replacement.state;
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
  const { retireMember } = await import("../src/grants.js");
  let s = transition(state(), ctx(), submit).state;
  s = transition(s, { ...ctx(), actor: "v" }, { ...submit, requestId: "other" }).state;
  s = transition(s, mod(), { kind: "issue", target: "w", grantId: "x" }).state;
  s = transition(
    s,
    { ...mod(), expectedGeneration: 1n },
    { kind: "issue", target: "z", grantId: "y" },
  ).state;
  assert.deepEqual(
    s.requests.map((r) => r.user),
    ["u", "v"],
  );
  assert.deepEqual(
    s.grants.map((g) => g.user),
    ["w", "z"],
  );
  assert.ok(s.grants.every((g) => activeGrant(s, g.user, 1000)));
  const before = structuredClone(s);
  const one = cleanup(s, { kind: "member", user: "u" }, 1000);
  assert.deepEqual(one.requests, [s.requests[1]]);
  assert.deepEqual(one.grants, s.grants);
  const two = cleanup(one, { kind: "member", user: "w" }, 1000);
  assert.deepEqual(two.requests, one.requests);
  assert.deepEqual(two.grants, [{ ...s.grants[0], state: "revoked" }, s.grants[1]]);
  assert.equal(two.boardGeneration, s.boardGeneration);
  for (const now of [NaN, -1, 0.5]) {
    assert.throws(() => cleanup(s, { kind: "board" }, now), RangeError);
  }
  const all = cleanup(s, { kind: "board" }, 1000);
  assert.deepEqual(all.requests, []);
  assert.deepEqual(
    all.grants,
    s.grants.map((g) => ({ ...g, state: "revoked" })),
  );
  assert.equal(all.boardGeneration, s.boardGeneration);
  assert.deepEqual(s, before);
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

const issue: Command = { kind: "issue", target: "u", grantId: "x" };

for (const command of [issue, deny]) {
  test(`${command.kind} requires a different moderator when the target can moderate`, () => {
    const s = command.kind === "issue" ? state() : transition(state(), ctx(), submit).state;
    const before = structuredClone(s);
    const moderator = { ...mod(), target: { ...mod().target, moderate: true } };
    const self = { ...moderator, actor: command.target };
    assert.deepEqual(transition(s, self, command), { outcome: "FORBIDDEN", state: before });
    assert.deepEqual(s, before);

    const allowed = transition(s, moderator, command);
    assert.equal(allowed.outcome, "ALLOW");
    if (command.kind === "issue") {
      assert.equal(activeGrant(allowed.state, command.target, moderator.now), true);
    } else {
      assert.deepEqual(allowed.state.requests, []);
    }
    assert.deepEqual(s, before);
  });
}

for (const command of [issue, approve, deny, revoke]) {
  test(`${command.kind} requires a moderator and a resolved target before checking generation`, () => {
    const initial = { ...state(), boardGeneration: 1n };
    const s =
      command.kind === "revoke"
        ? transition(initial, { ...mod(), expectedGeneration: 1n }, issue).state
        : transition(initial, { ...ctx(), expectedGeneration: 1n }, submit).state;
    const before = structuredClone(s);
    const moderator = { ...mod(), expectedGeneration: s.boardGeneration };
    assert.equal(transition(s, moderator, command).outcome, "ALLOW");
    assert.deepEqual(s, before);

    const reader = { ...moderator, moderate: false };
    assert.deepEqual(transition(s, reader, command), { outcome: "FORBIDDEN", state: before });
    assert.deepEqual(s, before);

    const target = { ...moderator.target, exists: false };
    for (const expectedGeneration of [s.boardGeneration, s.boardGeneration - 1n]) {
      const unresolved = { ...moderator, target, expectedGeneration };
      assert.deepEqual(transition(s, unresolved, command), { outcome: "NOT_FOUND", state: before });
      assert.deepEqual(s, before);
      assert.deepEqual(transition(s, { ...unresolved, moderate: false }, command), {
        outcome: "FORBIDDEN",
        state: before,
      });
      assert.deepEqual(s, before);
    }
  });
}

for (const component of ["guildGeneration", "memberGeneration"] as const) {
  test(`issue rejects an old generation after a change to ${component}`, () => {
    const s = { ...state(), boardGeneration: 3n };
    const before = structuredClone(s);
    const previous = {
      ...mod(),
      guildGeneration: 2n,
      memberGeneration: 5n,
      expectedGeneration: 10n,
    };
    assert.equal(transition(s, previous, issue).outcome, "ALLOW");
    const changed = { ...previous, [component]: previous[component] + 1n };
    assert.deepEqual(transition(s, changed, issue), { outcome: "POLICY_STALE", state: before });
    assert.deepEqual(s, before);

    const issued = transition(s, { ...changed, expectedGeneration: 11n }, issue);
    assert.equal(issued.outcome, "ALLOW");
    assert.equal(issued.state.boardGeneration, 4n);
    assert.equal(issued.state.grants[0]?.generation, 12n);
    assert.deepEqual(s, before);
  });
}

test("a direct grant blocks submission until its expiry", () => {
  const issued = transition(state(), mod(), issue);
  assert.equal(issued.outcome, "ALLOW");
  const reader = { ...ctx(), expectedGeneration: issued.state.boardGeneration };
  const expiry = reader.now + 600000;
  const before = structuredClone(issued.state);
  assert.deepEqual(transition(issued.state, { ...reader, now: expiry - 1 }, submit), {
    outcome: "FORBIDDEN",
    state: before,
  });
  assert.deepEqual(issued.state, before);
  assert.equal(transition(issued.state, { ...reader, now: expiry }, submit).outcome, "ALLOW");
});

test("lockdown blocks approval without changing the pending request", () => {
  const pending = transition(state(), ctx(), submit);
  assert.equal(pending.outcome, "ALLOW");
  const locked = { ...pending.state, lockdown: true };
  const before = structuredClone(locked);
  assert.deepEqual(transition(locked, mod(), approve), { outcome: "FORBIDDEN", state: before });
  assert.deepEqual(locked, before);
});

test("revocation and cleanup preserve an unswept grant replaced at its deadline", () => {
  const first = transition(state(), mod(), { ...issue, minutes: 1 });
  assert.equal(first.outcome, "ALLOW");
  const now = mod().now + 60000;
  const replacement = transition(
    first.state,
    { ...mod(), now, expectedGeneration: 1n },
    { ...issue, grantId: "y" },
  );
  assert.equal(replacement.outcome, "ALLOW");
  const before = structuredClone(replacement.state);
  assert.deepEqual(
    before.grants.map((g) => g.id),
    ["x", "y"],
  );
  assert.deepEqual(before.grants[0], first.state.grants[0]);
  const expected = [before.grants[0], { ...before.grants[1], state: "revoked" }];
  const revoked = transition(
    replacement.state,
    { ...mod(), now, expectedGeneration: 2n },
    { kind: "revoke", target: "u" },
  );
  assert.deepEqual(revoked, {
    outcome: "ALLOW",
    state: { ...before, boardGeneration: 3n, grants: expected },
  });
  for (const scope of [{ kind: "member", user: "u" }, { kind: "board" }] as const) {
    assert.deepEqual(cleanup(replacement.state, scope, now), { ...before, grants: expected });
  }
  assert.deepEqual(replacement.state, before);
});

for (const [command, actor] of [
  [submit, ctx],
  [issue, mod],
] as const) {
  test(`${command.kind} denies other modes, scope mismatches and action restrictions without effects`, () => {
    assert.equal(transition(state(), actor(), command).outcome, "ALLOW");
    const cases: [BoardState, Context, string][] = [
      [{ ...state(), mode: "open" }, actor(), "FORBIDDEN"],
      [{ ...state(), mode: "locked" }, actor(), "FORBIDDEN"],
      [{ ...state(), lockdown: true }, actor(), "FORBIDDEN"],
      [state(), { ...actor(), board: "other" }, "NOT_FOUND"],
      [state(), { ...actor(), lineage: "other" }, "NOT_FOUND"],
      [state(), { ...actor(), actionRestricted: true }, "FORBIDDEN"],
    ];
    for (const [s, c, outcome] of cases) {
      const before = structuredClone(s);
      assert.deepEqual(transition(s, c, command), { outcome, state: before });
      assert.deepEqual(s, before);
    }
  });
}

test("promotion while pending requires a direct grant from another moderator", () => {
  const pending = transition(state(), ctx(), submit).state;
  const before = structuredClone(pending);
  const fresh = mod();
  fresh.target.moderate = true;
  assert.deepEqual(transition(pending, fresh, approve), { outcome: "FORBIDDEN", state: before });
  const issued = transition(pending, fresh, issue);
  assert.equal(issued.outcome, "ALLOW");
  assert.equal(activeGrant(issued.state, "u", fresh.now), true);
  assert.deepEqual(issued.state.requests, []);
  assert.deepEqual(pending, before);
});

test("issue checks target eligibility before generation and grant conflicts after", () => {
  const s = { ...state(), boardGeneration: 1n };
  const before = structuredClone(s);
  for (const change of [{ member: false }, { read: false }, { editRestricted: true }]) {
    const c = { ...mod(), target: { ...mod().target, ...change } };
    assert.deepEqual(transition(s, c, issue), { outcome: "FORBIDDEN", state: before });
  }
  const active = transition(state(), mod(), issue).state;
  assert.equal(activeGrant(active, "u", 1000), true);
  assert.deepEqual(transition(active, mod(), { ...issue, grantId: "y" }), {
    outcome: "POLICY_STALE",
    state: active,
  });
});

test("denial removes only the matching request and delayed commands preserve its replacement", () => {
  const pending = transition(state(), ctx(), submit).state;
  const other = transition(
    pending,
    { ...ctx(), actor: "v" },
    { ...submit, requestId: "other" },
  ).state;
  const denied = transition(other, mod(), deny);
  assert.deepEqual(denied, {
    outcome: "ALLOW",
    state: { ...other, requests: [other.requests[1]] },
  });
  const now = 11000;
  const replacement = transition(denied.state, { ...ctx(), now }, { ...submit, requestId: "new" });
  assert.equal(replacement.outcome, "ALLOW");
  const before = structuredClone(replacement.state);
  assert.deepEqual(
    before.requests.map((r) => r.id),
    ["other", "new"],
  );
  const delayed: [Context, Command][] = [
    [mod(), approve],
    [mod(), deny],
    [ctx(), { kind: "withdraw", requestId: "r" }],
  ];
  for (const [c, command] of delayed) {
    assert.deepEqual(transition(replacement.state, { ...c, now }, command), {
      outcome: "CONFLICT",
      state: before,
    });
    assert.deepEqual(replacement.state, before);
  }
});

test("requests and grants distinguish adjacent epochs beyond safe integers", () => {
  const epoch = 1n << 53n;
  const pending = transition({ ...state(), epoch }, ctx(), submit).state;
  assert.equal(pending.requests[0]?.epoch, epoch);
  const next = { ...pending, epoch: epoch + 1n };
  assert.deepEqual(transition(next, mod(), approve), { outcome: "CONFLICT", state: next });
  const granted = transition(pending, mod(), approve).state;
  assert.equal(activeGrant({ ...granted, epoch: next.epoch }, "u", 1000), false);
  for (const value of [0n, next.epoch, (1n << 64n) - 1n]) {
    const current: BoardState = transition({ ...state(), epoch: value }, ctx(), submit).state;
    assert.equal(current.requests[0]?.epoch, value);
    const issued: BoardState = transition(current, mod(), approve).state;
    assert.equal(issued.grants[0]?.epoch, value);
    assert.equal(activeGrant(issued, "u", 1000), true);
  }
});

test("invalid board and stored epochs fail closed", () => {
  for (const epoch of [-1n, 1n << 64n, 1 as unknown as bigint]) {
    const pending: BoardState = transition(state(), ctx(), submit).state;
    const granted: BoardState = transition(state(), mod(), issue).state;
    const invalid: BoardState[] = [
      { ...state(), epoch },
      { ...pending, requests: pending.requests.map((r) => ({ ...r, epoch })) },
      { ...granted, grants: granted.grants.map((g) => ({ ...g, epoch })) },
    ];
    for (const s of invalid) {
      const before: BoardState = structuredClone(s);
      assert.deepEqual(transition(s, ctx(), submit), {
        outcome: "DEPENDENCY_UNAVAILABLE",
        state: before,
      });
      assert.equal(activeGrant({ ...s, epoch }, "u", 1000), false);
    }
  }
});
