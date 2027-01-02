import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizePendingDependencies } from "./pending-dependencies.mjs";
import { summarizePendingEdits } from "./pending-edit-review.mjs";

const scope = { boardId: "private-board", lineageId: "private-lineage" };
const context = { ...scope, fresh: true, readAccess: true };
const selectedAction = { ...scope, actorId: "private-actor", actionId: "private-root" };

function edit(sequence, objectIds, overrides = {}) {
  return {
    ...selectedAction,
    actionId: `private-action-${sequence}`,
    label: "Edit",
    sequence,
    status: "waiting",
    objectIds,
    ...overrides,
  };
}

const root = edit(10, ["private-a", "private-b"], {
  ...selectedAction,
  label: "Move",
  status: "rejected",
});
const later = edit(20, ["private-a", "private-c"]);

function review(observations, overrides = {}) {
  return summarizePendingDependencies({
    context, selectedAction, observations, complete: true, ...overrides,
  });
}

const unavailable = {
  available: false,
  summary: "Pending dependencies are unavailable.",
  selected: null,
  items: [],
  counts: { total: 0, direct: 0, transitive: 0, waiting: 0, sentUnknown: 0, rejected: 0 },
};

test("two compound branches join once and a further edit follows the join", () => {
  const observations = [
    edit(40, ["private-d", "private-c", "private-c", "private-e"], { label: "Delete" }),
    edit(30, ["private-b", "private-d"], { status: "sent_unknown" }),
    later,
    root,
    edit(50, ["private-e"], { status: "rejected" }),
  ];
  const result = review(observations);
  assert.equal(result.available, true);
  assert.deepEqual(result.selected, {
    label: "Move", displayLabel: "Action 1 (Move)", status: "rejected", objectCount: 2,
  });
  assert.deepEqual(result.items, [
    {
      label: "Edit", displayLabel: "Action 2 (Edit)", status: "waiting", objectCount: 2,
      reason: "direct", sharedObjectCount: 1, via: ["Action 1 (Move)"],
    },
    {
      label: "Edit", displayLabel: "Action 3 (Edit)", status: "sent_unknown", objectCount: 2,
      reason: "direct", sharedObjectCount: 1, via: ["Action 1 (Move)"],
    },
    {
      label: "Delete", displayLabel: "Action 4 (Delete)", status: "waiting", objectCount: 3,
      reason: "transitive", sharedObjectCount: 2, via: ["Action 2 (Edit)", "Action 3 (Edit)"],
    },
    {
      label: "Edit", displayLabel: "Action 5 (Edit)", status: "rejected", objectCount: 1,
      reason: "transitive", sharedObjectCount: 1, via: ["Action 4 (Delete)"],
    },
  ]);
  assert.deepEqual(result.counts, {
    total: 4, direct: 2, transitive: 2, waiting: 2, sentUnknown: 1, rejected: 1,
  });
  assert.match(result.summary, /rejected/);
  assert.match(result.summary, /4 later local edits/);
  assert.match(result.summary, /2 direct, 2 through other edits/);
  assert.match(result.summary, /server receipt/i);
  assert.doesNotMatch(JSON.stringify(result), /private-|saved|retry|discard|authorized/i);
  assert.deepEqual(review(observations.toReversed()), result);
});

test("ignores earlier, disjoint and out-of-scope bridges without walking backwards", () => {
  const result = review([
    edit(0, ["private-a", "past"]),
    root,
    edit(11, ["past", "other"]),
    edit(12, ["other", "private-c"]),
    edit(13, ["private-b", "foreign"], { boardId: "another-board" }),
    edit(14, ["private-a", "foreign"], { lineageId: "retired" }),
    later,
    edit(21, ["other", "past", "foreign"]),
    edit(22, ["private-c", "private-a", "private-b"]),
  ]);
  assert.equal(result.selected.displayLabel, "Action 2 (Move)");
  assert.deepEqual(result.items.map((item) => item.displayLabel), [
    "Action 5 (Edit)", "Action 7 (Edit)",
  ]);
  assert.equal(result.items[1].reason, "direct");
  assert.equal(result.items[1].sharedObjectCount, 3);
  assert.deepEqual(result.items[1].via, ["Action 2 (Move)", "Action 5 (Edit)"]);
  assert.equal(result.counts.total, 2);
});

test("matching labels and action IDs across actors cannot redirect a selection", () => {
  const second = { ...selectedAction, actorId: "private-actor-2" };
  const observations = [
    root,
    edit(11, ["private-b", "private-x"], { ...second, label: "Move", status: "sent_unknown" }),
    edit(12, ["private-a"], { label: "Move" }),
    edit(13, ["private-x"], { label: "Move" }),
  ];
  const fromFirst = review(observations);
  const fromSecond = review(observations, { selectedAction: second });
  assert.equal(fromFirst.counts.total, 3);
  assert.equal(fromSecond.selected.displayLabel, fromFirst.items[0].displayLabel);
  assert.equal(fromSecond.selected.status, "sent_unknown");
  assert.match(fromSecond.summary, /unknown/i);
  assert.equal(fromSecond.items.length, 1);
  assert.equal(fromSecond.items[0].displayLabel, fromFirst.items[2].displayLabel);
  assert.equal(fromSecond.items[0].displayLabel, "Action 4 (Move)");
  assert.doesNotMatch(JSON.stringify(fromSecond), /private-|saved|retry|discard|authorized/i);
});

test("disjoint simultaneous actions keep review order without linking to each other", () => {
  const result = review([
    { ...root, status: "waiting" },
    edit(11, ["private-b", "right"], { actionId: "right" }),
    edit(11, ["private-a", "left"], { actionId: "left", label: "Create" }),
    edit(12, ["left", "right"]),
  ]);
  assert.match(result.summary, /waiting/);
  assert.deepEqual(result.items[2].via, ["Action 2 (Edit)", "Action 3 (Create)"]);
  assert.equal(result.items[2].reason, "transitive");
});

test("matches review order, latest status and union of objects for repeated observations", () => {
  const observations = [
    { ...later, sequence: 90, status: "sent_unknown", objectIds: ["private-d"] },
    { ...root, sequence: 91, status: "sent_unknown" },
    edit(50, ["private-d"]),
    later,
    root,
    { ...later, status: "rejected" },
    root,
  ];
  const result = review(observations);
  const original = summarizePendingEdits({ context, observations });
  const compared = [result.selected, ...result.items].map(({ label, status, objectCount }) => ({
    label, status, objectCount,
  }));
  assert.deepEqual(compared, original.items);
  assert.equal(result.items[0].objectCount, 3);
  assert.equal(result.items[1].reason, "transitive");
  assert.equal(result.counts.sentUnknown, 1);
});

test("no later overlap is a local observation and leaves the outcome unknown", () => {
  const result = review([{ ...root, status: "sent_unknown" }, edit(11, ["elsewhere"])]);
  assert.equal(result.available, true);
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.counts, unavailable.counts);
  assert.match(result.summary, /unknown/i);
  assert.match(result.summary, /no later local edits/i);
  assert.match(result.summary, /server receipt/i);
  assert.doesNotMatch(result.summary, /saved|accepted|safe to/i);
});

test("read loss, stale context and a switch with colliding identities hide all details", () => {
  for (const changed of [
    undefined, null, { ...context, readAccess: false }, { ...context, fresh: false },
    { ...context, readAccess: 1 }, { ...context, fresh: "true" },
    { ...context, boardId: "other" }, { ...context, lineageId: "new" },
  ]) {
    const current = { boardId: changed?.boardId, lineageId: changed?.lineageId };
    const observations = [root, later, { ...root, ...current }, { ...later, ...current }];
    assert.deepEqual(review(observations, { context: changed }), unavailable);
  }
  for (const changed of [{ boardId: "other" }, { lineageId: "new" }]) {
    assert.deepEqual(review([{ ...root, ...changed }, later]), unavailable);
  }
});

test("missing, incomplete or ambiguous input never produces a partial dependency list", () => {
  for (const selection of [
    undefined, null, { actionId: root.actionId }, { ...selectedAction, actorId: "other" },
    { ...selectedAction, actionId: "missing" }, { ...selectedAction, actionId: "" },
  ]) {
    assert.deepEqual(review([root, later], { selectedAction: selection }), unavailable);
  }
  for (const complete of [undefined, false, "true"]) {
    assert.deepEqual(review([root, later], { complete }), unavailable);
  }
  const partial = { context, selectedAction, observations: [root] };
  assert.deepEqual(summarizePendingDependencies(partial), unavailable);
  for (const observations of [
    undefined, null, [], [root, , later], [root, later, {}],
    [root, { ...later, objectIds: [] }], [root, { ...later, objectIds: Array(1) }],
    [root, { ...later, objectIds: ["private-a", null] }],
    [root, { ...later, objectIds: ["x".repeat(257)] }],
    [root, { ...later, label: "private-text" }], [root, { ...later, status: "accepted" }],
    [root, { ...later, draft: "private-draft" }], [root, { ...later, sequence: -1 }],
    [root, { ...later, sequence: Number.MAX_SAFE_INTEGER + 1 }],
    [root, later, { ...root, label: "Delete" }],
    [root, later, { ...root, status: "waiting" }],
    [root, later, { ...later, status: "rejected" }],
    [root, { ...later, sequence: root.sequence }],
  ]) {
    assert.deepEqual(review(observations), unavailable);
  }
  assert.deepEqual(summarizePendingDependencies(), unavailable);
});

test("never reads accessors or runs caller-provided array code", () => {
  let reads = 0;
  const getter = () => { reads++; return "private-a"; };
  const ids = Object.defineProperty(["private-a"], 0, { get: getter });
  const observations = Object.defineProperty([root, later], 1, { get: getter });
  const row = Object.defineProperty({ ...later }, "label", { get: getter });
  const denied = { ...context, readAccess: false };
  const guarded = new Proxy([root], { ownKeys() { reads++; return []; } });
  assert.deepEqual(review(guarded, { context: denied }), unavailable);
  assert.deepEqual(review(observations), unavailable);
  assert.deepEqual(review([root, { ...later, objectIds: ids }]), unavailable);
  assert.deepEqual(review([root, row]), unavailable);
  assert.deepEqual(review(Object.assign([root, later], { map: getter })), unavailable);
  assert.equal(reads, 0);
});

test("returns a detached, deeply frozen projection without changing the input", () => {
  const input = structuredClone({
    context, observations: [root, later], selectedAction, complete: true,
  });
  const before = structuredClone(input);
  const result = summarizePendingDependencies(input);
  assert.deepEqual(input, before);
  input.observations[1].objectIds.length = 0;
  assert.equal(result.items[0].objectCount, 2);
  for (const part of [
    result, result.selected, result.items, result.items[0], result.items[0].via, result.counts,
  ]) {
    assert.equal(Object.isFrozen(part), true);
  }
});

test("matches pairwise overlap for all four-action histories over three objects", () => {
  const choices = [["a"], ["b"], ["c"], ["a", "b"], ["a", "c"], ["b", "c"], ["a", "b", "c"]];
  const histories = choices.flatMap((a) => choices.map((b) => [a, b]));
  for (const first of histories) {
    for (const last of histories) {
      const observations = [...first, ...last].map((ids, i) => edit(i, ids));
      const reached = [observations[0]];
      for (const action of observations.slice(1)) {
        if (reached.some((prior) => prior.objectIds.some((id) => action.objectIds.includes(id)))) {
          reached.push(action);
        }
      }
      const result = review(observations, {
        selectedAction: { ...selectedAction, actionId: observations[0].actionId },
      });
      assert.equal(result.available, true);
      assert.deepEqual(
        result.items.map((item) => item.displayLabel),
        reached.slice(1).map((action) => `Action ${action.sequence + 1} (Edit)`),
      );
    }
  }
});

test("follows a full 4096-action chain and rejects over-limit input without truncation", () => {
  const observations = [
    { ...root, sequence: 0, objectIds: Array.from({ length: 100 }, (_, i) => `object-${i}`) },
  ];
  for (let i = 1; i < 4096; i++) {
    observations.push(edit(i, [`object-${i + 98}`, `object-${i + 99}`]));
  }
  const result = review(observations);
  assert.equal(result.selected.objectCount, 100);
  assert.equal(result.counts.total, 4095);
  assert.equal(result.counts.direct, 1);
  assert.equal(result.counts.transitive, 4094);
  assert.deepEqual(result.items.at(-1).via, ["Action 4095 (Edit)"]);
  assert.deepEqual(review([...observations, root]), unavailable);
  const oversized = [...observations[0].objectIds, "one-more"];
  assert.deepEqual(review([{ ...root, objectIds: oversized }]), unavailable);
  assert.deepEqual(review([observations[0], { ...root, objectIds: ["one-more"] }]), unavailable);
});
