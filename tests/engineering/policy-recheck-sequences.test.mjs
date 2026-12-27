import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "../../packages/auth/src/index.ts";
import { createTestClock } from "../support/index.mjs";

test("rechecks an edit, its receipt and board reads as trusted facts change", () => {
  const clock = createTestClock({ initialTime: 1_000 });
  const deadline = 2_000;
  const initial = {
    action: "edit",
    scope: "board",
    validation: "ok",
    time: clock.nowMs(),
    sessionDeadline: deadline,
    sessionLive: true,
    scopeMatches: true,
    factsKnown: true,
    member: true,
    visible: true,
    roles: ["writer", "viewer"],
    mappings: [
      { role: "writer", level: "writer" },
      { role: "viewer", level: "viewer" },
    ],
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
  };
  const savedInitial = structuredClone(initial);
  const observations = [];

  function checkpoint(label, facts, expected) {
    const before = structuredClone(facts);
    const matchingRetry = { ...facts, receipt: "match" };
    const missingRetry = { ...facts, receipt: "absent" };
    const read = { ...facts, action: "read", receipt: "absent" };
    const inputs = structuredClone({ matchingRetry, missingRetry, read });
    assert.deepEqual([decide(matchingRetry), decide(missingRetry), decide(read)], expected, label);
    assert.deepEqual({ matchingRetry, missingRetry, read }, inputs, `${label}: inputs unchanged`);
    assert.deepEqual(facts, before, `${label}: facts unchanged`);
    observations.push({ label, inputs, expected });
  }

  checkpoint("initial edit", initial, ["RECEIPT", "ALLOW", "ALLOW"]);

  // A role change is observed: the viewer can still read, but open-mode editing
  // is no longer allowed. The prepared edit carries the previous generation.
  clock.advanceBy(100);
  const viewerStale = {
    ...initial,
    time: clock.nowMs(),
    roles: ["viewer"],
    generationMatches: false,
    modeAllowsEdit: false,
  };
  checkpoint("writer role removed, old generation", viewerStale, [
    "RECEIPT",
    "POLICY_STALE",
    "ALLOW",
  ]);
  const viewerCurrent = { ...viewerStale, generationMatches: true };
  checkpoint("viewer with current generation", viewerCurrent, ["RECEIPT", "FORBIDDEN", "ALLOW"]);

  clock.advanceBy(100);
  const noMappedRole = { ...viewerCurrent, time: clock.nowMs(), roles: [] };
  checkpoint("last mapped role removed", noMappedRole, ["FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]);

  // Visibility is a separate loss of access, evaluated against the retained viewer facts.
  const hidden = { ...viewerCurrent, time: clock.nowMs(), visible: false };
  checkpoint("visibility withdrawn", hidden, ["NOT_FOUND", "NOT_FOUND", "NOT_FOUND"]);

  clock.advanceTo(deadline - 1);
  const beforeDeadline = { ...viewerCurrent, time: clock.nowMs() };
  checkpoint("one millisecond before deadline", beforeDeadline, ["RECEIPT", "FORBIDDEN", "ALLOW"]);
  clock.advanceBy(1);
  const atDeadline = { ...beforeDeadline, time: clock.nowMs() };
  checkpoint("exact session deadline", atDeadline, [
    "UNAUTHENTICATED",
    "UNAUTHENTICATED",
    "UNAUTHENTICATED",
  ]);

  // Earlier inputs remain available and still yield their original decisions.
  assert.deepEqual(initial, savedInitial);
  for (const { label, inputs, expected } of observations) {
    assert.deepEqual(
      [decide(inputs.matchingRetry), decide(inputs.missingRetry), decide(inputs.read)],
      expected,
      `${label}: retained inputs`,
    );
  }
});
