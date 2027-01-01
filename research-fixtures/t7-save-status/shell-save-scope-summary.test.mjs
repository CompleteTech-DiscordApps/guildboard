import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeSaveScope } from "./shell-save-scope-summary.mjs";

const context = { boardId: "private-board", lineageId: "lineage-current", fresh: true, readAccess: true };
const knownObjectIds = ["focused-a", "focused-b", "other-known"];
const focusObjectIds = ["focused-a", "focused-b"];

function observation(overrides = {}) {
  return {
    boardId: context.boardId,
    lineageId: context.lineageId,
    actorId: "private-actor",
    actionId: "private-action",
    label: "Edit",
    sequence: 1,
    status: "waiting",
    objectIds: ["focused-a"],
    ...overrides,
  };
}

function project(observations, overrides = {}) {
  return summarizeSaveScope({ context, focusObjectIds, knownObjectIds, observations, ...overrides });
}

test("counts overlapping compound actions once and excludes unrelated board failures", () => {
  const result = project([
    observation({ actionId: "compound", label: "Move", objectIds: ["focused-a", "focused-b"] }),
    observation({ actionId: "other", actorId: "actor-2", label: "Delete", status: "rejected", objectIds: ["other-known"] }),
  ]);
  assert.deepEqual(result.items, [{ label: "Move", status: "waiting", objectCount: 2 }]);
  assert.deepEqual(result.counts, { total: 1, waiting: 1, sentUnknown: 0, rejected: 0 });
  assert.equal(result.coverage, "complete");
});

test("updates action status and object scope from the latest observation", () => {
  const result = project([
    observation({ actionId: "moving", sequence: 1, status: "waiting", objectIds: ["focused-a"] }),
    observation({ actionId: "moving", sequence: 2, status: "rejected", objectIds: ["other-known"] }),
    observation({ actionId: "sent", sequence: 3, status: "sent_unknown", objectIds: ["focused-b"] }),
  ]);
  assert.deepEqual(result.items, [{ label: "Edit", status: "sent_unknown", objectCount: 1 }]);
  assert.deepEqual(result.counts, { total: 1, waiting: 0, sentUnknown: 1, rejected: 0 });
});

test("preserves waiting, unknown and rejected categories for focused actions", () => {
  const result = project([
    observation({ actionId: "waiting", status: "waiting" }),
    observation({ actionId: "unknown", status: "sent_unknown", objectIds: ["focused-b"] }),
    observation({ actionId: "rejected", status: "rejected", objectIds: ["focused-a", "focused-b"] }),
  ]);
  assert.deepEqual(result.counts, { total: 3, waiting: 1, sentUnknown: 1, rejected: 1 });
  assert.match(result.summary, /1 waiting, 1 outcome unknown, 1 rejected/);
});

test("marks relevant unfamiliar object IDs as incomplete and returns detached safe output", () => {
  const result = project([
    observation({ actionId: "compound", status: "sent_unknown", objectIds: ["focused-a", "unknown-private-object"] }),
  ]);
  assert.equal(result.coverage, "incomplete");
  assert.match(result.summary, /Coverage is incomplete/);
  assert.deepEqual(result.items, [{ label: "Edit", status: "sent_unknown", objectCount: 1 }]);
  assert.doesNotMatch(JSON.stringify(result), /private-board|lineage-current|private-actor|private-action|unknown-private-object/);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.items), true);
  assert.equal(Object.isFrozen(result.items[0]), true);
  assert.equal(Object.isFrozen(result.counts), true);
});

test("reports an empty match as incomplete and not as a durable save", () => {
  const result = project([observation({ objectIds: ["other-known"] })]);
  assert.equal(result.available, true);
  assert.equal(result.coverage, "incomplete");
  assert.deepEqual(result.counts, { total: 0, waiting: 0, sentUnknown: 0, rejected: 0 });
  assert.match(result.summary, /save status is unknown/);
  assert.doesNotMatch(result.summary, /saved/i);
});

test("reports no observations as incomplete for a focused object", () => {
  const result = project([]);
  assert.equal(result.available, true);
  assert.equal(result.coverage, "incomplete");
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.counts, { total: 0, waiting: 0, sentUnknown: 0, rejected: 0 });
  assert.match(result.summary, /save status is unknown/);
  assert.doesNotMatch(result.summary, /saved/i);
});

test("an empty focus set reports unknown scope and never reports saved", () => {
  const result = project([observation()], { focusObjectIds: [] });
  assert.equal(result.available, true);
  assert.equal(result.coverage, "incomplete");
  assert.deepEqual(result.items, []);
  assert.match(result.summary, /No object is focused/);
  assert.match(result.summary, /save status is unknown/);
  assert.doesNotMatch(result.summary, /saved/i);
});

test("stale lineage yields unknown status for the focused scope", () => {
  const result = project([observation()], {
    context: { ...context, lineageId: "lineage-new" },
  });
  assert.equal(result.available, true);
  assert.equal(result.coverage, "incomplete");
  assert.deepEqual(result.items, []);
  assert.match(result.summary, /save status is unknown/);
});

test("stale or unreadable context suppresses all status detail", () => {
  for (const deniedContext of [
    { ...context, fresh: false },
    { ...context, readAccess: false },
  ]) {
    const result = project([observation()], { context: deniedContext });
    assert.equal(result.available, false);
    assert.equal(result.coverage, "incomplete");
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.counts, { total: 0, waiting: 0, sentUnknown: 0, rejected: 0 });
    assert.equal(result.summary, "Pending edits are unavailable.");
  }
});

test("unknown IDs in unrelated actions do not contaminate focused coverage", () => {
  const result = project([
    observation({ actionId: "focused", objectIds: ["focused-a"] }),
    observation({ actionId: "elsewhere", actorId: "actor-2", objectIds: ["unknown-unrelated"] }),
  ]);
  assert.equal(result.coverage, "complete");
  assert.equal(result.counts.total, 1);
});

