import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizePendingEdits } from "./pending-edit-review.mjs";

const context = { boardId: "private-board-a", lineageId: "private-lineage-a", fresh: true, readAccess: true };

function observation(overrides = {}) {
  return {
    boardId: context.boardId,
    lineageId: context.lineageId,
    actorId: "private-actor-a",
    actionId: "private-action-a",
    label: "Move",
    sequence: 1,
    status: "waiting",
    objectIds: ["private-object-a"],
    ...overrides,
  };
}

test("orders actions by first observation and uses their latest chronological status", () => {
  const result = summarizePendingEdits({
    context,
    observations: [
      observation({ sequence: 4, status: "sent_unknown" }),
      observation({ actionId: "private-action-b", label: "Edit", sequence: 2, status: "sent_unknown" }),
      observation({ actionId: "private-action-c", label: "Delete", sequence: 3, status: "rejected" }),
      observation({ sequence: 1, status: "waiting" }),
    ],
  });

  assert.deepEqual(result.items, [
    { label: "Move", status: "sent_unknown", objectCount: 1 },
    { label: "Edit", status: "sent_unknown", objectCount: 1 },
    { label: "Delete", status: "rejected", objectCount: 1 },
  ]);
  assert.deepEqual(result.counts, { total: 3, waiting: 0, sentUnknown: 2, rejected: 1 });
  assert.match(result.summary, /2 sent with outcome unknown/);
  assert.doesNotMatch(result.summary, /saved/i);
});

test("counts one interrupted compound action once even when it affects several objects", () => {
  const result = summarizePendingEdits({
    context,
    observations: [
      observation({
        sequence: 8,
        status: "sent_unknown",
        label: "Move",
        objectIds: ["private-object-1", "private-object-2", "private-object-3"],
      }),
    ],
  });

  assert.deepEqual(result.counts, { total: 1, waiting: 0, sentUnknown: 1, rejected: 0 });
  assert.deepEqual(result.items, [{ label: "Move", status: "sent_unknown", objectCount: 3 }]);
});

test("keeps actors separate when action labels and action IDs are similar", () => {
  const result = summarizePendingEdits({
    context,
    observations: [
      observation({ actorId: "private-actor-one", actionId: "same-action", label: "Edit", status: "waiting" }),
      observation({ actorId: "private-actor-two", actionId: "same-action", label: "Edit", status: "rejected" }),
    ],
  });

  assert.deepEqual(result.items, [
    { label: "Edit", status: "waiting", objectCount: 1 },
    { label: "Edit", status: "rejected", objectCount: 1 },
  ]);
  const projection = JSON.stringify(result);
  for (const privateValue of ["private-board-a", "private-lineage-a", "private-actor-one", "same-action", "private-object-a"]) {
    assert.equal(projection.includes(privateValue), false);
  }
});

test("turns contradictory statuses at the same sequence into an unknown outcome", () => {
  const result = summarizePendingEdits({
    context,
    observations: [
      observation({ sequence: 5, status: "waiting" }),
      observation({ sequence: 5, status: "rejected" }),
    ],
  });

  assert.deepEqual(result.items, [{ label: "Move", status: "sent_unknown", objectCount: 1 }]);
  assert.deepEqual(result.counts, { total: 1, waiting: 0, sentUnknown: 1, rejected: 0 });
});

test("suppresses all labels and counts when read access is withdrawn", () => {
  const result = summarizePendingEdits({
    context: { ...context, readAccess: false },
    observations: [observation({ label: "Edit" })],
  });

  assert.equal(result.available, false);
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.counts, { total: 0, waiting: 0, sentUnknown: 0, rejected: 0 });
  assert.equal(result.summary, "Pending edits are unavailable.");
  assert.doesNotMatch(JSON.stringify(result), /Edit|private-board-a/);
});

test("returns a generic unavailable projection for missing or stale board context", () => {
  for (const staleContext of [undefined, null, { ...context, fresh: false }]) {
    const result = summarizePendingEdits({
      context: staleContext,
      observations: [observation({ label: "Edit" })],
    });
    assert.equal(result.available, false);
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.counts, { total: 0, waiting: 0, sentUnknown: 0, rejected: 0 });
    assert.equal(result.summary, "Pending edits are unavailable.");
  }
});

test("filters observations from a previous board or lineage after a context switch", () => {
  const result = summarizePendingEdits({
    context: { boardId: "private-board-b", lineageId: "private-lineage-b", fresh: true, readAccess: true },
    observations: [
      observation({ label: "Delete", status: "sent_unknown" }),
      observation({ boardId: "private-board-b", lineageId: "private-lineage-b", actionId: "private-action-b", label: "Edit", status: "waiting" }),
    ],
  });

  assert.deepEqual(result.items, [{ label: "Edit", status: "waiting", objectCount: 1 }]);
  assert.deepEqual(result.counts, { total: 1, waiting: 1, sentUnknown: 0, rejected: 0 });
  assert.doesNotMatch(JSON.stringify(result), /Delete|private-board-b|private-lineage-b/);
});
