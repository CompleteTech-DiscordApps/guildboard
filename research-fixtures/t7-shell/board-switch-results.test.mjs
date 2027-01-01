import assert from "node:assert/strict";
import test from "node:test";
import { createBoardSwitchResults } from "./board-switch-results.mjs";

const board = (guildId, boardId, title = "Board") => ({ guildId, boardId, title });

test("a slow previous query cannot replace the current search results", () => {
  const model = createBoardSwitchResults({ currentBoard: board("guild-a", "current", "Current") });
  const slow = model.beginSearch("guild-a", "old");
  const current = model.beginSearch("guild-a", "new");

  assert.equal(model.acceptPage(slow, { items: [board("guild-a", "stale")], nextCursor: null }), false);
  assert.equal(model.snapshot().status, "loading");
  assert.equal(model.acceptPage(current, { items: [board("guild-a", "fresh")], nextCursor: null }), true);
  assert.deepEqual(model.snapshot().results.map(({ boardId }) => boardId), ["fresh"]);
  assert.equal(model.snapshot().currentBoard.boardId, "current");
});

test("continuations are accepted only for the requested page and repeated requests are blocked", () => {
  const model = createBoardSwitchResults();
  const first = model.beginSearch("guild-a", "plan");
  assert.equal(model.acceptPage(first, { items: [board("guild-a", "one")], nextCursor: "page-2" }), true);

  const second = model.requestNextPage();
  assert.equal(second.cursor, "page-2");
  assert.equal(model.requestNextPage(), null);
  assert.equal(model.acceptPage({ ...second, cursor: "wrong-page" }, { items: [board("guild-a", "wrong")], nextCursor: null }), false);
  assert.equal(model.acceptPage(second, { items: [board("guild-a", "two")], nextCursor: null }), true);
  assert.deepEqual(model.snapshot().results.map(({ boardId }) => boardId), ["one", "two"]);
  assert.equal(model.snapshot().status, "ready");
});

test("duplicate boards across pages preserve first result order by scoped identity", () => {
  const model = createBoardSwitchResults();
  const first = model.beginSearch("guild-a", "same");
  model.acceptPage(first, { items: [board("guild-a", "one", "Same title"), board("guild-a", "two", "Same title")], nextCursor: "next" });
  const next = model.requestNextPage();
  model.acceptPage(next, { items: [board("guild-a", "one", "Changed title"), board("guild-a", "three", "Same title")], nextCursor: null });

  assert.deepEqual(model.snapshot().results.map(({ boardId, title }) => [boardId, title]), [
    ["one", "Same title"], ["two", "Same title"], ["three", "Same title"],
  ]);
});

test("a guild change scopes colliding board ids and retains the displayed board", () => {
  const model = createBoardSwitchResults({ activeGuildId: "guild-a", currentBoard: board("guild-a", "shared", "Current") });
  const request = model.beginSearch("guild-b", "shared");
  model.acceptPage(request, {
    items: [board("guild-a", "shared", "Foreign collision"), board("guild-b", "shared", "Destination")],
    nextCursor: null,
  });

  assert.deepEqual(model.snapshot().results.map(({ guildId, boardId }) => [guildId, boardId]), [["guild-b", "shared"]]);
  assert.equal(model.snapshot().currentBoard.guildId, "guild-a");
  assert.equal(model.snapshot().currentBoard.title, "Current");
  assert.equal(model.switchBoard(board("guild-a", "shared")), false);
  assert.equal(model.switchBoard(board("guild-b", "shared", "Destination")), true);
  assert.equal(model.snapshot().currentBoard.title, "Destination");
});

test("identical titles remain separate results and a failed switch keeps the current board", () => {
  const model = createBoardSwitchResults({ currentBoard: board("guild-a", "current", "Planning") });
  const request = model.beginSearch("guild-a", "planning");
  model.acceptPage(request, { items: [board("guild-a", "north", "Planning"), board("guild-a", "south", "Planning")], nextCursor: null });

  assert.equal(model.snapshot().results.length, 2);
  assert.equal(model.switchBoard(board("guild-a", "missing", "Planning")), false);
  assert.equal(model.snapshot().currentBoard.boardId, "current");
});

test("empty results, retryable failures, retries, and unavailable access are distinct", () => {
  const model = createBoardSwitchResults({ currentBoard: board("guild-a", "current") });
  const empty = model.beginSearch("guild-a", "nothing");
  assert.equal(model.snapshot().status, "loading");
  model.acceptPage(empty, { items: [], nextCursor: null });
  assert.equal(model.snapshot().status, "no-results");

  const failed = model.beginSearch("guild-a", "again");
  model.failPage(failed, "offline");
  assert.equal(model.snapshot().status, "retryable-failure");
  assert.equal(model.snapshot().failure.message, "offline");
  const retry = model.retry();
  assert.equal(retry.query, "again");
  assert.equal(model.snapshot().status, "loading");
  model.acceptPage(retry, { items: [board("guild-a", "found")], nextCursor: null });

  const pending = model.beginSearch("guild-a", "restricted");
  assert.equal(model.withdrawAccess("guild-a"), true);
  assert.equal(model.snapshot().status, "unavailable");
  assert.equal(model.snapshot().results.length, 0);
  assert.equal(model.snapshot().currentBoard.boardId, "current");
  assert.equal(model.acceptPage(pending, { items: [board("guild-a", "late")], nextCursor: null }), false);
});

test("a failed continuation can be retried once and does not duplicate accepted items", () => {
  const model = createBoardSwitchResults();
  const first = model.beginSearch("guild-a", "boards");
  model.acceptPage(first, { items: [board("guild-a", "one")], nextCursor: "page-2" });
  const second = model.requestNextPage();
  model.failPage(second, "temporary failure");
  const retry = model.retry();

  assert.equal(retry.cursor, "page-2");
  assert.equal(model.acceptPage(second, { items: [board("guild-a", "late")], nextCursor: null }), false);
  assert.equal(model.acceptPage(retry, { items: [board("guild-a", "two")], nextCursor: null }), true);
  assert.deepEqual(model.snapshot().results.map(({ boardId }) => boardId), ["one", "two"]);
});
