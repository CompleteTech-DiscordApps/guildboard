import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeLiveRegionDuplicates } from "./accessible-live-region-duplicates.mjs";

function write(boardId, regionId, mountId, eventId, text, extra = {}) {
  return { type: "write", boardId, regionId, mountId, eventId, text, ...extra };
}

test("counts simultaneous polite and assertive mirrors as one action and one duplicate delivery", () => {
  const result = analyzeLiveRegionDuplicates([
    write("board-a", "status", "mount-1", "event-1", "Saved revision 4.", { politeness: "polite" }),
    write("board-a", "alert", "mount-1", "event-1", "Saved revision 4.", { politeness: "assertive" }),
  ]);

  assert.deepEqual(result.positions.map(({ position, classification, politeness }) => ({ position, classification, politeness })), [
    { position: 1, classification: "fresh-action", politeness: "polite" },
    { position: 2, classification: "mirror-duplicate", politeness: "assertive" },
  ]);
  assert.equal(result.counts.freshActions, 1);
  assert.equal(result.counts.mirrorDuplicates, 1);
  assert.equal(JSON.stringify(result).includes("Saved revision"), false, "message text is not returned");
});

test("same rejection text with a new event ID is a fresh action", () => {
  const result = analyzeLiveRegionDuplicates([
    write("board-a", "status", "mount-1", "reject-1", "The save was rejected."),
    write("board-a", "status", "mount-1", "reject-2", "The save was rejected."),
  ]);

  assert.deepEqual(result.positions.map(({ classification }) => classification), ["fresh-action", "fresh-action"]);
  assert.equal(result.counts.freshActions, 2);
  assert.equal(result.counts.staleReplays, 0);
});

test("visually hidden accessible mirrors count while missing event attribution stays explicit", () => {
  const result = analyzeLiveRegionDuplicates([
    write("board-a", "visible-status", "mount-1", "event-1", "Draft retained.", { visibility: "visible" }),
    write("board-a", "sr-status", "mount-1", "event-1", "Draft retained.", { visibility: "visually-hidden" }),
    write("board-a", "other", "mount-1", undefined, "Unattributed update."),
  ]);

  assert.equal(result.positions[1].classification, "mirror-duplicate");
  assert.equal(result.positions[1].visibility, "visually-hidden");
  assert.equal(result.positions[2].classification, "unattributed");
  assert.equal(result.counts.unattributedWrites, 1);
});

test("clear, hide, remount, and board changes are positional observations and do not erase replay history", () => {
  const result = analyzeLiveRegionDuplicates([
    write("board-a", "status", "mount-1", "event-1", "Saved."),
    { type: "clear", boardId: "board-a", regionId: "status", mountId: "mount-1" },
    { type: "hide", boardId: "board-a", regionId: "status", mountId: "mount-1" },
    { type: "remount", boardId: "board-a", regionId: "status", mountId: "mount-2" },
    write("board-a", "status", "mount-2", "event-1", "Saved."),
    { type: "board-change", boardId: "board-b" },
    write("board-b", "status", "mount-1", "event-1", "Saved."),
  ]);

  assert.deepEqual(result.positions.slice(1, 4).map(({ type }) => type), ["clear", "hide", "remount"]);
  assert.equal(result.positions[4].classification, "stale-replay", "remount does not make old delivery fresh");
  assert.equal(result.positions[6].classification, "fresh-action", "event IDs are scoped to their board");
  assert.deepEqual(
    [result.counts.clears, result.counts.hides, result.counts.remounts, result.counts.boardChanges],
    [1, 1, 1, 1],
  );
});

test("stale replay in one region is distinct from first delivery to another mirror", () => {
  const result = analyzeLiveRegionDuplicates([
    write("board-a", "status", "mount-1", "event-1", "Pending."),
    write("board-a", "status", "mount-1", "event-1", "Pending."),
    write("board-a", "details", "mount-1", "event-1", "Pending."),
    write("board-a", "details", "mount-1", "event-1", "Pending."),
  ]);

  assert.deepEqual(result.positions.map(({ classification }) => classification), [
    "fresh-action", "stale-replay", "mirror-duplicate", "stale-replay",
  ]);
  assert.equal(result.counts.staleReplays, 2);
  assert.equal(result.counts.mirrorDuplicates, 1);
});

test("rejects malformed traces before producing partial output", () => {
  assert.throws(() => analyzeLiveRegionDuplicates(null), /array/i);
  assert.throws(() => analyzeLiveRegionDuplicates([null]), /object/i);
  assert.throws(() => analyzeLiveRegionDuplicates([write("board-a", "status", "mount-1", "event-1", 4)]), /text/i);
  assert.throws(() => analyzeLiveRegionDuplicates([{
    type: "write", boardId: "board-a", regionId: "status", mountId: "mount-1", text: "Update", visibility: "collapsed",
  }]), /visibility/i);
});
