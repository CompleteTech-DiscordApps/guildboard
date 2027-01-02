import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mappingTransition,
  inspectRecovery,
  type MappingState,
  type MappingContext,
  type MappingCommand,
} from "../src/setup.js";

const base = (): MappingState => ({
  guild: "100",
  installation: "i",
  configured: false,
  mappings: [],
  proposal: null,
  generation: 0n,
});
const ctx = (): MappingContext => ({
  guild: "100",
  installation: "i",
  actor: "alice",
  now: 1000,
  memberGeneration: 0n,
  expectedGeneration: 0n,
  evidence: true,
  member: true,
  lifecycle: true,
  session: true,
  interaction: true,
  discord: { owner: "alice", permissions: [] },
  roles: ["1"],
  restrictions: [],
  roleEvidence: { "1": true, "2": true, "3": true },
  audit: true,
});
const setup: MappingCommand = { kind: "setup", mappings: [{ role: "1", level: "administrator" }] };
const proposal: MappingCommand = { kind: "propose", id: "p", roles: ["2"] };
function denied(s: MappingState, c: MappingContext, cmd: MappingCommand, outcome: string) {
  const before = structuredClone(s);
  assert.equal(mappingTransition(s, c, cmd).outcome, outcome);
  assert.deepEqual(s, before);
  assert.deepEqual(mappingTransition(s, c, cmd).state, before);
}
test("setup requires scoped fresh trusted admission and is atomic", () => {
  const s = base();
  for (const c of [
    { ...ctx(), discord: { owner: "other", permissions: ["32"] } },
    { ...ctx(), interaction: false },
  ])
    denied(s, c, setup, "FORBIDDEN");
  denied(s, { ...ctx(), evidence: false }, setup, "DEPENDENCY_UNAVAILABLE");
  denied(s, { ...ctx(), lifecycle: false }, setup, "DEPENDENCY_UNAVAILABLE");
  denied(s, { ...ctx(), session: false }, setup, "UNAUTHENTICATED");
  denied(s, { ...ctx(), guild: "999" }, setup, "NOT_FOUND");
  denied(s, { ...ctx(), installation: "other" }, setup, "NOT_FOUND");
  denied(s, { ...ctx(), roleEvidence: {} }, setup, "DEPENDENCY_UNAVAILABLE");
  denied(s, { ...ctx(), roleEvidence: { "1": false } }, setup, "NOT_FOUND");
  denied(s, { ...ctx(), audit: false }, setup, "DEPENDENCY_UNAVAILABLE");
  denied(
    s,
    ctx(),
    { kind: "setup", mappings: [{ role: "100", level: "administrator" }] },
    "INVALID_MESSAGE",
  );
  const first = mappingTransition(s, ctx(), setup);
  assert.equal(first.outcome, "ALLOW");
  assert.equal(first.state.generation, 1n);
  denied(first.state, ctx(), setup, "CONFLICT");
  denied(s, { ...ctx(), memberGeneration: 2n }, setup, "POLICY_STALE");
});
test("mapping changes enforce self effect before stale and last admin guards", () => {
  const s = mappingTransition(base(), ctx(), setup).state;
  const c = { ...ctx(), expectedGeneration: 1n };
  const set: MappingCommand = { kind: "change", changes: [{ role: "2", level: "writer" }] };
  assert.equal(mappingTransition(s, c, set).outcome, "ALLOW");
  denied(s, { ...c, roles: ["3"] }, set, "FORBIDDEN");
  denied(
    s,
    { ...c, expectedGeneration: 0n },
    { kind: "change", changes: [{ role: "1", level: null }] },
    "FORBIDDEN",
  );
  denied(s, { ...c, roles: ["1", "2"] }, set, "FORBIDDEN");
  denied(s, { ...c, expectedGeneration: 0n }, set, "POLICY_STALE");
  const otherAdmin = {
    ...s,
    mappings: [...s.mappings, { role: "3", level: "administrator" as const }],
  };
  denied(
    otherAdmin,
    { ...c, roles: ["3"] },
    {
      kind: "change",
      changes: [
        { role: "1", level: null },
        { role: "3", level: null },
      ],
    },
    "FORBIDDEN",
  );
  const restricted = { ...c, restrictions: ["configure"] };
  denied(s, restricted, set, "FORBIDDEN");
  const actorElsewhere = {
    ...s,
    mappings: [
      { role: "1", level: "administrator" as const },
      { role: "2", level: "administrator" as const },
    ],
  };
  denied(
    actorElsewhere,
    { ...c, roles: ["2"] },
    {
      kind: "change",
      changes: [
        { role: "1", level: null },
        { role: "3", level: "writer" },
        { role: "2", level: null },
      ],
    },
    "FORBIDDEN",
  );
  denied(s, c, { kind: "change", changes: [{ role: "2", level: null }] }, "CONFLICT");
});
test("recovery has a delay, scoped proposer, audit and cancellation", () => {
  const s = mappingTransition(base(), ctx(), setup).state;
  const c = { ...ctx(), expectedGeneration: 1n };
  const p = mappingTransition(s, c, proposal);
  assert.equal(p.outcome, "ALLOW");
  denied(p.state, c, proposal, "CONFLICT");
  const confirm: MappingCommand = { kind: "confirm", id: "p" };
  denied(p.state, c, confirm, "CONFLICT");
  const due = { ...c, now: 1000 + 86400000 };
  denied(p.state, { ...due, actor: "bob" }, confirm, "FORBIDDEN");
  denied(
    p.state,
    { ...due, discord: { owner: "other", permissions: ["32"] } },
    confirm,
    "FORBIDDEN",
  );
  denied(p.state, { ...due, roleEvidence: { "2": false } }, confirm, "NOT_FOUND");
  denied(p.state, { ...due, now: 1000 + 7 * 86400000 }, confirm, "CONFLICT");
  assert.equal(inspectRecovery(p.state, c).proposal?.id, "p");
  assert.equal(inspectRecovery(p.state, { ...c, roles: [] }).outcome, "FORBIDDEN");
  const done = mappingTransition(p.state, due, confirm);
  assert.equal(done.outcome, "ALLOW");
  assert.deepEqual(done.state.mappings, [{ role: "2", level: "administrator" }]);
  assert.equal(done.state.proposal, null);
  const cancel = mappingTransition(p.state, c, { kind: "cancel", id: "p" });
  assert.equal(cancel.outcome, "ALLOW");
  denied(cancel.state, due, confirm, "CONFLICT");
  assert.equal(
    mappingTransition(p.state, { ...c, roles: [] }, { kind: "withdraw", id: "p" }).outcome,
    "ALLOW",
  );
  denied(p.state, { ...c, actor: "bob", roles: [] }, { kind: "withdraw", id: "p" }, "FORBIDDEN");
});

test("Discord eligibility uses only trusted owner and full-width Administrator bitsets", () => {
  const s = base();
  assert.equal(
    mappingTransition(
      s,
      { ...ctx(), discord: { owner: "other", permissions: ["9007199254741000"] } },
      setup,
    ).outcome,
    "ALLOW",
  );
  denied(
    s,
    { ...ctx(), discord: { owner: "other", permissions: ["32", "268435456"] } },
    setup,
    "FORBIDDEN",
  );
  denied(s, { ...ctx(), discord: null }, setup, "DEPENDENCY_UNAVAILABLE");
  denied(
    s,
    { ...ctx(), discord: { owner: "other", permissions: ["bad"] } },
    setup,
    "DEPENDENCY_UNAVAILABLE",
  );
});

test("competing transitions, replacement conflicts, and audit failures leave prior state intact", () => {
  const initial = mappingTransition(base(), ctx(), setup).state;
  const c = { ...ctx(), expectedGeneration: 1n };
  const command: MappingCommand = { kind: "change", changes: [{ role: "2", level: "writer" }] };
  const changed = mappingTransition(initial, c, command);
  assert.equal(changed.outcome, "ALLOW");
  denied(
    changed.state,
    c,
    { kind: "change", changes: [{ role: "3", level: "viewer" }] },
    "POLICY_STALE",
  );
  denied(initial, { ...c, audit: false }, command, "DEPENDENCY_UNAVAILABLE");
  const c2 = { ...c, expectedGeneration: 2n };
  const pending = mappingTransition(changed.state, c2, proposal).state;
  denied(pending, { ...c2, now: c2.now + 86400000 }, { kind: "confirm", id: "p" }, "CONFLICT");
  denied(pending, { ...c2, audit: false }, { kind: "cancel", id: "p" }, "DEPENDENCY_UNAVAILABLE");
  denied(pending, { ...c2, installation: "old" }, { kind: "cancel", id: "p" }, "NOT_FOUND");
  assert.equal(inspectRecovery(pending, { ...c2, now: 1000 + 7 * 86400000 }).proposal, null);
});

test("action-specific restrictions do not suppress unrelated mapping operations", () => {
  const s = mappingTransition(base(), ctx(), setup).state;
  const c = { ...ctx(), expectedGeneration: 1n };
  const set: MappingCommand = { kind: "change", changes: [{ role: "2", level: "writer" }] };
  denied(s, { ...c, restrictions: ["policy.mapping.set"] }, set, "FORBIDDEN");
  assert.equal(
    mappingTransition(s, { ...c, restrictions: ["policy.mapping.remove"] }, set).outcome,
    "ALLOW",
  );
  assert.equal(
    inspectRecovery(s, { ...c, restrictions: ["recovery.inspect"] }).outcome,
    "FORBIDDEN",
  );
});
