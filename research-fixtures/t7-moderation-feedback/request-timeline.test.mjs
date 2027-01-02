import assert from "node:assert/strict";
import test from "node:test";
import { createRequestTimeline } from "./request-timeline.mjs";

const snap = (overrides = {}) => ({
  boardId: "board-a",
  version: 1,
  readAccess: true,
  connection: "connected",
  currentRequestId: "request-1",
  drawingPermission: "none",
  requests: [{ id: "request-1", version: 1, status: "pending" }],
  ...overrides,
});

test("a denial remains historical when a new request becomes pending", () => {
  const timeline = createRequestTimeline();
  timeline.apply(snap({ requests: [{ id: "same", version: 1, status: "denied" }], currentRequestId: "same" }));
  const result = timeline.apply(snap({
    version: 2,
    currentRequestId: "new",
    requests: [
      { id: "same", version: 1, status: "denied" },
      { id: "new", version: 1, status: "pending" },
    ],
  }));
  assert.equal(result.announcement, "New drawing request pending.");
  assert.equal(result.view.requests[0].summary, "Prior request denied.");
  assert.equal(result.view.requests[1].current, true);
  assert.equal(result.view.drawingPermission, "none");
});

test("an approval can remain in history after the supplied grant expires", () => {
  let now = 50;
  const timeline = createRequestTimeline({ now: () => now });
  timeline.apply(snap({
    requests: [{ id: "old", version: 3, status: "approved", grantExpiresAt: 100 }],
    currentRequestId: "old",
    drawingPermission: "writer",
  }));
  now = 101;
  const result = timeline.apply(snap({
    version: 2,
    requests: [
      { id: "old", version: 3, status: "approved", grantExpiresAt: 100 },
      { id: "new", version: 1, status: "pending" },
    ],
    currentRequestId: "new",
    drawingPermission: "none",
  }));
  assert.equal(result.view.requests[0].summary, "Prior request approved; grant expired.");
  assert.equal(result.view.drawingPermission, "none");
  assert.equal(result.announcement, "New drawing request pending.");
});

test("reconnection marks the outcome unknown and does not infer permission", () => {
  const timeline = createRequestTimeline();
  const result = timeline.apply(snap({ connection: "reconnecting", drawingPermission: "none" }));
  assert.equal(result.announcement, "Reconnecting; request outcome unknown.");
  assert.equal(result.view.requests[0].status, "pending");
  assert.equal(result.view.drawingPermission, "none");
});

test("duplicates and stale snapshots are silent and do not replace current state", () => {
  const timeline = createRequestTimeline();
  const first = snap({ version: 5, currentRequestId: "current" , requests: [{ id: "current", version: 2, status: "pending" }] });
  timeline.apply(first);
  assert.equal(timeline.apply(structuredClone(first)).ignored, "duplicate");
  const stale = timeline.apply(snap({ version: 4, currentRequestId: "old", requests: [{ id: "old", version: 1, status: "denied" }] }));
  assert.equal(stale.ignored, "stale");
  assert.equal(stale.announcement, undefined);
  assert.equal(stale.view.currentRequestId, "current");
});

test("contradictory inputs at one version are rejected without side effects", () => {
  const timeline = createRequestTimeline();
  timeline.apply(snap({ version: 7 }));
  const result = timeline.apply(snap({ version: 7, requests: [{ id: "request-1", version: 1, status: "denied" }] }));
  assert.equal(result.ignored, "conflict");
  assert.equal(result.view.requests[0].status, "pending");
  assert.equal(result.announcement, undefined);
});

test("request identifiers are scoped by board and old board results cannot steal current focus", () => {
  const timeline = createRequestTimeline();
  timeline.apply(snap({ boardId: "board-a", version: 4, currentRequestId: "shared", requests: [{ id: "shared", version: 1, status: "denied" }] }));
  timeline.apply(snap({ boardId: "board-b", version: 1, currentRequestId: "shared", requests: [{ id: "shared", version: 1, status: "pending" }] }));
  assert.equal(timeline.selectBoard("board-b"), true);
  assert.equal(timeline.view().boardId, "board-b");
  assert.equal(timeline.view().currentRequestId, "shared");
  const late = timeline.apply(snap({ boardId: "board-a", version: 5, currentRequestId: "shared", requests: [{ id: "shared", version: 2, status: "approved" }] }));
  assert.equal(late.view.boardId, "board-b");
});

test("read access loss clears request details and permission", () => {
  const timeline = createRequestTimeline();
  timeline.apply(snap());
  const denied = timeline.apply(snap({ version: 2, readAccess: false }));
  assert.deepEqual(denied.view.requests, []);
  assert.equal(denied.view.currentRequestId, null);
  assert.equal(denied.view.drawingPermission, "none");
  assert.equal(denied.announcement, "Request history unavailable.");
});

test("an older request result does not announce over or replace the current request", () => {
  const timeline = createRequestTimeline();
  timeline.apply(snap({ version: 1, currentRequestId: "active", requests: [
    { id: "old", version: 1, status: "pending" },
    { id: "active", version: 1, status: "pending" },
  ] }));
  const result = timeline.apply(snap({ version: 2, currentRequestId: "active", requests: [
    { id: "old", version: 2, status: "denied" },
    { id: "active", version: 1, status: "pending" },
  ] }));
  assert.equal(result.announcement, undefined);
  assert.equal(result.view.currentRequestId, "active");
  assert.equal(result.view.requests[0].summary, "Prior request denied.");
});
