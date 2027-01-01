import assert from "node:assert/strict";
import test from "node:test";

import { applyPageFocus, pageSwitcher } from "./accessible-board-pagination.mjs";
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

function expectPage(state, direction, measurements, { reason, targetBoardId = null, scrollTop }) {
  Object.freeze(state);
  const result = pageSwitcher(state, direction, measurements);
  assert.doesNotMatch(JSON.stringify(result), /Private title/);
  assert.equal("state" in result, false);
  assert.equal("options" in result, false);
  assert.deepEqual(result, { reason, moved: targetBoardId !== null, targetBoardId, scrollTop });

  const next = applyPageFocus(state, direction, measurements);
  if (targetBoardId === null) {
    assert.equal(next, state);
  } else {
    assert.deepEqual(next, { ...state, focusedBoardId: targetBoardId });
    assert.ok(Object.isFrozen(next));
  }
}

test("page down lands on a partially visible edge option instead of skipping it", () => {
  const ids = ["a", "wrapped", "c"];
  const measurements = layout("g1", ids, [[0, 40], [40, 125], [125, 165]]);
  expectPage(stateFor(ids), 1, measurements, { reason: "moved", targetBoardId: "wrapped", scrollTop: 25 });
});

test("page up lands on the partially visible leading option", () => {
  const ids = ["a", "b", "tall", "d"];
  const measurements = layout("g1", ids, [[0, 40], [40, 75], [75, 145], [145, 185]], 45);
  expectPage(stateFor(ids, "d"), -1, measurements, { reason: "moved", targetBoardId: "b", scrollTop: 40 });
});

test("an unusually tall target is aligned to the paging direction", () => {
  const ids = ["a", "tall", "c"];
  const bounds = [[0, 40], [40, 240], [240, 280]];
  expectPage(stateFor(ids), 1, layout("g1", ids, bounds), { reason: "moved", targetBoardId: "tall", scrollTop: 40 });
  expectPage(stateFor(ids, "c"), -1, layout("g1", ids, bounds, 180), {
    reason: "moved", targetBoardId: "tall", scrollTop: 140,
  });
});

test("page boundaries clamp to the last or first available option", () => {
  const ids = ["a", "b", "c", "d"];
  const bounds = [[0, 35], [35, 70], [70, 110], [110, 145]];
  expectPage(stateFor(ids, "c"), 1, layout("g1", ids, bounds), { reason: "moved", targetBoardId: "d", scrollTop: 45 });
  expectPage(stateFor(ids, "b"), -1, layout("g1", ids, bounds, 45), { reason: "moved", targetBoardId: "a", scrollTop: 0 });
});

test("paging past either end keeps the offset and omits titles from the report", () => {
  const ids = ["a", "b"];
  const measurements = layout("g1", ids, [[0, 60], [60, 120]], 10);
  expectPage(stateFor(ids, "a"), -1, measurements, { reason: "page-boundary", scrollTop: 10 });
  expectPage(stateFor(ids, "b"), 1, measurements, { reason: "page-boundary", scrollTop: 10 });
});

test("measurement snapshots must match a refreshed list order", () => {
  const state = replaceBoardList(stateFor(["a", "b", "c"]), {
    guildId: "g1",
    boards: boards("c", "b", "a"),
  });
  const measurements = layout("g1", ["a", "b", "c"], [[0, 30], [30, 60], [60, 90]]);
  expectPage(state, 1, measurements, { reason: "stale-measurements", scrollTop: 0 });
});

test("guild replacement rejects measurements from the previous guild, even for matching IDs", () => {
  const state = replaceBoardList(stateFor(["a", "b"]), { guildId: "g2", boards: boards("a", "b") });
  const measurements = layout("g1", ["a", "b"], [[0, 40], [40, 80]]);
  expectPage(state, 1, measurements, { reason: "stale-measurements", scrollTop: 0 });
});

test("read withdrawal returns no target or title-bearing measurement data", () => {
  const ids = ["secret-a", "secret-b"];
  const state = stateFor(ids);
  const measurements = layout("g1", ids, [[0, 40], [40, 80]], 10);
  expectPage(loseReadAccess(state), 1, measurements, { reason: "read-unavailable", scrollTop: null });
  expectPage({ ...state, readAvailable: false }, 1, measurements, { reason: "read-unavailable", scrollTop: null });
});

test("missing or malformed measurements are explicit no-ops", () => {
  const state = stateFor(["a", "b", "c"]);
  const missing = layout("g1", ["a", "b"], [[0, 40], [40, 80]]);
  const malformed = layout("g1", ["a", "b", "c"], [[0, 40], [40, 20], [60, 90]]);
  expectPage(state, 1, undefined, { reason: "missing-measurements", scrollTop: null });
  expectPage(state, 1, missing, { reason: "missing-measurements", scrollTop: 0 });
  expectPage(state, 1, malformed, { reason: "invalid-measurements", scrollTop: 0 });
});

test("malformed scroll offsets cannot be echoed even on early returns", () => {
  const ids = ["a", "b"];
  const state = stateFor(ids);
  for (const offset of [{ name: "Private title" }, "10", NaN, Infinity, -Infinity]) {
    const measurements = layout("g1", ids, [[0, 40], [40, 80]], offset);
    expectPage(state, 1, measurements, { reason: "missing-measurements", scrollTop: null });
    expectPage({ ...state, isOpen: false }, 1, measurements, { reason: "closed", scrollTop: null });
    expectPage(state, 0, measurements, { reason: "invalid-direction", scrollTop: null });
  }
});

test("a matching object in place of a board ID cannot enter the report", () => {
  const invalidId = { name: "Private title" };
  const state = stateFor(["a", "b"]);
  state.boards = [state.boards[0], { id: invalidId }];
  const measurements = layout("g1", ["a", invalidId], [[0, 40], [40, 80]]);
  expectPage(state, 1, measurements, { reason: "invalid-measurements", scrollTop: 0 });
});

test("reversed bounds cannot make Page Down scroll up", () => {
  const ids = ["a", "b"];
  const measurements = layout("g1", ids, [[100, 200], [0, 100]], 100);
  expectPage(stateFor(ids), 1, measurements, { reason: "invalid-measurements", scrollTop: 100 });
});

test("overlapping rows invalidate the entire snapshot even beyond a clipped target", () => {
  const ids = ["a", "b", "c"];
  const measurements = layout("g1", ids, [[0, 40], [40, 120], [119, 160]]);
  expectPage(stateFor(ids), 1, measurements, { reason: "invalid-measurements", scrollTop: 0 });
  expectPage(stateFor(ids, "c"), -1, measurements, { reason: "invalid-measurements", scrollTop: 0 });
});

test("gaps between rows allow paging in both directions", () => {
  const ids = ["a", "b"];
  const bounds = [[0, 40], [80, 140]];
  expectPage(stateFor(ids), 1, layout("g1", ids, bounds), { reason: "moved", targetBoardId: "b", scrollTop: 40 });
  expectPage(stateFor(ids, "b"), -1, layout("g1", ids, bounds, 40), { reason: "moved", targetBoardId: "a", scrollTop: 0 });
});

test("closed, invalid-direction and unmeasured-focus requests do not change selection", () => {
  const ids = ["a", "b"];
  const measurements = layout("g1", ids, [[0, 40], [40, 80]]);
  const closed = { ...stateFor(ids), isOpen: false };
  expectPage(closed, 1, measurements, { reason: "closed", scrollTop: 0 });
  expectPage(stateFor(ids), 0, measurements, { reason: "invalid-direction", scrollTop: 0 });
  expectPage(stateFor(ids, "outside"), 1, measurements, { reason: "focus-unmeasured", scrollTop: 0 });
  expectPage(stateFor(ids), 1, measurements, { reason: "moved", targetBoardId: "b", scrollTop: 0 });
});

test("paging changes focus only and preserves current and pending selection", () => {
  const ids = ["a", "b", "c", "d"];
  const measurements = layout("g1", ids, [[0, 40], [40, 80], [80, 120], [120, 160]]);
  for (const currentBoardId of ["b", "c"]) {
    const original = { ...stateFor(ids), currentBoardId, pendingBoardId: "d" };
    expectPage(original, 1, measurements, { reason: "moved", targetBoardId: "c", scrollTop: 20 });
  }
});
