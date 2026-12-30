import assert from "node:assert/strict";
import test from "node:test";

import {
  activateFocused,
  activatePointer,
  cancelSelection,
  confirmSelection,
  createSwitcher,
  focusFirst,
  focusLast,
  loseReadAccess,
  moveFocus,
  openSwitcher,
  replaceBoardList,
} from "./model.mjs";

const boards = (...items) => items.map(([id, name]) => ({ id, name }));
const boardList = boards(["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]);

function opened(options = {}) {
  return openSwitcher(createSwitcher({ guildId: "guild-1", boards: boardList, ...options }));
}

test("opening focuses the confirmed current board, or the first visible option", () => {
  const current = opened({ currentBoardId: "b" });
  assert.equal(current.isOpen, true);
  assert.equal(current.focusedBoardId, "b");
  assert.equal(current.currentBoardId, "b");
  assert.equal(current.pendingBoardId, null);

  const noCurrent = opened();
  assert.equal(noCurrent.focusedBoardId, "a");
  assert.equal(noCurrent.currentBoardId, null);
});

test("Arrow navigation wraps, while Home and End focus list boundaries", () => {
  let state = opened({ currentBoardId: "b" });
  state = moveFocus(state, 1);
  assert.equal(state.focusedBoardId, "c");
  state = moveFocus(state, 1);
  assert.equal(state.focusedBoardId, "a");
  state = moveFocus(state, -1);
  assert.equal(state.focusedBoardId, "c");
  assert.equal(focusFirst(state).focusedBoardId, "a");
  assert.equal(focusLast(state).focusedBoardId, "c");
  assert.equal(state.currentBoardId, "b", "navigation does not change the confirmed board");
});

test("cancel closes and clears a pending target without changing the current board", () => {
  const pending = activateFocused(moveFocus(opened({ currentBoardId: "a" }), 1));
  assert.equal(pending.pendingBoardId, "b");
  const canceled = cancelSelection(pending);
  assert.equal(canceled.isOpen, false);
  assert.equal(canceled.pendingBoardId, null);
  assert.equal(canceled.currentBoardId, "a");
});

test("keyboard and single-pointer activation both create pending selection only", () => {
  const keyboard = activateFocused(moveFocus(opened({ currentBoardId: "a" }), 1));
  assert.equal(keyboard.pendingBoardId, "b");
  assert.equal(keyboard.currentBoardId, "a");
  assert.equal(keyboard.isOpen, false);

  const pointer = activatePointer(opened({ currentBoardId: "a" }), "c");
  assert.equal(pointer.pendingBoardId, "c");
  assert.equal(pointer.currentBoardId, "a");
  assert.equal(pointer.isOpen, false);
});

test("confirmation changes current only for the visible matching pending option", () => {
  const pending = activatePointer(opened({ currentBoardId: "a" }), "b");
  assert.equal(confirmSelection(pending, "c").currentBoardId, "a");
  assert.equal(confirmSelection(pending, "b").currentBoardId, "b");
  assert.equal(confirmSelection(pending, "b").pendingBoardId, null);
});

test("reordering keeps focus by stable ID, even when display names duplicate", () => {
  const duplicateNames = boards(["first", "Shared"], ["focused", "Shared"], ["last", "Shared"]);
  let state = openSwitcher(createSwitcher({ guildId: "guild-1", boards: duplicateNames }));
  state = moveFocus(state, 1);
  assert.equal(state.focusedBoardId, "focused");
  state = replaceBoardList(state, {
    guildId: "guild-1",
    boards: boards(["last", "Shared"], ["focused", "Shared"], ["first", "Shared"]),
  });
  assert.equal(state.focusedBoardId, "focused");
});

test("when focused option disappears, focus moves to its old slot, clamped to the end", () => {
  let state = moveFocus(opened(), 1); // b, old index 1
  state = replaceBoardList(state, { guildId: "guild-1", boards: boards(["a", "Alpha"], ["c", "Gamma"]) });
  assert.equal(state.focusedBoardId, "c");

  state = moveFocus(opened(), 2); // c, old index 2
  state = replaceBoardList(state, { guildId: "guild-1", boards: boards(["a", "Alpha"], ["b", "Beta"]) });
  assert.equal(state.focusedBoardId, "b");
});

test("empty results leave no focus and navigation or activation is safe", () => {
  let state = openSwitcher(createSwitcher({ guildId: "guild-1", boards: [] }));
  assert.equal(state.focusedBoardId, null);
  assert.equal(moveFocus(state, 1).focusedBoardId, null);
  assert.equal(focusFirst(state).focusedBoardId, null);
  assert.equal(focusLast(state).focusedBoardId, null);
  assert.equal(activateFocused(state).pendingBoardId, null);
  assert.equal(activatePointer(state, "missing").pendingBoardId, null);
  assert.equal(replaceBoardList(state, { guildId: "guild-1", boards: [] }).focusedBoardId, null);
});

test("removing a pending option prevents a delayed confirmation from switching boards", () => {
  const pending = activatePointer(opened({ currentBoardId: "a" }), "b");
  const replacement = replaceBoardList(pending, {
    guildId: "guild-1",
    boards: boards(["a", "Alpha"], ["c", "Gamma"]),
  });
  assert.equal(replacement.pendingBoardId, null);
  const delayed = confirmSelection(replacement, "b");
  assert.equal(delayed.currentBoardId, "a");
  assert.equal(delayed.pendingBoardId, null);
});

test("replacing the list across guilds drops the prior confirmed and pending scope", () => {
  const pending = activatePointer(opened({ currentBoardId: "a" }), "b");
  const switched = replaceBoardList(pending, {
    guildId: "guild-2",
    boards: boards(["a", "Other Alpha"], ["z", "Other Zeta"]),
  });
  assert.equal(switched.guildId, "guild-2");
  assert.equal(switched.currentBoardId, null);
  assert.equal(switched.pendingBoardId, null);
  assert.equal(switched.focusedBoardId, null, "closed switcher has no keyboard focus");
  assert.equal(confirmSelection(switched, "b").currentBoardId, null);
});

test("read loss withdraws visible labels and identifiers", () => {
  const state = activatePointer(opened({ currentBoardId: "a" }), "b");
  const withdrawn = loseReadAccess(state);
  assert.deepEqual(withdrawn.boards, []);
  assert.equal(withdrawn.focusedBoardId, null);
  assert.equal(withdrawn.currentBoardId, null);
  assert.equal(withdrawn.pendingBoardId, null);
  assert.equal(withdrawn.isOpen, false);
  assert.equal(confirmSelection(withdrawn, "b").currentBoardId, null);
});

for (const guildId of ["guild-1", "guild-2"]) {
  test(`late refresh for ${guildId} cannot restore withdrawn metadata or focus`, () => {
    let state = loseReadAccess(activatePointer(opened({ currentBoardId: "a" }), "b"));
    state = openSwitcher(state);
    state = replaceBoardList(state, { guildId, boards: boardList });
    state = focusLast(focusFirst(openSwitcher(state)));
    state = moveFocus(state, 1);
    state = activatePointer(state, "a");
    state = confirmSelection(state, "a");
    assert.equal(state.readAvailable, false);
    assert.deepEqual(state.boards, []);
    assert.equal(state.focusedBoardId, null);
    assert.equal(state.currentBoardId, null);
    assert.equal(state.pendingBoardId, null);
  });
}

test("a fresh switcher can be created after read access is restored", () => {
  const withdrawn = loseReadAccess(opened());
  assert.equal(withdrawn.readAvailable, false);
  const fresh = openSwitcher(createSwitcher({ guildId: "guild-2", boards: boardList }));
  assert.equal(fresh.readAvailable, true);
  assert.deepEqual(fresh.boards, boardList);
  assert.equal(fresh.focusedBoardId, "a");
});

test("large lists navigate and preserve focused identity through reorder", () => {
  const large = Array.from({ length: 5000 }, (_, index) => ({ id: `board-${index}`, name: `Board ${index}` }));
  let state = openSwitcher(createSwitcher({ guildId: "guild-1", boards: large }));
  state = moveFocus(state, 4097);
  assert.equal(state.focusedBoardId, "board-4097");
  const reordered = [...large.slice(100), ...large.slice(0, 100)];
  state = replaceBoardList(state, { guildId: "guild-1", boards: reordered });
  assert.equal(state.focusedBoardId, "board-4097");
  assert.equal(focusLast(state).focusedBoardId, "board-99");
});
