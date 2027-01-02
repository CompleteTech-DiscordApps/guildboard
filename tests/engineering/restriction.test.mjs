import assert from "node:assert/strict";
import { test } from "node:test";
import { restrictionTransition } from "../support/restriction.mjs";

function initialState() {
  return {
    boardId: "board-a",
    generation: 7,
    policyKnown: true,
    activeLineage: true,
    auditAvailable: true,
    mappings: [
      { role: "reader", level: "viewer" },
      { role: "writer", level: "writer" },
      { role: "moderator", level: "moderator" },
      { role: "administrator", level: "administrator" },
    ],
    members: {
      admin: { member: true, visible: true, roles: ["administrator"] },
      mod: { member: true, visible: true, roles: ["moderator"] },
      writer: { member: true, visible: true, roles: ["writer"] },
      viewer: { member: true, visible: true, roles: ["reader"] },
      otherMod: { member: true, visible: true, roles: ["moderator"] },
      promoted: { member: true, visible: true, roles: ["reader"] },
      missing: { member: true, visible: true, roles: [] },
    },
    restrictions: [],
    grants: [
      { memberId: "viewer", boardId: "board-a", active: true },
      { memberId: "viewer", boardId: "board-b", active: true },
      { memberId: "writer", boardId: "board-a", active: true },
    ],
  };
}

function request(state, changes = {}) {
  return {
    action: "restriction.apply",
    actorId: "mod",
    targetId: "viewer",
    kind: "edit",
    time: 100,
    expectedGeneration: state.generation,
    ...changes,
  };
}

function deniedWithoutChanges(state, input, expected) {
  const before = structuredClone(state);
  const result = restrictionTransition(state, input);
  assert.equal(result.outcome, expected);
  assert.strictEqual(result.state, state, "denial returns the original state object");
  assert.deepEqual(state, before, "denial preserves the entire input state");
}

test("authorized application with optional expiry voids only target board grants once", () => {
  const state = initialState();
  const result = restrictionTransition(
    state,
    request(state, { expiresAt: 500 }),
  );

  assert.equal(result.outcome, "ALLOW");
  assert.equal(result.state.generation, state.generation + 1);
  assert.deepEqual(result.state.restrictions, [
    { memberId: "viewer", kind: "edit", expiresAt: 500 },
  ]);
  assert.deepEqual(result.state.grants, [
    { memberId: "viewer", boardId: "board-b", active: true },
    { memberId: "writer", boardId: "board-a", active: true },
  ]);
  assert.deepEqual(state, initialState(), "application does not mutate its input");
});

test("apply and lift use the mapped target union before restrictions", () => {
  const state = initialState();
  state.members.promoted.roles = ["moderator"];
  state.restrictions.push({ memberId: "promoted", kind: "moderate", expiresAt: null });

  deniedWithoutChanges(
    state,
    request(state, { targetId: "promoted", kind: "edit" }),
    "FORBIDDEN",
  );

  const adminLift = restrictionTransition(state, {
    ...request(state, {
      action: "restriction.lift",
      actorId: "admin",
      targetId: "promoted",
      kind: "moderate",
    }),
  });
  assert.equal(adminLift.outcome, "ALLOW");
  assert.equal(adminLift.state.generation, state.generation + 1);
  assert.deepEqual(adminLift.state.restrictions, []);
});

test("self actions, invalid level, duplicate apply, and missing lift deny without effects", () => {
  const state = initialState();
  deniedWithoutChanges(state, request(state, { actorId: "admin", targetId: "admin" }), "FORBIDDEN");
  deniedWithoutChanges(state, request(state, { kind: "configure" }), "FORBIDDEN");

  state.restrictions.push({ memberId: "viewer", kind: "edit", expiresAt: null });
  deniedWithoutChanges(state, request(state), "CONFLICT");
  deniedWithoutChanges(
    state,
    request(state, { action: "restriction.lift", kind: "read" }),
    "FORBIDDEN",
  );
});

test("moderators can apply read or edit restrictions to lower mapped targets only", () => {
  const state = initialState();
  for (const kind of ["read", "edit"]) {
    const result = restrictionTransition(state, request(state, { kind }));
    assert.equal(result.outcome, "ALLOW", `${kind} restriction`);
  }
  deniedWithoutChanges(state, request(state, { kind: "moderate" }), "FORBIDDEN");
  deniedWithoutChanges(state, request(state, { targetId: "otherMod", kind: "edit" }), "FORBIDDEN");
  deniedWithoutChanges(state, request(state, { targetId: "admin", kind: "read" }), "FORBIDDEN");
  assert.equal(restrictionTransition(state, request(state, { targetId: "writer" })).outcome, "ALLOW");
});

test("moderators cannot lift moderate restrictions or lift after target promotion", () => {
  const state = initialState();
  state.restrictions.push({ memberId: "viewer", kind: "moderate", expiresAt: null });
  deniedWithoutChanges(
    state,
    request(state, { action: "restriction.lift", kind: "moderate" }),
    "FORBIDDEN",
  );

  state.restrictions[0].kind = "edit";
  state.members.viewer.roles = ["moderator"];
  deniedWithoutChanges(
    state,
    request(state, { action: "restriction.lift", kind: "edit" }),
    "FORBIDDEN",
  );
});

test("the caller's own effective restriction removes authority before decision", () => {
  const state = initialState();
  state.restrictions.push({ memberId: "mod", kind: "moderate", expiresAt: null });
  deniedWithoutChanges(state, request(state), "FORBIDDEN");
});

test("administrator can lift an indefinite restriction after target promotion; target cannot self-lift", () => {
  const state = initialState();
  state.restrictions.push({ memberId: "promoted", kind: "read", expiresAt: null });
  state.members.promoted.roles = ["administrator"];

  const self = request(state, {
    action: "restriction.lift",
    actorId: "promoted",
    targetId: "promoted",
    kind: "read",
  });
  deniedWithoutChanges(state, self, "FORBIDDEN");

  const lifted = restrictionTransition(
    state,
    request(state, {
      action: "restriction.lift",
      actorId: "admin",
      targetId: "promoted",
      kind: "read",
    }),
  );
  assert.equal(lifted.outcome, "ALLOW");
  assert.equal(lifted.state.generation, state.generation + 1);
  assert.deepEqual(lifted.state.restrictions, []);
});

test("missing evidence, stale generation, unavailable dependencies and bad expiry fail closed", () => {
  const cases = [
    [{ time: null }, "DEPENDENCY_UNAVAILABLE"],
    [{ factsKnown: false }, "DEPENDENCY_UNAVAILABLE"],
    [{ expectedGeneration: -1 }, "POLICY_STALE"],
    [{ targetAvailable: false }, "DEPENDENCY_UNAVAILABLE"],
    [{ targetId: "unknown" }, "NOT_FOUND"],
    [{ auditAvailable: false }, "DEPENDENCY_UNAVAILABLE"],
    [{ expiresAt: 100 }, "INVALID_MESSAGE"],
    [{ expiresAt: Number.NaN }, "INVALID_MESSAGE"],
    [{ sessionLive: false }, "UNAUTHENTICATED"],
    [{ scopeMatches: false }, "NOT_FOUND"],
  ];
  for (const [changes, outcome] of cases) {
    const state = initialState();
    deniedWithoutChanges(state, request(state, changes), outcome);
  }
});

test("restriction expiry is evaluated at server time and an expired record can be replaced", () => {
  const state = initialState();
  state.restrictions.push({ memberId: "viewer", kind: "edit", expiresAt: 100 });
  const result = restrictionTransition(state, request(state, { expiresAt: 300 }));

  assert.equal(result.outcome, "ALLOW");
  assert.equal(result.state.generation, state.generation + 1);
  assert.deepEqual(result.state.restrictions, [
    { memberId: "viewer", kind: "edit", expiresAt: 300 },
  ]);
});
