import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyParticipantSnapshot,
  createParticipantListState,
  focusParticipant,
  projectParticipantList,
} from "./list.mjs";
import {
  createParticipantPageWindowState,
  nextParticipantPage,
  previousParticipantPage,
  projectParticipantPageWindow,
  setParticipantPageSize,
} from "./participant-page-window.mjs";

const snapshot = (boardId, participants, extra = {}) => ({
  boardId,
  readAuthorized: true,
  participants,
  ...extra,
});

const person = (identity, displayName) => ({ identity, displayName });
const project = (state) => projectParticipantList(state);

test("empty authorized and withdrawn lists have no page targets or rows", () => {
  const empty = project(applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", [])));
  const page = projectParticipantPageWindow(createParticipantPageWindowState({ pageSize: 3 }), empty);
  assert.equal(page.accessibleCount, 0);
  assert.deepEqual(page.rows, []);
  assert.equal(page.hasPreviousPage, false);
  assert.equal(page.hasNextPage, false);
  assert.equal(page.previousTarget, null);
  assert.equal(page.nextTarget, null);

  const denied = project(applyParticipantSnapshot(createParticipantListState(), {
    boardId: "board-a",
    readAuthorized: false,
    participants: [person("private-id", "Hidden")],
  }));
  const hidden = projectParticipantPageWindow(createParticipantPageWindowState(), denied);
  assert.equal(hidden.accessibleCount, 0);
  assert.deepEqual(hidden.rows, []);
  assert.equal(hidden.hasNextPage, false);
});

test("pages expose one-based absolute row positions and explicit adjacent page targets", () => {
  const list = project(applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", [
    person("a", "Ada"), person("b", "Bo"), person("c", "Cy"), person("d", "Dee"), person("e", "Eli"),
  ])));
  let state = createParticipantPageWindowState({ pageSize: 2 });
  let page = projectParticipantPageWindow(state, list);
  assert.equal(page.accessibleCount, 5);
  assert.equal(page.pageIndex, 0);
  assert.equal(page.pageSize, 2);
  assert.equal(page.hasPreviousPage, false);
  assert.equal(page.hasNextPage, true);
  assert.equal(page.previousTarget, null);
  assert.deepEqual(page.nextTarget, { startIndex: 2 });
  assert.deepEqual(page.rows.map((row) => [row.identity, row.positionInSet, row.setSize]), [
    ["a", 1, 5], ["b", 2, 5],
  ]);

  state = nextParticipantPage(state, list);
  page = projectParticipantPageWindow(state, list);
  assert.equal(page.pageIndex, 1);
  assert.deepEqual(page.previousTarget, { startIndex: 0 });
  assert.deepEqual(page.nextTarget, { startIndex: 4 });
  assert.deepEqual(page.rows.map((row) => [row.identity, row.positionInSet]), [["c", 3], ["d", 4]]);

  state = nextParticipantPage(state, list);
  page = projectParticipantPageWindow(state, list);
  assert.equal(page.hasNextPage, false);
  assert.equal(page.nextTarget, null);
  assert.deepEqual(page.previousTarget, { startIndex: 2 });
  assert.deepEqual(page.rows.map((row) => [row.identity, row.positionInSet, row.setSize]), [["e", 5, 5]]);
  assert.equal(nextParticipantPage(state, list), state);

  state = previousParticipantPage(state, list);
  assert.equal(projectParticipantPageWindow(state, list).pageIndex, 1);
  assert.equal(
    projectParticipantPageWindow(previousParticipantPage(createParticipantPageWindowState({ pageSize: 2 }), list), list).pageIndex,
    0,
  );
});

test("shrinking the page size keeps the focused identity visible", () => {
  let participants = Array.from({ length: 8 }, (_, index) => person(`id-${index + 1}`, `Guest ${index + 1}`));
  let listState = applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", participants));
  listState = focusParticipant(listState, "id-6");
  const list = project(listState);

  let pageState = createParticipantPageWindowState({ pageSize: 4 });
  pageState = nextParticipantPage(pageState, list);
  let page = projectParticipantPageWindow(pageState, list);
  assert.deepEqual(page.rows.map((row) => row.identity), ["id-5", "id-6", "id-7", "id-8"]);

  pageState = setParticipantPageSize(pageState, 2, list);
  page = projectParticipantPageWindow(pageState, list);
  assert.equal(page.pageSize, 2);
  assert.equal(page.rows.some((row) => row.identity === "id-6"), true);
  assert.deepEqual(page.rows.map((row) => row.identity), ["id-5", "id-6"]);
});

test("labels disambiguated over the full list remain unique across page boundaries", () => {
  const list = project(applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", [
    person("kai-1", "Kai"), person("kai-2", "Kai"), person("literal", "Kai (2)"), person("kai-3", "Kai"),
  ])));
  const allLabels = list.rows.map((row) => row.accessibleName);
  assert.equal(new Set(allLabels).size, 4);

  let state = createParticipantPageWindowState({ pageSize: 2 });
  const first = projectParticipantPageWindow(state, list);
  state = nextParticipantPage(state, list);
  const second = projectParticipantPageWindow(state, list);
  assert.deepEqual([...first.rows, ...second.rows].map((row) => row.accessibleName), allLabels);
  assert.equal(new Set([...first.rows, ...second.rows].map((row) => row.accessibleName)).size, 4);
});

test("departures clamp the current page and withdrawn authorization clears the window", () => {
  let listState = applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", [
    person("a", "Ada"), person("b", "Bo"), person("c", "Cy"), person("d", "Dee"), person("e", "Eli"),
  ]));
  let pageState = createParticipantPageWindowState({ pageSize: 2 });
  pageState = nextParticipantPage(nextParticipantPage(pageState, project(listState)), project(listState));
  assert.equal(projectParticipantPageWindow(pageState, project(listState)).pageIndex, 2);

  listState = applyParticipantSnapshot(listState, snapshot("board-a", [person("a", "Ada")]));
  let page = projectParticipantPageWindow(pageState, project(listState));
  assert.equal(page.accessibleCount, 1);
  assert.deepEqual(page.rows.map((row) => row.identity), ["a"]);
  assert.equal(page.hasNextPage, false);

  listState = applyParticipantSnapshot(listState, { boardId: "board-a", readAuthorized: false });
  page = projectParticipantPageWindow(pageState, project(listState));
  assert.equal(page.accessibleCount, 0);
  assert.deepEqual(page.rows, []);
  assert.equal(page.hasPreviousPage, false);
  assert.equal(page.hasNextPage, false);
});

test("a board change clears prior focus and pages the new authorized list", () => {
  let listState = applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", [
    person("old-1", "Same"), person("old-2", "Same"), person("old-3", "Same"),
  ]));
  listState = focusParticipant(listState, "old-3");
  let pageState = createParticipantPageWindowState({ pageSize: 1 });
  pageState = nextParticipantPage(nextParticipantPage(pageState, project(listState)), project(listState));
  assert.equal(projectParticipantPageWindow(pageState, project(listState)).rows[0].identity, "old-3");

  listState = applyParticipantSnapshot(listState, snapshot("board-b", [person("new", "Same")]));
  assert.equal(project(listState).focusedIdentity, null);
  const page = projectParticipantPageWindow(pageState, project(listState));
  assert.equal(page.accessibleCount, 1);
  assert.deepEqual(page.rows.map((row) => row.identity), ["new"]);
  assert.equal(page.rows[0].accessibleName, "Same");
  assert.equal(page.hasPreviousPage, false);
  assert.equal(page.hasNextPage, false);
});
