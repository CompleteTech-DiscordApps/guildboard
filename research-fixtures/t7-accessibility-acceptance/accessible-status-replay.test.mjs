import assert from "node:assert/strict";
import { test } from "node:test";

import { createAccessibleStatusReplay } from "./accessible-status-replay.mjs";

function send(replay, type, boardId, extra = {}) {
  return replay.apply({ type, boardId, ...extra });
}

function observeCurrent(replay, boardId) {
  const current = replay.query(boardId);
  assert.ok(current, `board ${boardId} should have an accessible summary`);
  return replay.observe({
    boardId,
    visibleStatus: current.status,
    accessibleSummary: current,
  });
}

test("replays draft, submission, disconnect, retry, and matching receipt without changing operation identity", () => {
  const replay = createAccessibleStatusReplay();
  send(replay, "edit", "board-a");
  assert.equal(replay.query("board-a").status, "draft");

  send(replay, "submit", "board-a", { operationId: "op-a" });
  assert.equal(replay.query("board-a").status, "pending");
  send(replay, "disconnect", "board-a");
  assert.equal(replay.query("board-a").status, "unknown");

  send(replay, "retry", "board-a");
  const duringRetry = replay.query("board-a");
  assert.equal(duringRetry.status, "pending");
  assert.equal(duringRetry.operationId, "op-a");
  send(replay, "receipt", "board-a", { operationId: "op-a", revision: "1" });

  const settled = replay.query("board-a");
  assert.equal(settled.status, "saved");
  assert.equal(settled.savedRevision, "1");
  assert.equal(observeCurrent(replay, "board-a").ok, true);
  assert.equal(replay.metrics("board-a").submissions, 2, "retry is the only additional submission");
});

test("detects stale revision labels and an omitted unknown outcome", () => {
  const replay = createAccessibleStatusReplay();
  send(replay, "edit", "board-a");
  send(replay, "submit", "board-a", { operationId: "op-a" });
  send(replay, "receipt", "board-a", { operationId: "op-a", revision: "8" });
  const saved = replay.query("board-a");

  const stale = replay.observe({
    boardId: "board-a",
    visibleStatus: saved.status,
    accessibleSummary: { ...saved, savedRevision: "7" },
  });
  assert.equal(stale.ok, false);
  assert.ok(stale.mismatches.length > 0);

  send(replay, "edit", "board-a");
  send(replay, "submit", "board-a", { operationId: "op-b" });
  send(replay, "disconnect", "board-a");
  const missing = replay.observe({ boardId: "board-a", visibleStatus: "saved" });
  assert.equal(missing.ok, false);
  assert.ok(missing.mismatches.length > 0);
});

test("does not report saved after a new edit follows an accepted receipt", () => {
  const replay = createAccessibleStatusReplay();
  send(replay, "edit", "board-a");
  send(replay, "submit", "board-a", { operationId: "op-a" });
  send(replay, "receipt", "board-a", { operationId: "op-a", revision: "3" });
  send(replay, "edit", "board-a");

  const current = replay.query("board-a");
  assert.equal(current.status, "draft");
  assert.equal(current.savedRevision, "3", "the earlier durable revision remains available as context");
  assert.notEqual(current.status, "saved");
  assert.equal(observeCurrent(replay, "board-a").ok, true);
});

test("queries during pending retry and repeated queries do not submit operations", () => {
  const replay = createAccessibleStatusReplay();
  send(replay, "edit", "board-a");
  send(replay, "submit", "board-a", { operationId: "op-a" });
  send(replay, "disconnect", "board-a");
  send(replay, "retry", "board-a");
  const before = replay.metrics("board-a").submissions;

  assert.equal(replay.query("board-a").status, "pending");
  assert.equal(replay.query("board-a").status, "pending");
  assert.equal(observeCurrent(replay, "board-a").ok, true);
  assert.equal(replay.metrics("board-a").submissions, before);
});

test("clears protected summaries on access loss until access is restored", () => {
  const replay = createAccessibleStatusReplay();
  send(replay, "edit", "board-a");
  send(replay, "submit", "board-a", { operationId: "op-a" });
  send(replay, "receipt", "board-a", { operationId: "op-a", revision: "2" });
  assert.ok(replay.query("board-a"));

  send(replay, "access-loss", "board-a");
  assert.equal(replay.query("board-a"), null);
  assert.equal(replay.query("board-a", { canRead: false }), null);
  send(replay, "access-restored", "board-a");
  assert.equal(replay.query("board-a").savedRevision, "2");
});

test("isolates board state, revisions, summaries, and submission counts", () => {
  const replay = createAccessibleStatusReplay();
  send(replay, "edit", "board-a");
  send(replay, "submit", "board-a", { operationId: "op-a" });
  send(replay, "receipt", "board-a", { operationId: "op-a", revision: "4" });
  send(replay, "edit", "board-b");

  assert.equal(replay.query("board-a").status, "saved");
  assert.equal(replay.query("board-a").savedRevision, "4");
  assert.equal(replay.query("board-b").status, "draft");
  assert.equal(replay.metrics("board-b").submissions, 0);
  send(replay, "access-loss", "board-b");
  assert.equal(replay.query("board-b"), null);
  assert.equal(replay.query("board-a").status, "saved");
});

test("rejects malformed events and invalid transitions without changing replay state", () => {
  const replay = createAccessibleStatusReplay();
  assert.throws(() => replay.apply(null), TypeError);
  assert.throws(() => send(replay, "submit", "board-a", { operationId: "" }), /operation/i);
  assert.throws(() => send(replay, "retry", "board-a"), /retry|unknown|pending/i);
  assert.throws(() => send(replay, "receipt", "board-a", { operationId: "foreign", revision: "1" }), /receipt|operation|pending|board/i);
  assert.throws(() => replay.query("missing-board"), /board|unknown/i);
  assert.throws(() => replay.query("board-a"), /board|unknown/i, "refused events do not create board state");
  assert.equal(replay.metrics("board-a").submissions, 0);
  assert.equal(replay.metrics("board-a").phase, "absent");
});
