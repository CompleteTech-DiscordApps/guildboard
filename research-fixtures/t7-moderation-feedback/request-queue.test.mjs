import assert from "node:assert/strict";
import test from "node:test";
import { createRequestQueue } from "./request-queue.mjs";

const rows = (...ids) => ids.map((requestId) => ({ requestId, status: "pending" }));

test("retains a focused action by opaque request identity through insertion and reorder", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("opaque-a", "opaque-b") });
  queue.focus("approve", "opaque-b");

  queue.replaceRequests(rows("opaque-new", "opaque-b", "opaque-a"));
  assert.deepEqual(queue.getState().focus, { kind: "action", action: "approve", requestId: "opaque-b" });

  queue.replaceRequests(rows("opaque-a", "opaque-b", "opaque-new"));
  assert.deepEqual(queue.getState().focus, { kind: "action", action: "approve", requestId: "opaque-b" });
});

test("when the focused row disappears, chooses next, then previous, then stable heading", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("a", "b", "c") });
  queue.focus("deny", "b");
  queue.replaceRequests(rows("a", "c"));
  assert.deepEqual(queue.getState().focus, { kind: "action", action: "approve", requestId: "c" });

  queue.focus("deny", "c");
  queue.replaceRequests(rows("a"));
  assert.deepEqual(queue.getState().focus, { kind: "action", action: "approve", requestId: "a" });

  queue.replaceRequests([]);
  assert.deepEqual(queue.getState().focus, { kind: "heading", id: "request-queue-heading" });
});

test("submission is pending until a matching confirmed outcome arrives", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("r1") });
  const operation = queue.submit("r1", "approve", { moderatorId: "mod-a" });
  assert.equal(queue.getState().requests[0].status, "pending-submission");
  assert.equal(queue.getState().access, "moderator");
  assert.equal(queue.getState().feedback.at(-1).kind, "pending");

  assert.equal(queue.settle({ ...operation, outcome: "approved" }), true);
  assert.equal(queue.getState().requests[0].status, "approved");
  assert.equal(queue.getState().feedback.at(-1).kind, "approved");
});

test("two moderators racing one request produce one confirmation and no optimistic privilege", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("r1") });
  const first = queue.submit("r1", "approve", { moderatorId: "mod-a" });
  const second = queue.submit("r1", "deny", { moderatorId: "mod-b" });
  assert.equal(first.acceptedForSubmission, true);
  assert.equal(second.acceptedForSubmission, false);
  assert.equal(queue.getState().requests[0].status, "pending-submission");
  assert.equal(queue.getState().access, "moderator");
  assert.equal(queue.settle({ ...first, outcome: "approved" }), true);
  assert.equal(queue.settle({ ...second, outcome: "denied" }), false);
  assert.equal(queue.getState().requests[0].status, "approved");
  assert.equal(queue.getState().access, "moderator");
});

test("denial, withdrawal and unavailable outcomes stay distinct", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("a", "b", "c") });
  for (const [id, outcome] of [["a", "denied"], ["b", "withdrawn"], ["c", "unavailable"]]) {
    const operation = queue.submit(id, "approve", { moderatorId: "mod" });
    assert.equal(queue.settle({ ...operation, outcome }), true);
    assert.equal(queue.getState().requests.find((request) => request.requestId === id).status, outcome);
    assert.equal(queue.getState().feedback.at(-1).kind, outcome);
  }
});

test("late replies after a board switch do not change the displayed queue or feedback", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("a") });
  const operation = queue.submit("a", "approve", { moderatorId: "mod" });
  queue.switchBoard("board-b", rows("b"));
  const before = queue.getState();
  assert.equal(queue.settle({ ...operation, outcome: "approved" }), false);
  assert.deepEqual(queue.getState(), before);
});

test("empty queue uses heading focus; loss of moderation access withdraws actions", () => {
  const queue = createRequestQueue({ boardId: "board-a", requests: rows("a") });
  queue.focus("deny", "a");
  queue.replaceRequests([]);
  assert.deepEqual(queue.getState().focus, { kind: "heading", id: "request-queue-heading" });
  queue.setAccess("unavailable");
  assert.equal(queue.getState().access, "unavailable");
  assert.deepEqual(queue.getState().requests, []);
  assert.deepEqual(queue.getState().focus, { kind: "heading", id: "request-queue-heading" });
  assert.equal(queue.submit("a", "approve", { moderatorId: "mod" }).acceptedForSubmission, false);
});
