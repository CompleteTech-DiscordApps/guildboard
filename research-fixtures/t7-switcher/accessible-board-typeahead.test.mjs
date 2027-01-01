import assert from "node:assert/strict";
import test from "node:test";

import {
  cancelSelection,
  createSwitcher,
  openSwitcher,
  replaceBoardList,
  loseReadAccess,
} from "./model.mjs";
import { createTypeahead, typeaheadKey } from "./accessible-board-typeahead.mjs";

const boards = (...items) => items.map(([id, name]) => ({ id, name }));
const makeOpen = (items, options = {}) => openSwitcher(createSwitcher({ guildId: "guild-1", boards: items, ...options }));
const press = (controller, switcher, key, elapsedMs, modifiers = {}) =>
  typeaheadKey(controller, switcher, { key, elapsedMs, ...modifiers });

test("duplicate names cycle by focused identity without changing selection", () => {
  const items = boards(["one", "Shared"], ["two", "Shared"], ["three", "Shared"]);
  let controller = createTypeahead();
  let switcher = makeOpen(items, { currentBoardId: "one" });
  ({ controller, switcher } = press(controller, switcher, "s", 10));
  assert.equal(switcher.focusedBoardId, "two");
  ({ controller, switcher } = press(controller, switcher, "s", 20));
  assert.equal(switcher.focusedBoardId, "three");
  ({ controller, switcher } = press(controller, switcher, "s", 30));
  assert.equal(switcher.focusedBoardId, "one");
  assert.equal(switcher.pendingBoardId, null);
  assert.equal(switcher.currentBoardId, "one");
});

test("matching is case insensitive and normalizes composed and decomposed Unicode", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["plain", "Else"], ["accent", "Éclair"]));
  ({ controller, switcher } = press(controller, switcher, "e", 0));
  ({ controller, switcher } = press(controller, switcher, "\u0301", 1));
  assert.equal(switcher.focusedBoardId, "accent");
});

test("repeated characters cycle matching names rather than extending the query", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["a", "Apple"], ["b", "Apricot"], ["c", "Banana"]));
  ({ controller, switcher } = press(controller, switcher, "a", 5));
  assert.equal(switcher.focusedBoardId, "b");
  ({ controller, switcher } = press(controller, switcher, "a", 6));
  assert.equal(switcher.focusedBoardId, "a");
  assert.equal(controller.buffer, "aa");
});

test("repeated prefix characters remain in the query when typing continues", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["start", "Start"], ["aardvark", "Aardvark"], ["arch", "Arch"]));
  for (const [key, time] of [["a", 1], ["a", 2], ["r", 3]]) {
    ({ controller, switcher } = press(controller, switcher, key, time));
  }
  assert.equal(controller.buffer, "aar");
  assert.equal(switcher.focusedBoardId, "aardvark");

  controller = createTypeahead();
  switcher = makeOpen(boards(["start", "Start"], ["llm", "LLM notes"], ["maps", "Maps"]));
  for (const [key, time] of [["l", 1], ["l", 2], ["m", 3]]) {
    ({ controller, switcher } = press(controller, switcher, key, time));
  }
  assert.equal(controller.buffer, "llm");
  assert.equal(switcher.focusedBoardId, "llm");
});

test("extending a query keeps focus on the current matching board", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["start", "Start"], ["design", "Design"], ["dev", "Dev"]));
  ({ controller, switcher } = press(controller, switcher, "d", 1));
  assert.equal(switcher.focusedBoardId, "design");
  ({ controller, switcher } = press(controller, switcher, "e", 2));
  assert.equal(switcher.focusedBoardId, "design");

  controller = createTypeahead();
  switcher = makeOpen(boards(["start", "Start"], ["alpha", "Alpha"], ["alpine", "Alpine"]));
  ({ controller, switcher } = press(controller, switcher, "a", 1));
  assert.equal(switcher.focusedBoardId, "alpha");
  ({ controller, switcher } = press(controller, switcher, "l", 2));
  assert.equal(switcher.focusedBoardId, "alpha");
});

test("elapsed lifetime expires at the configured boundary", () => {
  let controller = createTypeahead({ bufferLifetimeMs: 100 });
  let switcher = makeOpen(boards(["a", "Alpha"], ["b", "Alpine"], ["c", "Charlie"]));
  ({ controller, switcher } = press(controller, switcher, "a", 10));
  ({ controller, switcher } = press(controller, switcher, "l", 109));
  assert.equal(controller.buffer, "al");
  ({ controller, switcher } = press(controller, switcher, "c", 110));
  assert.equal(controller.buffer, "c");
  assert.equal(switcher.focusedBoardId, "c");
});

test("search uses a replacement list and preserves its focused ID through reorder", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["start", "Start"], ["focused", "Other"], ["tail", "Target"]));
  ({ controller, switcher } = press(controller, switcher, "t", 1));
  assert.equal(switcher.focusedBoardId, "tail");
  switcher = replaceBoardList(switcher, {
    guildId: "guild-1",
    boards: boards(["tail", "Target revised"], ["focused", "Thing"], ["start", "Start"]),
  });
  assert.equal(switcher.focusedBoardId, "tail");
  ({ controller, switcher } = press(controller, switcher, "t", 2));
  assert.equal(switcher.focusedBoardId, "focused");
});

test("no match does not move focus or activate a board", () => {
  let controller = createTypeahead();
  const switcher = makeOpen(boards(["a", "Alpha"], ["b", "Beta"]), { currentBoardId: "a" });
  const result = press(controller, switcher, "z", 1);
  assert.equal(result.switcher.focusedBoardId, "a");
  assert.equal(result.switcher.pendingBoardId, null);
  assert.equal(result.switcher.currentBoardId, "a");
  assert.equal(result.controller.buffer, "z");
});

test("composition and modified shortcuts are ignored", () => {
  const controller = createTypeahead();
  const switcher = makeOpen(boards(["a", "Alpha"], ["b", "Beta"]));
  for (const modifiers of [{ isComposing: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    const result = press(controller, switcher, "b", 1, modifiers);
    assert.equal(result.controller.buffer, "");
    assert.equal(result.switcher.focusedBoardId, "a");
    assert.equal(result.handled, false);
  }
});

test("cancel, guild change, close and read loss reset the search buffer", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["a", "Alpha"], ["b", "Beta"]));
  ({ controller, switcher } = press(controller, switcher, "b", 1));
  switcher = cancelSelection(switcher);
  ({ controller, switcher } = press(controller, switcher, "a", 2));
  assert.equal(controller.buffer, "");

  switcher = makeOpen(boards(["a", "Alpha"]));
  ({ controller, switcher } = press(controller, switcher, "a", 3));
  switcher = replaceBoardList(switcher, { guildId: "guild-2", boards: boards(["x", "Xray"])});
  ({ controller, switcher } = press(controller, switcher, "x", 4));
  assert.equal(controller.buffer, "x");
  assert.equal(controller.guildId, "guild-2");

  switcher = loseReadAccess(switcher);
  ({ controller, switcher } = press(controller, switcher, "x", 5));
  assert.equal(controller.buffer, "");
  assert.equal(controller.guildId, null);
});

test("typing with an existing pending selection leaves pending and confirmed IDs intact", () => {
  let controller = createTypeahead();
  let switcher = makeOpen(boards(["a", "Alpha"], ["b", "Beta"]), { currentBoardId: "a" });
  switcher = { ...switcher, pendingBoardId: "b" };
  const result = press(controller, switcher, "a", 1);
  assert.equal(result.switcher.pendingBoardId, "b");
  assert.equal(result.switcher.currentBoardId, "a");
});
