import assert from "node:assert/strict";
import test from "node:test";
import { deriveRequestQueue } from "./request-queue-filters.mjs";

const snapshot = (requests, overrides = {}) => ({
  version: 1,
  boardId: "board-a",
  lineageId: "lineage-a",
  revision: "7",
  requests,
  ...overrides,
});
const request = (requestId, displayName, status, requestedAt, requesterId = `user-${requestId}`) => ({
  requestId,
  requesterId,
  displayName,
  status,
  requestedAt,
});
const selection = (requestId, boardId = "board-a", lineageId = "lineage-a") => ({
  state: "selected",
  requestId,
  boardId,
  lineageId,
});

test("counts and ordered rows derive from the authorized snapshot; duplicate names stay distinct by identity", () => {
  const view = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([
      request("req-b", "Alex", "pending", "2026-12-30T12:02:00Z", "same-person"),
      request("req-a", "Alex", "pending", "2026-12-30T12:01:00Z", "another-person"),
      request("req-c", "Blair", "approved", "2026-12-30T12:03:00Z"),
    ]),
    selectedStatus: "pending",
    selection: selection("req-b"),
  });

  assert.deepEqual(view.counts, { all: 3, pending: 2, approved: 1, denied: 0 });
  assert.deepEqual(view.rows.map(({ requestId }) => requestId), ["req-a", "req-b"]);
  assert.equal(view.selection.state, "selected");
  assert.equal(view.selection.requestId, "req-b");
  assert.equal(view.actionableTarget.requestId, "req-b");
  assert.equal(view.rows[0].displayName, "Alex");
});

test("an updated request that moves out of the selected filter clears selection and the actionable target", () => {
  const priorSelection = selection("req-a");
  const view = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([
      request("req-a", "Alex", "approved", "2026-12-30T12:01:00Z"),
      request("req-b", "Blair", "pending", "2026-12-30T12:02:00Z"),
    ]),
    selectedStatus: "pending",
    selection: priorSelection,
  });

  assert.deepEqual(view.rows.map(({ requestId }) => requestId), ["req-b"]);
  assert.deepEqual(view.selection, { state: "not-visible" });
  assert.equal(view.status, "selection-not-visible");
  assert.equal(view.actionableTarget, null);

  const next = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([request("req-a", "Alex", "pending", "2026-12-30T12:03:00Z")]),
    selectedStatus: "pending",
    selection: view.selection,
  });
  assert.equal(next.selection.state, "none");
  assert.equal(next.actionableTarget, null);
});

test("multiple requests from one person remain separate requests", () => {
  const view = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([
      request("req-2", "Alex", "pending", "2026-12-30T12:02:00Z", "same-user"),
      request("req-1", "Alex", "pending", "2026-12-30T12:01:00Z", "same-user"),
    ]),
    selectedStatus: "pending",
  });

  assert.equal(view.counts.pending, 2);
  assert.deepEqual(view.rows.map(({ requestId }) => requestId), ["req-1", "req-2"]);
});

test("empty queue and empty selected filter have distinct explanations", () => {
  const empty = deriveRequestQueue({
    access: "moderator", snapshot: snapshot([]), selectedStatus: "pending",
  });
  assert.equal(empty.status, "empty-queue");
  assert.equal(empty.emptyReason, "queue-empty");

  const filtered = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([request("req-done", "Alex", "denied", "2026-12-30T12:01:00Z")]),
    selectedStatus: "pending",
  });
  assert.equal(filtered.status, "empty-filter");
  assert.equal(filtered.emptyReason, "filter-empty");
});

test("invalid snapshots fail closed without retaining or exposing requester names", () => {
  const invalid = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([
      request("req-a", "Hidden name", "pending", "not-a-time"),
    ]),
    selectedStatus: "pending",
    selection: selection("req-a"),
  });
  assert.equal(invalid.status, "unavailable");
  assert.equal(invalid.reason, "invalid-snapshot");
  assert.deepEqual(invalid.rows, []);
  assert.equal(invalid.actionableTarget, null);
  assert.equal(JSON.stringify(invalid).includes("Hidden name"), false);
});

test("board changes clear identity selection even when the same request ID appears", () => {
  const view = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([request("req-a", "Alex", "pending", "2026-12-30T12:01:00Z")], {
      boardId: "board-b", lineageId: "lineage-b",
    }),
    selectedStatus: "pending",
    selection: selection("req-a"),
  });
  assert.deepEqual(view.selection, { state: "not-visible" });
  assert.equal(view.actionableTarget, null);
});

test("moderator access loss removes all queue data and actionable targets", () => {
  const view = deriveRequestQueue({
    access: "denied",
    snapshot: snapshot([request("req-secret", "Hidden requester", "pending", "2026-12-30T12:01:00Z")]),
    selectedStatus: "pending",
    selection: selection("req-secret"),
  });
  assert.equal(view.status, "unavailable");
  assert.equal(view.reason, "moderator-access-required");
  assert.deepEqual(view.counts, { all: 0, pending: 0, approved: 0, denied: 0 });
  assert.deepEqual(view.rows, []);
  assert.equal(view.actionableTarget, null);
  assert.equal(JSON.stringify(view).includes("Hidden requester"), false);
});

test("unavailable snapshots are explained separately from empty data", () => {
  const view = deriveRequestQueue({ access: "moderator", snapshot: null, selectedStatus: "pending" });
  assert.equal(view.status, "unavailable");
  assert.equal(view.reason, "snapshot-unavailable");
  assert.deepEqual(view.rows, []);
});

test("an explicit new selection is actionable only while its pending row is visible", () => {
  const view = deriveRequestQueue({
    access: "moderator",
    snapshot: snapshot([request("req-a", "Alex", "pending", "2026-12-30T12:01:00Z")]),
    selectedStatus: "pending",
    selection: selection("req-a"),
  });
  assert.equal(view.actionableTarget.requestId, "req-a");
});

test("a returned selection keeps board and lineage scope across an unchanged snapshot", () => {
  const currentSnapshot = snapshot([
    request("req-a", "Alex", "pending", "2026-12-30T12:01:00Z"),
  ]);
  const first = deriveRequestQueue({
    access: "moderator",
    snapshot: currentSnapshot,
    selectedStatus: "pending",
    selection: selection("req-a"),
  });

  const next = deriveRequestQueue({
    access: "moderator",
    snapshot: currentSnapshot,
    selectedStatus: "pending",
    selection: first.selection,
  });

  assert.deepEqual(next.selection, {
    state: "selected",
    requestId: "req-a",
    boardId: "board-a",
    lineageId: "lineage-a",
  });
  assert.equal(next.status, "ready");
  assert.deepEqual(next.actionableTarget, { requestId: "req-a" });
});
