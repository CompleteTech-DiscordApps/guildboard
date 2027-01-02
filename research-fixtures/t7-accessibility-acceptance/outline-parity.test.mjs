import assert from "node:assert/strict";
import { test } from "node:test";
import { compareOutlineParity } from "./outline-parity.mjs";

const accepted = (objectIds, revision = "9") => ({
  boardId: "board-a",
  lineageId: "lineage-a",
  revision,
  objectIds,
});
const outline = (rows, revision = "9") => ({
  boardId: "board-a",
  lineageId: "lineage-a",
  revision,
  rows,
});
const row = (objectId, label = "synthetic label") => ({ objectId, label });

test("compares identities rather than identical labels and reports indexes only", () => {
  const result = compareOutlineParity({
    accepted: accepted(["object-a", "object-b"]),
    outline: outline([row("object-a", "Same"), row("object-c", "Same")]),
    selectionId: "object-b",
  });
  assert.deepEqual(result, {
    status: "compared",
    acceptedObjectCount: 2,
    outlineRowCount: 2,
    missingObjectIndexes: [1],
    unexpectedRowIndexes: [1],
    repeatedRows: [],
    selectionAvailable: true,
  });
  assert.equal(JSON.stringify(result).includes("object-"), false);
  assert.equal(JSON.stringify(result).includes("Same"), false);
});

test("reports repeated outline rows separately from missing and unexpected rows", () => {
  assert.deepEqual(compareOutlineParity({
    accepted: accepted(["a", "b"]),
    outline: outline([row("a"), row("a"), row("removed")]),
    selectionId: "removed",
  }), {
    status: "compared",
    acceptedObjectCount: 2,
    outlineRowCount: 3,
    missingObjectIndexes: [1],
    unexpectedRowIndexes: [2],
    repeatedRows: [{ rowIndexes: [0, 1] }],
    selectionAvailable: false,
  });
});

test("classifies a revision mismatch as stale instead of calling it an omission", () => {
  assert.deepEqual(compareOutlineParity({
    accepted: accepted(["current"], "9007199254740993"),
    outline: outline([], "9007199254740992"),
  }), {
    status: "stale-capture",
    revisionRelation: "behind",
    acceptedObjectCount: 1,
    outlineRowCount: 0,
    repeatedRowCount: 0,
    selectionAvailable: null,
  });
});

test("does not let an outline from another board or lineage compare as an omission", () => {
  const result = compareOutlineParity({
    accepted: accepted(["current"]),
    outline: { ...outline([]), lineageId: "other-lineage" },
  });
  assert.deepEqual(result, {
    status: "scope-mismatch",
    mismatchedFields: ["lineageId"],
    acceptedObjectCount: 1,
    outlineRowCount: 0,
    repeatedRowCount: 0,
    selectionAvailable: null,
  });
});

test("compares only accepted identities, excluding pending edits supplied by no input", () => {
  const result = compareOutlineParity({
    accepted: accepted(["saved-object"]),
    outline: outline([row("saved-object")]),
  });
  assert.deepEqual(result, {
    status: "compared",
    acceptedObjectCount: 1,
    outlineRowCount: 1,
    missingObjectIndexes: [],
    unexpectedRowIndexes: [],
    repeatedRows: [],
    selectionAvailable: null,
  });
});

test("accepts an empty board and confirms no claimed selection is available", () => {
  assert.deepEqual(compareOutlineParity({
    accepted: accepted([]),
    outline: outline([]),
    selectionId: "not-present",
  }), {
    status: "compared",
    acceptedObjectCount: 0,
    outlineRowCount: 0,
    missingObjectIndexes: [],
    unexpectedRowIndexes: [],
    repeatedRows: [],
    selectionAvailable: false,
  });
});

test("validates canonical unsigned 64-bit revisions and unique authorized identities", () => {
  assert.equal(compareOutlineParity({
    accepted: accepted(["last"], "18446744073709551615"),
    outline: outline([row("last")], "18446744073709551615"),
  }).status, "compared");
  assert.throws(() => compareOutlineParity({
    accepted: accepted([], "18446744073709551616"), outline: outline([]),
  }), /unsigned 64-bit/);
  assert.throws(() => compareOutlineParity({
    accepted: accepted([], "01"), outline: outline([]),
  }), /canonical unsigned decimal/);
  assert.throws(() => compareOutlineParity({
    accepted: accepted(["duplicate", "duplicate"]), outline: outline([]),
  }), /unique identities/);
});
