import assert from "node:assert/strict";
import test from "node:test";
import { initialState, transition, canWrite } from "../src/modes.js";
import type { Actor, State, Command } from "../src/modes.js";

const reader: Actor = {
  id: "reader",
  session: true,
  read: true,
  edit: false,
  moderate: false,
  restricted: false,
  lockdown: false,
  actionAllowed: true,
};
const moderator: Actor = { ...reader, id: "mod", moderate: true };
const start = (): State => initialState("guild", "board", "lineage");
const run = (state: State, actor: Actor, command: Command) =>
  transition(state, actor, command, {
    lineage: "lineage",
    generation: state.generation,
    revision: state.revision,
    now: 100,
    available: true,
  });
const ok = (result: ReturnType<typeof run>): State => {
  assert.equal(result.ok, true);
  return result.state;
};

test("write matrix and mandatory fences", () => {
  const rows = [
    [false, false, false, [false, false, false]],
    [true, false, false, [true, false, false]],
    [false, true, false, [false, false, false]],
    [true, true, false, [true, true, false]],
    [false, false, true, [false, true, false]],
    [true, false, true, [true, true, false]],
  ] as const;
  for (const [edit, moderate, grant, expected] of rows)
    for (const [i, mode] of (["open", "moderated", "locked"] as const).entries()) {
      const state = {
        ...start(),
        mode,
        grants: grant ? [{ user: reader.id, epoch: 0n, expiresAt: 101 }] : [],
      };
      const actor = { ...reader, edit, moderate };
      assert.equal(canWrite(state, actor, 0n, 100, true), expected[i]);
      for (const override of [
        { restricted: true },
        { lockdown: true },
        { session: false },
        { read: false },
      ])
        assert.equal(canWrite(state, { ...actor, ...override }, 0n, 100, true), false);
      assert.equal(canWrite(state, actor, 1n, 100, true), false);
      assert.equal(canWrite(state, actor, 0n, 100, false), false);
    }
  const state = { ...start(), grants: [{ user: reader.id, epoch: 0n, expiresAt: 100 }] };
  assert.equal(canWrite(state, reader, 0n, 100, true), false);
  assert.equal(
    canWrite(
      { ...state, grants: [{ user: reader.id, epoch: 1n, expiresAt: 101 }] },
      reader,
      0n,
      100,
      true,
    ),
    false,
  );
});

test("mode changes fence competitors, clear grants and requests, and refuse without mutation", () => {
  let state = ok(run(start(), reader, { type: "request", requestId: "r1", rateAllowed: true }));
  state = ok(
    run(state, moderator, { type: "grant", target: "other", targetEligible: true, expiresAt: 200 }),
  );
  const before = structuredClone(state);
  const fence = {
    lineage: "lineage",
    generation: state.generation,
    revision: state.revision,
    now: 100,
    available: true,
  };
  const changed = ok(transition(state, moderator, { type: "mode", mode: "locked" }, fence));
  assert.equal(changed.epoch, 1n);
  assert.equal(changed.generation, state.generation + 1n);
  assert.deepEqual(changed.requests, []);
  assert.deepEqual(changed.grants, []);
  assert.deepEqual(state, before);
  assert.deepEqual(transition(changed, moderator, { type: "mode", mode: "open" }, fence), {
    ok: false,
    error: "POLICY_STALE",
  });
  assert.equal(run(state, reader, { type: "mode", mode: "open" }).ok, false);
  assert.equal(run(state, moderator, { type: "mode", mode: "moderated" }).ok, false);
  assert.deepEqual(state, before);
});

test("request identity, grant lifecycle, restrictions and failure cases", () => {
  const state = start();
  const request: Command = { type: "request", requestId: "r1", rateAllowed: true };
  for (const actor of [
    moderator,
    { ...reader, restricted: true },
    { ...reader, lockdown: true },
    { ...reader, read: false },
    { ...reader, session: false },
  ])
    assert.equal(run(state, actor, request).ok, false);
  assert.equal(run(state, reader, { ...request, rateAllowed: false }).ok, false);
  const pending = ok(run(state, reader, request));
  assert.equal(run(pending, reader, request).ok, false);
  assert.equal(
    run(pending, moderator, {
      type: "approve",
      target: "reader",
      requestId: "wrong",
      targetEligible: true,
      expiresAt: 200,
    }).ok,
    false,
  );
  assert.equal(
    run(
      pending,
      { ...moderator, id: "reader" },
      { type: "approve", target: "reader", requestId: "r1", targetEligible: true, expiresAt: 200 },
    ).ok,
    false,
  );
  assert.equal(
    run(pending, moderator, {
      type: "approve",
      target: "reader",
      requestId: "r1",
      targetEligible: false,
      expiresAt: 200,
    }).ok,
    false,
  );
  const granted = ok(
    run(pending, moderator, {
      type: "approve",
      target: "reader",
      requestId: "r1",
      targetEligible: true,
      expiresAt: 200,
    }),
  );
  assert.equal(granted.generation, 1n);
  assert.equal(canWrite(granted, reader, 1n, 100, true), true);
  const revoked = ok(run(granted, moderator, { type: "revoke", target: "reader" }));
  assert.equal(revoked.generation, 2n);
  assert.equal(canWrite(revoked, reader, 2n, 100, true), false);
  assert.equal(run(pending, reader, { type: "withdraw", requestId: "wrong" }).ok, false);
  assert.deepEqual(ok(run(pending, reader, { type: "withdraw", requestId: "r1" })).requests, []);
  assert.deepEqual(
    ok(run(pending, moderator, { type: "deny", target: "reader", requestId: "r1" })).requests,
    [],
  );
  assert.deepEqual(
    pending.requests.map((r) => r.requestId),
    ["r1"],
  );
});

test("unavailable dependencies, scope, revision and counter exhaustion fail closed", () => {
  const state = start();
  const command: Command = { type: "mode", mode: "open" };
  const fence = { lineage: "lineage", generation: 0n, revision: 0n, now: 100, available: true };
  for (const override of [
    { available: false },
    { lineage: "other" },
    { generation: 1n },
    { revision: 1n },
    { now: NaN },
  ])
    assert.equal(transition(state, moderator, command, { ...fence, ...override }).ok, false);
  for (const exhausted of [{ epoch: (1n << 64n) - 1n }, { generation: (1n << 64n) - 1n }])
    assert.equal(run({ ...state, ...exhausted }, moderator, command).ok, false);
});

test("every mode transition and moderator control permission", () => {
  for (const source of ["open", "moderated", "locked"] as const) {
    for (const target of ["open", "moderated", "locked"] as const) {
      const state = { ...start(), mode: source };
      const before = structuredClone(state);
      for (const actor of [
        reader,
        { ...reader, edit: true },
        { ...reader, restricted: true },
        { ...reader, actionAllowed: false },
      ]) {
        assert.equal(run(state, actor, { type: "mode", mode: target }).ok, false);
      }
      assert.equal(run(state, moderator, { type: "mode", mode: target }).ok, source !== target);
      assert.deepEqual(state, before);
    }
  }
});

test("direct grants clear requests and stale request identities cannot approve replacements", () => {
  let state = ok(run(start(), reader, { type: "request", requestId: "old", rateAllowed: true }));
  state = ok(run(state, reader, { type: "withdraw", requestId: "old" }));
  assert.equal(
    run(state, reader, { type: "request", requestId: "old", rateAllowed: true }).ok,
    false,
  );
  state = ok(run(state, reader, { type: "request", requestId: "new", rateAllowed: true }));
  const before = structuredClone(state);
  assert.equal(
    run(state, moderator, {
      type: "approve",
      target: reader.id,
      requestId: "old",
      targetEligible: true,
      expiresAt: 200,
    }).ok,
    false,
  );
  assert.equal(
    run(state, reader, { type: "grant", target: "other", targetEligible: true, expiresAt: 200 }).ok,
    false,
  );
  assert.equal(
    run(state, moderator, {
      type: "grant",
      target: reader.id,
      targetEligible: true,
      expiresAt: 100,
    }).ok,
    false,
  );
  assert.deepEqual(state, before);
  const granted = ok(
    run(state, moderator, {
      type: "grant",
      target: reader.id,
      targetEligible: true,
      expiresAt: 200,
    }),
  );
  assert.deepEqual(granted.requests, []);
  assert.equal(canWrite(granted, reader, 1n, 100, true), true);
});
