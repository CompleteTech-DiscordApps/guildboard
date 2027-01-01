import assert from "node:assert/strict";
import test from "node:test";
import { observeOutlineFocusRoundTrips } from "./outline-focus-roundtrip.mjs";

const object = (boardId, objectId, generation = 1) => ({ boardId, objectId, generation });
const request = (transferId, from, to, target, extra = {}) => ({
  type: "request", transferId, from, to, target, ...extra,
});
const focus = (surface, target, extra = {}) => ({ type: "focus", surface, target, ...extra });
const verify = (events, options) => observeOutlineFocusRoundTrips(events, options);
const a = object("board-a", "local-1");

test("accepts a canvas transfer followed by a return to the intended outline row", () => {
  const result = verify([
    request("to-canvas", "outline", "canvas", a),
    focus("canvas", a, { transferId: "to-canvas" }),
    request("to-outline", "canvas", "outline", a, { intendedRowId: "row-1" }),
    focus("outline", a, { rowId: "row-1", transferId: "to-outline" }),
  ]);

  assert.equal(result.status, "ok");
  assert.deepEqual(result.transfers.map(({ state }) => state), ["completed", "completed"]);
  assert.deepEqual(result.diagnostics, []);
});

test("keeps repeated requests distinct and resolves them by explicit transfer identity", () => {
  const result = verify([
    request("first", "outline", "canvas", a),
    request("second", "outline", "canvas", a),
    focus("canvas", a, { transferId: "second" }),
    focus("canvas", a, { transferId: "first" }),
  ]);

  assert.deepEqual(result.transfers.map(({ state }) => state), ["completed", "completed"]);
});

test("uses object identity rather than identical labels or reordered outline positions", () => {
  const b = object("board-a", "local-2");
  const result = verify([
    request("move", "outline", "canvas", b),
    { type: "generation", target: b, present: true, rowId: "row-b", position: 0 },
    { type: "generation", target: a, present: true, rowId: "row-a", position: 1 },
    focus("canvas", b, { transferId: "move", label: "same visible label" }),
  ]);

  assert.equal(result.transfers[0].state, "completed");
  assert.deepEqual(Object.keys(result.transfers[0]).sort(), ["diagnostics", "state", "transferId"]);
});

test("marks a completion after intervening unrelated focus as delayed", () => {
  const b = object("board-a", "local-2");
  const result = verify([
    request("move", "outline", "canvas", a),
    focus("canvas", b),
    focus("canvas", a, { transferId: "move" }),
  ]);

  assert.equal(result.transfers[0].state, "completed");
  assert.deepEqual(result.transfers[0].diagnostics, [{ code: "delayed_completion", eventIndex: 2 }]);
});

test("reports an unlinked focus jump without completing an outstanding request", () => {
  const result = verify([
    request("move", "outline", "canvas", a),
    focus("canvas", object("board-a", "local-2")),
  ]);

  assert.equal(result.transfers[0].state, "pending");
  assert.deepEqual(result.diagnostics, [{ code: "unsolicited_focus_jump", eventIndex: 1 }]);
});

test("marks unlinked source-surface focus as an interruption for outline-to-canvas", () => {
  const result = verify([
    request("move", "outline", "canvas", a),
    focus("outline", object("board-a", "local-2")),
    focus("canvas", a, { transferId: "move" }),
  ]);

  assert.equal(result.transfers[0].state, "completed");
  assert.deepEqual(result.transfers[0].diagnostics, [{ code: "delayed_completion", eventIndex: 2 }]);
  assert.deepEqual(result.diagnostics, [{ code: "unsolicited_focus_jump", eventIndex: 1 }]);
});

test("marks unlinked source-surface focus as an interruption for canvas-to-outline", () => {
  const result = verify([
    request("move", "canvas", "outline", a, { intendedRowId: "row-1" }),
    focus("canvas", object("board-a", "local-2")),
    focus("outline", a, { rowId: "row-1", transferId: "move" }),
  ]);

  assert.equal(result.transfers[0].state, "completed");
  assert.deepEqual(result.transfers[0].diagnostics, [{ code: "delayed_completion", eventIndex: 2 }]);
  assert.deepEqual(result.diagnostics, [{ code: "unsolicited_focus_jump", eventIndex: 1 }]);
});

test("treats a modal focus observation as an interruption, not a destination", () => {
  const result = verify([
    request("move", "outline", "canvas", a),
    focus("modal", null),
    focus("canvas", a, { transferId: "move" }),
  ]);

  assert.equal(result.transfers[0].state, "completed");
  assert.deepEqual(result.transfers[0].diagnostics, [{ code: "delayed_completion", eventIndex: 2 }]);
  assert.deepEqual(result.diagnostics, []);
});

test("accepts a declared fallback only after target removal", () => {
  const fallback = object("board-a", "fallback-1", 4);
  const result = verify([
    request("return", "canvas", "outline", a, {
      intendedRowId: "removed-row", fallbackTarget: fallback, fallbackRowId: "next-row",
    }),
    { type: "generation", target: a, present: false },
    focus("outline", fallback, { rowId: "next-row", transferId: "return" }),
  ]);

  assert.equal(result.transfers[0].state, "completed_fallback");
});

test("does not let a reused local ID on another board satisfy a transfer", () => {
  const otherBoard = object("board-b", "local-1");
  const result = verify([
    request("move", "outline", "canvas", a),
    focus("canvas", otherBoard, { transferId: "move" }),
  ]);

  assert.equal(result.transfers[0].state, "pending");
  assert.deepEqual(result.transfers[0].diagnostics, [
    { code: "destination_mismatch", eventIndex: 1 },
    { code: "missing_terminal_evidence", eventIndex: 1 },
  ]);
});

test("reports access withdrawal as terminal without leaking focus or object data", () => {
  const result = verify([
    request("move", "outline", "canvas", a),
    { type: "access", boardId: "board-a", authorized: false },
    focus("canvas", a, { transferId: "move" }),
  ]);

  assert.equal(result.transfers[0].state, "access_withdrawn");
  assert.deepEqual(result.transfers[0].diagnostics, [{ code: "access_withdrawn", eventIndex: 1 }]);
  assert.equal(JSON.stringify(result).includes("local-1"), false);
});

test("reports terminal evidence missing at the end of a bounded trace", () => {
  const result = verify([request("move", "outline", "canvas", a)]);

  assert.equal(result.transfers[0].state, "pending");
  assert.deepEqual(result.transfers[0].diagnostics, [{ code: "missing_terminal_evidence", eventIndex: 0 }]);
});

test("rejects malformed, duplicate, unbounded, or ambiguous traces structurally", () => {
  for (const events of [
    null,
    [request("same", "outline", "canvas", a), request("same", "outline", "canvas", a)],
    [request("bad", "outline", "canvas", { ...a, generation: 0 })],
    [focus("canvas", a, { transferId: "unknown" })],
  ]) {
    assert.deepEqual(verify(events), { status: "invalid", transfers: [], diagnostics: [{ code: "invalid_trace" }] });
  }
  assert.deepEqual(verify([], { maxEvents: 0 }), {
    status: "invalid", transfers: [], diagnostics: [{ code: "invalid_trace" }],
  });
});

test("keeps withdrawn access fenced for later requests on that board", () => {
  const result = verify([
    { type: "access", boardId: "board-a", authorized: false },
    request("blocked", "outline", "canvas", a),
    request("other-board", "outline", "canvas", object("board-b", "local-1")),
    focus("canvas", object("board-b", "local-1"), { transferId: "other-board" }),
  ]);

  assert.equal(result.transfers[0].state, "access_withdrawn");
  assert.equal(result.transfers[1].state, "completed");
});

test("does not accept a removed generation or a removed declared fallback", () => {
  const fallback = object("board-a", "fallback-1");
  const result = verify([
    request("return", "canvas", "outline", a, {
      intendedRowId: "row-1", fallbackTarget: fallback, fallbackRowId: "row-2",
    }),
    { type: "generation", target: a, present: false },
    { type: "generation", target: fallback, present: false },
    focus("outline", fallback, { rowId: "row-2", transferId: "return" }),
  ]);

  assert.equal(result.transfers[0].state, "pending");
});
