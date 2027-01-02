import assert from "node:assert/strict";
import test from "node:test";
import { createDecisionReview } from "./decision-review.mjs";

const request = (overrides = {}) => ({
  guildId: "guild-1",
  boardId: "board-1",
  lineageId: "lineage-1",
  modeEpoch: "mode-1",
  requestId: "request-1",
  subjectUserId: "user-1",
  subjectName: "Alex",
  eligible: true,
  createdAt: 10,
  ...overrides,
});

function setup({ authority = "moderator", dispatch } = {}) {
  const calls = [];
  const pending = [];
  const send = dispatch ?? ((command) => {
    calls.push(command);
    return new Promise((resolve) => pending.push(resolve));
  });
  const review = createDecisionReview({ dispatch: send });
  const refresh = (items, overrides = {}) => review.refreshQueue({
    guildId: "guild-1", boardId: "board-1", lineageId: "lineage-1",
    authority, requests: items, ...overrides,
  });
  return { review, refresh, calls, pending };
}

test("pins the scoped request and displayed subject through queue reorder and identical names", () => {
  const f = setup();
  const first = request();
  const sameName = request({ requestId: "request-2", subjectUserId: "user-2" });
  f.refresh([first, sameName]);
  f.review.select(first);
  f.refresh([{ ...sameName, subjectName: "Alex (renamed)" }, { ...first, subjectName: "Alex updated" }]);

  assert.deepEqual(f.review.snapshot().selected, {
    guildId: "guild-1", boardId: "board-1", lineageId: "lineage-1", modeEpoch: "mode-1",
    requestId: "request-1", subjectUserId: "user-1", subjectName: "Alex",
  });
  assert.equal(f.review.snapshot().phase, "reviewing");
});

test("confirm dispatches only the selected identity after rechecking current eligibility", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  const outcome = f.review.confirm("approve");
  assert.deepEqual(f.calls, [{
    guildId: "guild-1", boardId: "board-1", lineageId: "lineage-1", modeEpoch: "mode-1",
    requestId: "request-1", subjectUserId: "user-1", decision: "approve",
  }]);
  assert.equal(f.review.snapshot().phase, "dispatching");
  assert.equal(f.review.snapshot().authority, "moderator");
  f.pending[0]({ outcome: "confirmed", authority: "moderator" });
  assert.equal(await outcome, true);
});

test("a withdrawn request cannot be replaced by a new request from the same user", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  f.refresh([]);
  assert.equal(f.review.snapshot().phase, "idle");
  f.refresh([request({ requestId: "request-2", createdAt: 20 })]);
  assert.equal(await f.review.confirm("approve"), false);
  assert.deepEqual(f.calls, []);
});

test("a competing resolution removes the request and prevents dispatch side effects", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  f.refresh([]);
  assert.equal(await f.review.confirm("deny"), false);
  assert.deepEqual(f.calls, []);
  assert.equal(f.review.snapshot().phase, "idle");
});

test("confirmation is blocked when current authority no longer permits moderation", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  f.refresh([request()], { authority: "viewer" });
  assert.equal(await f.review.confirm("approve"), false);
  assert.deepEqual(f.calls, []);
  assert.equal(f.review.snapshot().authority, "viewer");
  assert.equal(f.review.snapshot().phase, "idle");
});

test("confirmation rechecks request eligibility even when its scoped identity is unchanged", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  f.refresh([request({ eligible: false })]);
  assert.equal(await f.review.confirm("approve"), false);
  assert.deepEqual(f.calls, []);
  assert.equal(f.review.snapshot().phase, "idle");
});

test("board and subject changes cancel the review; keyboard Escape cancels explicitly", () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  f.refresh([request()], { boardId: "board-2" });
  assert.equal(f.review.snapshot().phase, "idle");
  assert.equal(f.review.snapshot().message, "Review cancelled because the board changed.");

  f.refresh([request()]);
  f.review.select(request());
  f.refresh([request({ subjectUserId: "user-9" })]);
  assert.equal(f.review.snapshot().phase, "idle");
  assert.equal(f.review.snapshot().message, "Review cancelled because the request changed or is no longer eligible.");

  f.refresh([request()]);
  f.review.select(request());
  assert.equal(f.review.handleKeydown({ key: "Escape", preventDefault() { this.prevented = true; } }), true);
  assert.equal(f.review.snapshot().phase, "idle");
  assert.equal(f.review.snapshot().message, "Review cancelled.");
});

test("repeated activation while dispatch is pending produces one command", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  const outcome = f.review.confirm("approve");
  assert.equal(await f.review.confirm("approve"), false);
  assert.equal(await f.review.confirm("deny"), false);
  assert.equal(f.calls.length, 1);
  f.pending[0]({ outcome: "confirmed" });
  assert.equal(await outcome, true);
});

test("a late response after switching boards cannot change the new board or authority", async () => {
  const f = setup();
  f.refresh([request()]);
  f.review.select(request());
  const outcome = f.review.confirm("approve");
  f.refresh([], { boardId: "board-2", authority: "viewer" });
  f.pending[0]({ outcome: "confirmed", authority: "writer" });
  assert.equal(await outcome, false);

  assert.equal(f.review.snapshot().boardId, "board-2");
  assert.equal(f.review.snapshot().authority, "viewer");
  assert.equal(f.review.snapshot().phase, "idle");
});

test("dispatch rejection returns an accessible explanation without changing authority", async () => {
  const f = setup({ dispatch: async () => { throw new Error("offline"); } });
  f.refresh([request()]);
  f.review.select(request());
  assert.equal(await f.review.confirm("deny"), false);
  assert.equal(f.review.snapshot().authority, "moderator");
  assert.equal(f.review.snapshot().phase, "reviewing");
  assert.equal(f.review.snapshot().message, "Decision was not confirmed. Your authority has not changed.");
});
