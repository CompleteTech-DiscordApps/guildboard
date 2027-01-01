import assert from "node:assert/strict";
import test from "node:test";

import { pageSwitcher } from "./accessible-board-pagination.mjs";
import { createSwitcher, loseReadAccess, openSwitcher, replaceBoardList } from "./model.mjs";

const boards = (...ids) => ids.map((id) => ({ id, name: `Private title ${id}` }));
const layout = (guildId, ids, bounds, scrollTop = 0, viewportHeight = 100) => ({
  guildId,
  scrollTop,
  viewportHeight,
  options: ids.map((id, index) => ({ id, top: bounds[index][0], bottom: bounds[index][1] })),
});
const stateFor = (ids, focusedBoardId = ids[0], guildId = "g1") => ({
  ...openSwitcher(createSwitcher({ guildId, boards: boards(...ids) })),
  focusedBoardId,
});

function expectTarget(result, id, scrollTop) {
  assert.equal(result.targetBoardId, id);
  assert.equal(result.state.focusedBoardId, id);
  assert.equal(result.scrollTop, scrollTop);
}

test("page down lands on a partially visible edge option instead of skipping it", () => {
  const state = stateFor(["a", "wrapped", "c"], "a");
  const result = pageSwitcher(state, 1, layout("g1", ["a", "wrapped", "c"], [[0, 40], [40, 125], [125, 165]]));
  expectTarget(result, "wrapped", 25);
  assert.equal(result.state.currentBoardId, null);
  assert.equal(result.state.pendingBoardId, null);
});

test("page up lands on the partially visible leading option", () => {
  const state = stateFor(["a", "b", "tall", "d"], "d");
  const result = pageSwitcher(state, -1, layout("g1", ["a", "b", "tall", "d"], [[0, 40], [40, 75], [75, 145], [145, 185]], 45));
  expectTarget(result, "b", 40);
});

test("an unusually tall target is aligned to the paging direction", () => {
  const state = stateFor(["a", "tall", "c"], "a");
  const result = pageSwitcher(state, 1, layout("g1", ["a", "tall", "c"], [[0, 40], [40, 240], [240, 280]]));
  expectTarget(result, "tall", 40);
});

test("page boundaries clamp to the last or first available option", () => {
  const ids = ["a", "b", "c", "d"];
  const bounds = [[0, 35], [35, 70], [70, 110], [110, 145]];
  expectTarget(pageSwitcher(stateFor(ids, "c"), 1, layout("g1", ids, bounds)), "d", 45);
  expectTarget(pageSwitcher(stateFor(ids, "b"), -1, layout("g1", ids, bounds, 45)), "a", 0);
});

test("measurement snapshots must match a refreshed list order", () => {
  const state = replaceBoardList(stateFor(["a", "b", "c"]), {
    guildId: "g1",
    boards: boards("c", "b", "a"),
  });
  const result = pageSwitcher(state, 1, layout("g1", ["a", "b", "c"], [[0, 30], [30, 60], [60, 90]]));
  assert.equal(result.moved, false);
  assert.equal(result.reason, "stale-measurements");
  assert.equal(result.targetBoardId, null);
  assert.equal(result.state, state);
});

test("guild replacement rejects measurements from the previous guild, even for matching IDs", () => {
  const state = replaceBoardList(stateFor(["a", "b"]), { guildId: "g2", boards: boards("a", "b") });
  const result = pageSwitcher(state, 1, layout("g1", ["a", "b"], [[0, 40], [40, 80]]));
  assert.equal(result.moved, false);
  assert.equal(result.reason, "stale-measurements");
  assert.equal(result.targetBoardId, null);
});

test("read withdrawal returns no target or title-bearing measurement data", () => {
  const state = loseReadAccess(stateFor(["secret-a", "secret-b"]));
  const result = pageSwitcher(state, 1, layout("g1", ["secret-a", "secret-b"], [[0, 40], [40, 80]]));
  assert.equal(result.reason, "read-unavailable");
  assert.equal(result.targetBoardId, null);
  assert.equal(result.state, state);
  assert.equal("options" in result, false);
  assert.equal(JSON.stringify(result).includes("Private title"), false);
});

test("missing or malformed measurements are explicit no-ops", () => {
  const state = stateFor(["a", "b", "c"]);
  const missing = pageSwitcher(state, 1, layout("g1", ["a", "b"], [[0, 40], [40, 80]]));
  assert.equal(missing.reason, "missing-measurements");
  assert.equal(missing.state, state);

  const malformed = pageSwitcher(state, 1, layout("g1", ["a", "b", "c"], [[0, 40], [40, 20], [60, 90]]));
  assert.equal(malformed.reason, "invalid-measurements");
  assert.equal(malformed.state, state);
});

test("closed, invalid-direction and unmeasured-focus requests do not change selection", () => {
  const ids = ["a", "b"];
  const measurements = layout("g1", ids, [[0, 40], [40, 80]]);
  const closed = { ...stateFor(ids), isOpen: false };
  assert.equal(pageSwitcher(closed, 1, measurements).reason, "closed");
  assert.equal(pageSwitcher(stateFor(ids), 0, measurements).reason, "invalid-direction");
  const unfocused = { ...stateFor(ids), focusedBoardId: "outside" };
  assert.equal(pageSwitcher(unfocused, 1, measurements).reason, "focus-unmeasured");
  assert.equal(pageSwitcher(stateFor(ids), 1, measurements).state.pendingBoardId, null);
});

test("paging changes focus only and preserves current and pending selection", () => {
  const original = {
    ...stateFor(["a", "b", "c", "d"], "a"),
    currentBoardId: "c",
    pendingBoardId: "d",
  };
  const result = pageSwitcher(original, 1, layout("g1", ["a", "b", "c", "d"], [[0, 40], [40, 80], [80, 120], [120, 160]]));
  assert.equal(result.state.focusedBoardId, "c");
  assert.equal(result.state.currentBoardId, "c");
  assert.equal(result.state.pendingBoardId, "d");
});
