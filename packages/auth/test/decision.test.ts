import { test } from "node:test";
import { strict as assert } from "node:assert";
import { decide, capabilities, type Facts, type Level, type Outcome } from "../src/index.js";

const base = (): Facts => ({
  action: "edit",
  scope: "board",
  validation: "ok",
  time: 100,
  sessionDeadline: 101,
  sessionLive: true,
  scopeMatches: true,
  factsKnown: true,
  member: true,
  visible: true,
  roles: ["1"],
  mappings: [{ role: "1", level: "writer" }],
  restrictions: [],
  lockdown: false,
  receipt: "absent",
  coverage: true,
  activeLineage: true,
  generationMatches: true,
  target: "ok",
  targetAllowed: true,
  actionAllowed: true,
  receiptVisible: true,
  restrictionKind: null,
  modeAllowsEdit: true,
  objectEditsAllowed: true,
  state: "ok",
  auditAvailable: true,
});

const role = (level: Level): Partial<Facts> => ({
  roles: [level],
  mappings: [{ role: level, level }],
});

const noRoles: Partial<Facts> = { roles: [], mappings: [] };
const viewer = role("viewer");
const writer = role("writer");
const moderator = role("moderator");
const administrator = role("administrator");

test("role union never implies writer or moderator from administrator", () => {
  assert.deepEqual(
    [
      ...capabilities(
        ["1", "2", "3"],
        [
          { role: "1", level: "administrator" },
          { role: "2", level: "moderator" },
          { role: "3", level: "writer" },
        ],
      ),
    ].sort(),
    ["configure", "edit", "moderate", "read"],
  );
  assert.deepEqual([...capabilities(["1"], [{ role: "1", level: "administrator" }])].sort(), [
    "configure",
    "read",
  ]);
  assert.deepEqual([...capabilities(["1"], [{ role: "1", level: "moderator" }])].sort(), [
    "moderate",
    "read",
  ]);
  assert.deepEqual([...capabilities(["1"], [{ role: "1", level: "viewer" }])].sort(), ["read"]);
  assert.equal(capabilities(["other"], [{ role: "1", level: "writer" }]).size, 0);
  assert.equal(capabilities(["1"], [{ role: "1", level: "toString" as unknown as Level }]).size, 0);
});

test("ordered prerequisite failures, session liveness before time/deadline, and read boundaries", () => {
  const cases: [Partial<Facts>, Outcome][] = [
    [{ validation: "PAYLOAD_TOO_LARGE", sessionLive: false }, "PAYLOAD_TOO_LARGE"],
    [{ validation: "UNSUPPORTED_VERSION", sessionLive: false }, "UNSUPPORTED_VERSION"],
    [{ validation: "INVALID_MESSAGE", sessionLive: false }, "INVALID_MESSAGE"],
    [{ sessionLive: false }, "UNAUTHENTICATED"],
    [{ sessionLive: false, sessionDeadline: null, time: 100 }, "UNAUTHENTICATED"],
    [{ sessionLive: false, sessionDeadline: null, time: null }, "UNAUTHENTICATED"],
    [{ sessionLive: false, sessionDeadline: Number.NaN, time: Number.NaN }, "UNAUTHENTICATED"],
    [{ sessionLive: true, time: null, sessionDeadline: 101 }, "DEPENDENCY_UNAVAILABLE"],
    [{ sessionLive: true, time: 100, sessionDeadline: null }, "DEPENDENCY_UNAVAILABLE"],
    [{ sessionLive: true, time: Number.NaN, sessionDeadline: 101 }, "DEPENDENCY_UNAVAILABLE"],
    [
      { sessionLive: true, time: 100, sessionDeadline: Number.POSITIVE_INFINITY },
      "DEPENDENCY_UNAVAILABLE",
    ],
    [{ sessionDeadline: 100 }, "UNAUTHENTICATED"],
    [{ sessionDeadline: 99 }, "UNAUTHENTICATED"],
    [{ scopeMatches: false }, "NOT_FOUND"],
    [{ factsKnown: false }, "DEPENDENCY_UNAVAILABLE"],
    [{ member: false }, "NOT_FOUND"],
    [{ visible: false }, "NOT_FOUND"],
    [{ restrictions: ["read"] }, "FORBIDDEN"],
    [{ roles: [] }, "FORBIDDEN"],
    [{ action: "read", ...viewer }, "ALLOW"],
    [{ action: "read", ...viewer, actionAllowed: false }, "FORBIDDEN"],
    [{ action: "policy.inspect", ...writer }, "FORBIDDEN"],
    [{ action: "policy.inspect", ...administrator }, "FORBIDDEN"],
    [{ action: "policy.inspect", ...moderator }, "ALLOW"],
    [{ action: "policy.inspect", ...moderator, restrictions: ["moderate"] }, "FORBIDDEN"],
    [{ action: "policy.inspect", ...moderator, actionAllowed: false }, "FORBIDDEN"],
  ];
  for (const [change, expected] of cases) assert.equal(decide({ ...base(), ...change }), expected);
});

test("receipts precede new write checks but follow read and guild visibility authorization", () => {
  assert.equal(
    decide({ ...base(), receipt: "match", lockdown: true, generationMatches: false }),
    "RECEIPT",
  );
  assert.equal(decide({ ...base(), receipt: "conflict", lockdown: true }), "IDEMPOTENCY_CONFLICT");
  assert.equal(decide({ ...base(), receipt: "match", restrictions: ["read"] }), "FORBIDDEN");
  assert.equal(
    decide({ ...base(), coverage: false, activeLineage: false }),
    "DEPENDENCY_UNAVAILABLE",
  );
  assert.equal(
    decide({ ...base(), receipt: "unknown" as unknown as Facts["receipt"] }),
    "DEPENDENCY_UNAVAILABLE",
  );
  assert.equal(decide({ ...base(), activeLineage: false }), "LINEAGE_CHANGED");
  assert.equal(
    decide({
      ...base(),
      ...administrator,
      scope: "guild",
      action: "policy.mapping.set",
      receipt: "match",
      receiptVisible: false,
    }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({
      ...base(),
      ...administrator,
      scope: "guild",
      action: "policy.mapping.set",
      receipt: "conflict",
      receiptVisible: false,
    }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({
      ...base(),
      ...administrator,
      scope: "guild",
      action: "policy.mapping.set",
      receipt: "match",
      actionAllowed: false,
    }),
    "RECEIPT",
  );
});

test("edit and control checks run in their prescribed order including unavailable target and state", () => {
  assert.equal(decide({ ...base(), generationMatches: false, target: "missing" }), "POLICY_STALE");
  assert.equal(
    decide({ ...base(), generationMatches: false, target: "unavailable" }),
    "POLICY_STALE",
  );
  assert.equal(
    decide({
      ...base(),
      ...moderator,
      action: "mode.set",
      generationMatches: false,
      target: "missing",
    }),
    "NOT_FOUND",
  );
  assert.equal(
    decide({
      ...base(),
      ...moderator,
      action: "mode.set",
      generationMatches: false,
      target: "unavailable",
    }),
    "DEPENDENCY_UNAVAILABLE",
  );
  assert.equal(
    decide({
      ...base(),
      ...moderator,
      action: "mode.set",
      generationMatches: false,
      targetAllowed: false,
    }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({
      ...base(),
      ...moderator,
      action: "mode.set",
      generationMatches: false,
      state: "conflict",
    }),
    "POLICY_STALE",
  );
  assert.equal(decide({ ...base(), lockdown: true }), "FORBIDDEN");
  assert.equal(decide({ ...base(), restrictions: ["edit"] }), "FORBIDDEN");
  assert.equal(decide({ ...base(), target: "unavailable" }), "DEPENDENCY_UNAVAILABLE");
  assert.equal(decide({ ...base(), target: "missing" }), "NOT_FOUND");
  assert.equal(decide({ ...base(), targetAllowed: false }), "FORBIDDEN");
  assert.equal(decide({ ...base(), modeAllowsEdit: false }), "FORBIDDEN");
  assert.equal(decide({ ...base(), objectEditsAllowed: false }), "FORBIDDEN");
  assert.equal(decide({ ...base(), actionAllowed: false }), "FORBIDDEN");
  assert.equal(decide({ ...base(), state: "unavailable" }), "DEPENDENCY_UNAVAILABLE");
  assert.equal(decide({ ...base(), state: "conflict" }), "CONFLICT");
  assert.equal(decide({ ...base(), auditAvailable: false }), "DEPENDENCY_UNAVAILABLE");
  assert.equal(decide(base()), "ALLOW");
});

test("board requests, grants, and moderation controls enforce capabilities, lockdown, and restrictions", () => {
  // request.submit: needs read, no edit restriction, no lockdown, actionAllowed
  assert.equal(decide({ ...base(), ...viewer, action: "request.submit" }), "ALLOW");
  assert.equal(decide({ ...base(), ...noRoles, action: "request.submit" }), "FORBIDDEN");
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.submit", restrictions: ["edit"] }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...writer, action: "request.submit", restrictions: ["edit"] }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.submit", restrictions: ["request.submit"] }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.submit", lockdown: true }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.submit", actionAllowed: false }),
    "FORBIDDEN",
  );

  // request.withdraw: needs read, allowed during lockdown, targetAllowed & state checked
  assert.equal(decide({ ...base(), ...viewer, action: "request.withdraw" }), "ALLOW");
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.withdraw", lockdown: true }),
    "ALLOW",
  );
  assert.equal(decide({ ...base(), ...noRoles, action: "request.withdraw" }), "FORBIDDEN");
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.withdraw", targetAllowed: false }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...viewer, action: "request.withdraw", state: "conflict" }),
    "CONFLICT",
  );

  // request.approve: needs moderate, blocked by lockdown
  assert.equal(decide({ ...base(), ...moderator, action: "request.approve" }), "ALLOW");
  for (const denied of [noRoles, viewer, writer, administrator]) {
    assert.equal(decide({ ...base(), ...denied, action: "request.approve" }), "FORBIDDEN");
  }
  assert.equal(
    decide({ ...base(), ...moderator, action: "request.approve", lockdown: true }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "request.approve", restrictions: ["moderate"] }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "request.approve", targetAllowed: false }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "request.approve", state: "conflict" }),
    "CONFLICT",
  );

  // request.deny: needs moderate, allowed during lockdown
  assert.equal(decide({ ...base(), ...moderator, action: "request.deny" }), "ALLOW");
  assert.equal(
    decide({ ...base(), ...moderator, action: "request.deny", lockdown: true }),
    "ALLOW",
  );
  for (const denied of [noRoles, viewer, writer, administrator]) {
    assert.equal(decide({ ...base(), ...denied, action: "request.deny" }), "FORBIDDEN");
  }
  assert.equal(
    decide({ ...base(), ...moderator, action: "request.deny", targetAllowed: false }),
    "FORBIDDEN",
  );

  // grant.issue: needs moderate, blocked by lockdown
  assert.equal(decide({ ...base(), ...moderator, action: "grant.issue" }), "ALLOW");
  for (const denied of [noRoles, viewer, writer, administrator]) {
    assert.equal(decide({ ...base(), ...denied, action: "grant.issue" }), "FORBIDDEN");
  }
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.issue", targetAllowed: false }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.issue", lockdown: true }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.issue", state: "conflict" }),
    "CONFLICT",
  );

  // grant.revoke: needs moderate, allowed during lockdown, denies self-revoke via targetAllowed
  assert.equal(decide({ ...base(), ...moderator, action: "grant.revoke" }), "ALLOW");
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.revoke", lockdown: true }),
    "ALLOW",
  );
  for (const denied of [noRoles, viewer, writer, administrator]) {
    assert.equal(decide({ ...base(), ...denied, action: "grant.revoke" }), "FORBIDDEN");
  }
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.revoke", restrictions: ["moderate"] }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.revoke", targetAllowed: false }),
    "FORBIDDEN",
  );

  // mode.set, presenter.set, presenter.stop, board.lock, board.unlock: need moderate, never configure alone
  for (const action of [
    "mode.set",
    "presenter.set",
    "presenter.stop",
    "board.lock",
    "board.unlock",
  ]) {
    assert.equal(decide({ ...base(), ...moderator, action }), "ALLOW", action);
    assert.equal(
      decide({ ...base(), ...moderator, action, restrictions: ["moderate"] }),
      "FORBIDDEN",
      action,
    );
    for (const denied of [noRoles, viewer, writer, administrator]) {
      assert.equal(decide({ ...base(), ...denied, action }), "FORBIDDEN", action);
    }
  }
});

test("restriction apply and lift validate restrictionKind and required capabilities", () => {
  for (const kind of ["read", "edit"] as const) {
    assert.equal(
      decide({ ...base(), ...moderator, action: "restriction.apply", restrictionKind: kind }),
      "ALLOW",
    );
    for (const denied of [noRoles, viewer, writer, administrator]) {
      assert.equal(
        decide({ ...base(), ...denied, action: "restriction.apply", restrictionKind: kind }),
        "FORBIDDEN",
      );
    }
    assert.equal(
      decide({
        ...base(),
        ...moderator,
        action: "restriction.apply",
        restrictionKind: kind,
        restrictions: ["moderate"],
      }),
      "FORBIDDEN",
    );
    assert.equal(
      decide({ ...base(), ...moderator, action: "restriction.lift", restrictionKind: kind }),
      "ALLOW",
    );
    assert.equal(
      decide({ ...base(), ...administrator, action: "restriction.lift", restrictionKind: kind }),
      "ALLOW",
    );
    for (const denied of [noRoles, viewer, writer]) {
      assert.equal(
        decide({ ...base(), ...denied, action: "restriction.lift", restrictionKind: kind }),
        "FORBIDDEN",
      );
    }
  }

  for (const action of ["restriction.apply", "restriction.lift"]) {
    assert.equal(
      decide({ ...base(), ...administrator, action, restrictionKind: "moderate" }),
      "ALLOW",
    );
    for (const denied of [noRoles, viewer, writer, moderator]) {
      assert.equal(
        decide({ ...base(), ...denied, action, restrictionKind: "moderate" }),
        "FORBIDDEN",
      );
    }
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        action,
        restrictionKind: "moderate",
        targetAllowed: false,
      }),
      "FORBIDDEN",
    );
    assert.equal(
      decide({
        ...base(),
        roles: ["m", "a"],
        mappings: [
          { role: "m", level: "moderator" },
          { role: "a", level: "administrator" },
        ],
        action,
        restrictionKind: null,
      }),
      "FORBIDDEN",
    );
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        action,
        restrictionKind: "configure" as unknown as Facts["restrictionKind"],
      }),
      "FORBIDDEN",
    );
  }
});

test("lockdown engage and lift enforce board-vs-guild capabilities", () => {
  // Board lockdown.engage: moderate or configure
  assert.equal(decide({ ...base(), ...moderator, action: "lockdown.engage" }), "ALLOW");
  assert.equal(decide({ ...base(), ...administrator, action: "lockdown.engage" }), "ALLOW");
  assert.equal(
    decide({ ...base(), ...moderator, action: "lockdown.engage", restrictions: ["moderate"] }),
    "FORBIDDEN",
  );
  for (const denied of [noRoles, viewer, writer]) {
    assert.equal(decide({ ...base(), ...denied, action: "lockdown.engage" }), "FORBIDDEN");
  }

  // Guild lockdown.engage: configure only (moderators denied)
  assert.equal(
    decide({
      ...base(),
      ...administrator,
      scope: "guild",
      visible: false,
      action: "lockdown.engage",
    }),
    "ALLOW",
  );
  for (const denied of [noRoles, viewer, writer, moderator]) {
    assert.equal(
      decide({ ...base(), ...denied, scope: "guild", visible: false, action: "lockdown.engage" }),
      "FORBIDDEN",
    );
  }

  // Board and guild lockdown.lift: configure only (moderators denied in both scopes)
  for (const scope of ["board", "guild"] as const) {
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        scope,
        visible: scope === "board",
        action: "lockdown.lift",
      }),
      "ALLOW",
    );
    for (const denied of [noRoles, viewer, writer, moderator]) {
      assert.equal(
        decide({
          ...base(),
          ...denied,
          scope,
          visible: scope === "board",
          action: "lockdown.lift",
        }),
        "FORBIDDEN",
      );
    }
  }
});

test("configure-gated guild and board actions and audit reads enforce capability and scope rules", () => {
  for (const action of [
    "policy.mapping.set",
    "policy.mapping.remove",
    "recovery.cancel",
    "board.create",
  ]) {
    assert.equal(
      decide({ ...base(), ...administrator, scope: "guild", visible: false, action }),
      "ALLOW",
      action,
    );
    for (const denied of [noRoles, viewer, writer, moderator]) {
      assert.equal(
        decide({ ...base(), ...denied, scope: "guild", visible: false, action }),
        "FORBIDDEN",
        action,
      );
    }
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        scope: "guild",
        visible: false,
        action,
        receiptVisible: false,
      }),
      "FORBIDDEN",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        scope: "guild",
        visible: false,
        action,
        target: "unavailable",
      }),
      "DEPENDENCY_UNAVAILABLE",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        scope: "guild",
        visible: false,
        action,
        state: "unavailable",
      }),
      "DEPENDENCY_UNAVAILABLE",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...administrator,
        scope: "guild",
        visible: false,
        action,
        state: "conflict",
      }),
      "CONFLICT",
      action,
    );
  }

  // recovery.inspect: guild read requiring configure, no board visibility required
  assert.equal(
    decide({
      ...base(),
      ...administrator,
      scope: "guild",
      visible: false,
      action: "recovery.inspect",
    }),
    "ALLOW",
  );
  for (const denied of [noRoles, viewer, writer, moderator]) {
    assert.equal(
      decide({ ...base(), ...denied, scope: "guild", visible: false, action: "recovery.inspect" }),
      "FORBIDDEN",
    );
  }
  assert.equal(
    decide({
      ...base(),
      ...administrator,
      scope: "guild",
      visible: false,
      action: "recovery.inspect",
      actionAllowed: false,
    }),
    "FORBIDDEN",
  );

  // board.default.set: board scope requiring configure and board visibility/read
  assert.equal(decide({ ...base(), ...administrator, action: "board.default.set" }), "ALLOW");
  assert.equal(
    decide({ ...base(), ...administrator, visible: false, action: "board.default.set" }),
    "NOT_FOUND",
  );
  assert.equal(
    decide({ ...base(), ...administrator, restrictions: ["read"], action: "board.default.set" }),
    "FORBIDDEN",
  );
  for (const denied of [noRoles, viewer, writer, moderator]) {
    assert.equal(decide({ ...base(), ...denied, action: "board.default.set" }), "FORBIDDEN");
  }

  // audit.read: both scopes, requiring configure and actionAllowed (T9 rules)
  assert.equal(
    decide({ ...base(), ...administrator, scope: "board", action: "audit.read" }),
    "ALLOW",
  );
  assert.equal(
    decide({ ...base(), ...administrator, scope: "board", visible: false, action: "audit.read" }),
    "NOT_FOUND",
  );
  assert.equal(
    decide({ ...base(), ...administrator, scope: "guild", visible: false, action: "audit.read" }),
    "ALLOW",
  );
  for (const scope of ["board", "guild"] as const) {
    assert.equal(
      decide({ ...base(), ...administrator, scope, action: "audit.read", actionAllowed: false }),
      "FORBIDDEN",
    );
    for (const denied of [noRoles, viewer, writer, moderator]) {
      assert.equal(decide({ ...base(), ...denied, scope, action: "audit.read" }), "FORBIDDEN");
    }
  }
});

test("setup and recovery eligible actions check eligibility, frozen setup stage, and generation order", () => {
  // All four eligible actions succeed without mapped roles when Discord eligibility holds
  for (const action of ["setup", "recovery.propose", "recovery.confirm", "recovery.withdraw"]) {
    assert.equal(
      decide({ ...base(), ...noRoles, scope: "guild", visible: false, action }),
      "ALLOW",
      action,
    );
    // Step 9 eligibility denies before step 10 target lookup and before frozen stage / generation
    assert.equal(
      decide({
        ...base(),
        ...noRoles,
        scope: "guild",
        visible: false,
        action,
        actionAllowed: false,
        target: "missing",
        state: "conflict",
        generationMatches: false,
      }),
      "FORBIDDEN",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...noRoles,
        scope: "guild",
        visible: false,
        action,
        receiptVisible: false,
      }),
      "FORBIDDEN",
      action,
    );
    assert.equal(
      decide({ ...base(), ...noRoles, scope: "guild", visible: false, action, target: "missing" }),
      "NOT_FOUND",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...noRoles,
        scope: "guild",
        visible: false,
        action,
        target: "unavailable",
      }),
      "DEPENDENCY_UNAVAILABLE",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...noRoles,
        scope: "guild",
        visible: false,
        action,
        targetAllowed: false,
      }),
      "FORBIDDEN",
      action,
    );
  }

  // ADR 0110 D3 item 5 & Abuse Case 31: competing initial setup returns CONFLICT ahead of step 12
  assert.equal(
    decide({
      ...base(),
      ...noRoles,
      scope: "guild",
      visible: false,
      action: "setup",
      generationMatches: false,
      state: "conflict",
    }),
    "CONFLICT",
  );
  // Unavailable frozen setup stage returns DEPENDENCY_UNAVAILABLE ahead of step 12
  assert.equal(
    decide({
      ...base(),
      ...noRoles,
      scope: "guild",
      visible: false,
      action: "setup",
      generationMatches: false,
      state: "unavailable",
    }),
    "DEPENDENCY_UNAVAILABLE",
  );
  // ADR 0110 Abuse Case 70: unconfigured initial setup with stale M returns POLICY_STALE at step 12
  assert.equal(
    decide({
      ...base(),
      ...noRoles,
      scope: "guild",
      visible: false,
      action: "setup",
      generationMatches: false,
      state: "ok",
    }),
    "POLICY_STALE",
  );
  // ADR 0110 Abuse Case 30: setup replay returns RECEIPT ahead of frozen stage check
  assert.equal(
    decide({
      ...base(),
      ...noRoles,
      scope: "guild",
      visible: false,
      action: "setup",
      receipt: "match",
      generationMatches: false,
      state: "conflict",
    }),
    "RECEIPT",
  );

  // Recovery mutations still check step 12 generation before step 13 state
  for (const action of ["recovery.propose", "recovery.confirm", "recovery.withdraw"]) {
    assert.equal(
      decide({
        ...base(),
        ...noRoles,
        scope: "guild",
        visible: false,
        action,
        generationMatches: false,
        state: "conflict",
      }),
      "POLICY_STALE",
      action,
    );
    assert.equal(
      decide({ ...base(), ...noRoles, scope: "guild", visible: false, action, state: "conflict" }),
      "CONFLICT",
      action,
    );
    assert.equal(
      decide({
        ...base(),
        ...noRoles,
        scope: "guild",
        visible: false,
        action,
        state: "unavailable",
      }),
      "DEPENDENCY_UNAVAILABLE",
      action,
    );
  }
});

test("board-vs-guild scope mismatches, unknown actions, and input immutability", () => {
  const allCaps: Partial<Facts> = {
    roles: ["v", "w", "m", "a"],
    mappings: [
      { role: "v", level: "viewer" },
      { role: "w", level: "writer" },
      { role: "m", level: "moderator" },
      { role: "a", level: "administrator" },
    ],
    restrictionKind: "edit",
  };
  const boardOnlyActions = [
    "read",
    "edit",
    "request.submit",
    "request.withdraw",
    "request.approve",
    "request.deny",
    "grant.issue",
    "grant.revoke",
    "restriction.apply",
    "restriction.lift",
    "mode.set",
    "presenter.set",
    "presenter.stop",
    "board.lock",
    "board.unlock",
    "policy.inspect",
    "board.default.set",
  ];
  const guildOnlyActions = [
    "policy.mapping.set",
    "policy.mapping.remove",
    "recovery.inspect",
    "recovery.cancel",
    "recovery.withdraw",
    "board.create",
    "setup",
    "recovery.propose",
    "recovery.confirm",
  ];

  for (const action of boardOnlyActions) {
    assert.equal(decide({ ...base(), ...allCaps, scope: "board", action }), "ALLOW", action);
    assert.equal(decide({ ...base(), ...allCaps, scope: "guild", action }), "FORBIDDEN", action);
  }
  for (const action of guildOnlyActions) {
    assert.equal(decide({ ...base(), ...allCaps, scope: "guild", action }), "ALLOW", action);
    assert.equal(decide({ ...base(), ...allCaps, scope: "board", action }), "FORBIDDEN", action);
  }

  for (const action of ["unknown", "toString", "__proto__", "constructor"]) {
    assert.equal(decide({ ...base(), ...allCaps, scope: "board", action }), "FORBIDDEN", action);
    assert.equal(decide({ ...base(), ...allCaps, scope: "guild", action }), "FORBIDDEN", action);
  }
  assert.equal(
    decide({
      ...base(),
      ...allCaps,
      scope: "other" as unknown as Facts["scope"],
      action: "audit.read",
    }),
    "FORBIDDEN",
  );

  const input = { ...base(), lockdown: true };
  const before = structuredClone(input);
  decide(input);
  assert.deepEqual(input, before);
});
