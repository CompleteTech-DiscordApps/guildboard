import assert from "node:assert/strict";
import { test } from "node:test";
import { enumerateFrameSchedules } from "../support/frame-permutations.mjs";

function framesById(schedules) {
  return [...schedules].map((schedule) =>
    schedule.map(({ frameId }) => frameId),
  );
}

test("enumerates exact tiny schedule counts for ordering, loss, and duplication", () => {
  const reordered = enumerateFrameSchedules({
    senders: [{ senderId: "s", frames: [{ id: "a" }, { id: "b" }] }],
    maxReorders: 1,
  });
  assert.deepEqual(framesById(reordered), [["a", "b"], ["b", "a"]]);
  assert.equal(reordered.truncated, false);

  const lossOrDuplicate = enumerateFrameSchedules({
    senders: [{ senderId: "s", frames: [{ id: "a" }] }],
    maxLosses: 1,
    maxDuplicates: 1,
  });
  const schedules = [...lossOrDuplicate];
  assert.equal(schedules.length, 3);
  assert.deepEqual(schedules[0], []);
  assert.deepEqual(
    schedules[1].map(({ frameId, occurrence }) => [frameId, occurrence]),
    [["a", 0]],
  );
  assert.deepEqual(
    schedules[2].map(({ frameId, occurrence }) => [frameId, occurrence]),
    [["a", 0], ["a", 1]],
  );
});

test("enforces explicit partial order constraints and rejects impossible constraints", () => {
  const constrained = enumerateFrameSchedules({
    senders: [
      { senderId: "left", frames: [{ id: "a" }] },
      { senderId: "right", frames: [{ id: "b" }] },
    ],
    constraints: [{ before: "a", after: "b" }],
    maxReorders: 1,
  });
  assert.deepEqual(framesById(constrained), [["a", "b"]]);

  for (const constraints of [
    [{ before: "a", after: "missing" }],
    [{ before: "a", after: "a" }],
    [
      { before: "a", after: "b" },
      { before: "b", after: "a" },
    ],
  ]) {
    assert.throws(
      () =>
        enumerateFrameSchedules({
          senders: [{ senderId: "s", frames: [{ id: "a" }, { id: "b" }] }],
          constraints,
        }),
      /constraint/i,
    );
  }
});

test("relaxed budgets never reduce the number of schedules", () => {
  const count = (options) =>
    [...enumerateFrameSchedules({
      senders: [{ senderId: "s", frames: [{ id: "a" }, { id: "b" }] }],
      ...options,
    })].length;
  const strict = count({});
  assert.equal(strict, 1);
  assert.ok(count({ maxReorders: 1 }) >= strict);
  assert.ok(count({ maxLosses: 1 }) >= count({ maxReorders: 1 }));
  assert.ok(count({ maxLosses: 1, maxDuplicates: 1 }) >= count({ maxLosses: 1 }));
});

test("iterator cancellation is lazy and separate runs have isolated state", () => {
  const input = {
    senders: [
      { senderId: "left", frames: [{ id: "a" }] },
      { senderId: "right", frames: [{ id: "b" }] },
    ],
    maxReorders: 1,
  };
  const first = enumerateFrameSchedules(input);
  const firstResult = first.next();
  assert.equal(firstResult.done, false);
  assert.equal(first.explored, 1);
  first.return();
  assert.equal(first.explored, 1);
  assert.equal(first.truncated, false);

  const runA = enumerateFrameSchedules(input);
  const runB = enumerateFrameSchedules(input);
  const a = [...runA];
  const b = [...runB];
  assert.deepEqual(a, b);
  assert.notStrictEqual(a[0], b[0]);
  assert.notStrictEqual(a[0][0], b[0][0]);
  const originalFrame = input.senders[0].frames[0];
  assert.strictEqual(a[0][0].frame, originalFrame);
  assert.strictEqual(b[0][0].frame, originalFrame);
});

test("reports truncation at the exploration limit", () => {
  const result = enumerateFrameSchedules({
    senders: [
      { senderId: "left", frames: [{ id: "a" }] },
      { senderId: "right", frames: [{ id: "b" }] },
    ],
    maxReorders: 1,
    explorationLimit: 1,
  });
  assert.equal(result.next().done, false);
  assert.equal(result.truncated, true);
  assert.equal(result.next().done, true);
});

test("only the reordered delivery exposes a gap in a toy receiver", () => {
  const schedules = [...enumerateFrameSchedules({
    senders: [{ senderId: "s", frames: [{ id: "1" }, { id: "2" }] }],
    maxReorders: 1,
  })];
  const hasGap = (schedule) => {
    let expected = 1;
    return schedule.some(({ frameId }) => {
      const sequence = Number(frameId);
      const gap = sequence > expected;
      if (sequence === expected) expected += 1;
      return gap;
    });
  };
  assert.deepEqual(schedules.map(hasGap), [false, true]);
});
