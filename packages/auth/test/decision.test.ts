import { test } from "node:test";
import { strict as assert } from "node:assert";
import { decide, capabilities, type Facts } from "../src/index.js";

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
  assert.equal(capabilities(["other"], [{ role: "1", level: "writer" }]).size, 0);
});

test("ordered prerequisite failures and read boundaries", () => {
  const cases: [Partial<Facts>, string][] = [
    [{ validation: "PAYLOAD_TOO_LARGE", sessionLive: false }, "PAYLOAD_TOO_LARGE"],
    [{ time: null }, "DEPENDENCY_UNAVAILABLE"],
    [{ sessionLive: false }, "UNAUTHENTICATED"],
    [{ sessionDeadline: 100 }, "UNAUTHENTICATED"],
    [{ scopeMatches: false }, "NOT_FOUND"],
    [{ factsKnown: false }, "DEPENDENCY_UNAVAILABLE"],
    [{ member: false }, "NOT_FOUND"],
    [{ visible: false }, "NOT_FOUND"],
    [{ restrictions: ["read"] }, "FORBIDDEN"],
    [{ roles: [] }, "FORBIDDEN"],
    [{ action: "read" }, "ALLOW"],
    [{ action: "policy.inspect" }, "FORBIDDEN"],
  ];
  for (const [change, expected] of cases) assert.equal(decide({ ...base(), ...change }), expected);
});

test("receipts precede new write checks but follow read authorization", () => {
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
  assert.equal(decide({ ...base(), activeLineage: false }), "LINEAGE_CHANGED");
});

test("edit and control checks run in their prescribed order", () => {
  assert.equal(decide({ ...base(), generationMatches: false, target: "missing" }), "POLICY_STALE");
  assert.equal(
    decide({
      ...base(),
      action: "mode.set",
      roles: ["2"],
      mappings: [{ role: "2", level: "moderator" }],
      generationMatches: false,
      target: "missing",
    }),
    "NOT_FOUND",
  );
  assert.equal(decide({ ...base(), lockdown: true }), "FORBIDDEN");
  assert.equal(decide({ ...base(), restrictions: ["edit"] }), "FORBIDDEN");
  assert.equal(decide({ ...base(), modeAllowsEdit: false }), "FORBIDDEN");
  assert.equal(decide({ ...base(), objectEditsAllowed: false }), "FORBIDDEN");
  assert.equal(decide({ ...base(), state: "conflict" }), "CONFLICT");
  assert.equal(decide({ ...base(), auditAvailable: false }), "DEPENDENCY_UNAVAILABLE");
  assert.equal(decide(base()), "ALLOW");
});

test("control registry, restrictions, unknown actions and no mutation", () => {
  const moderator: Partial<Facts> = { roles: ["m"], mappings: [{ role: "m", level: "moderator" }] };
  assert.equal(decide({ ...base(), ...moderator, action: "grant.issue" }), "ALLOW");
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.issue", targetAllowed: false }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "grant.issue", lockdown: true }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...moderator, action: "mode.set", restrictions: ["moderate"] }),
    "FORBIDDEN",
  );
  assert.equal(decide({ ...base(), action: "unknown" }), "FORBIDDEN");
  const input = { ...base(), lockdown: true };
  const before = structuredClone(input);
  decide(input);
  assert.deepEqual(input, before);
});

test("restriction capabilities and guild receipt visibility", () => {
  const admin: Partial<Facts> = { roles: ["a"], mappings: [{ role: "a", level: "administrator" }] };
  const mod: Partial<Facts> = { roles: ["m"], mappings: [{ role: "m", level: "moderator" }] };
  assert.equal(
    decide({ ...base(), ...admin, action: "restriction.apply", restrictionKind: "edit" }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...admin, action: "restriction.lift", restrictionKind: "edit" }),
    "ALLOW",
  );
  assert.equal(
    decide({ ...base(), ...mod, action: "restriction.apply", restrictionKind: "moderate" }),
    "FORBIDDEN",
  );
  assert.equal(
    decide({ ...base(), ...admin, action: "restriction.apply", restrictionKind: "moderate" }),
    "ALLOW",
  );
  assert.equal(
    decide({
      ...base(),
      ...admin,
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
      ...admin,
      scope: "guild",
      action: "policy.mapping.set",
      receipt: "match",
      actionAllowed: false,
    }),
    "RECEIPT",
  );
});
