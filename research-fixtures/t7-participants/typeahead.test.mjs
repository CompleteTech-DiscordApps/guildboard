import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyParticipantSnapshot,
  createParticipantListState,
  projectParticipantList,
  setParticipantListExpanded,
} from "./list.mjs";
import {
  createParticipantTypeaheadState,
  navigateParticipantTypeahead,
} from "./typeahead.mjs";

const snapshot = (boardId, participants, extra = {}) => ({
  boardId,
  readAuthorized: true,
  participants,
  ...extra,
});
const person = (identity, displayName) => ({ identity, displayName });
const key = (value, extra = {}) => ({ key: value, ...extra });

function expandedView(boardId, participants, focusedIdentity = null) {
  let state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot(boardId, participants),
  );
  state = setParticipantListExpanded(state, true);
  if (focusedIdentity) state = { ...state, focusedIdentity };
  return projectParticipantList(state);
}

function navigate(state, view, value, now, contextKey, event = {}) {
  return navigateParticipantTypeahead(state, view, key(value, event), { now, contextKey });
}

test("prefix navigation follows projected labels and focuses by stable identity", () => {
  const view = expandedView("board-a", [person("id-1", "Ada"), person("id-2", "Bea")]);
  const result = navigate(createParticipantTypeaheadState(), view, "b", 10, "guild-a/board-a");

  assert.equal(result.focusIdentity, "id-2");
  assert.deepEqual(result.state, {
    buffer: "b",
    lastAt: 10,
    contextKey: "guild-a/board-a",
    focusedIdentity: "id-2",
  });
  assert.equal(Object.hasOwn(result, "diagnostics"), false);
});

test("repeated letters cycle, prefixes wrap around, and supplied time expires the buffer", () => {
  const view = expandedView("board-a", [
    person("id-a", "Ada"),
    person("id-b", "Abe"),
    person("id-c", "Bea"),
  ]);
  let state = createParticipantTypeaheadState();
  let result = navigate(state, view, "a", 1, "ctx");
  assert.equal(result.focusIdentity, "id-a");
  state = result.state;

  result = navigate(state, view, "a", 2, "ctx", { target: { tagName: "BUTTON" } });
  assert.equal(result.state.buffer, "a");
  assert.equal(result.focusIdentity, "id-b");
  state = result.state;

  result = navigate(state, view, "a", 3, "ctx");
  assert.equal(result.focusIdentity, "id-a");
  state = result.state;

  result = navigate(state, view, "b", 800, "ctx");
  assert.equal(result.state.buffer, "b");
  assert.equal(result.focusIdentity, "id-c");
});

test("duplicate display names use distinct projected labels", () => {
  const view = expandedView("board-a", [
    person("private-1", "Kai"),
    person("private-2", "Kai"),
  ]);
  const result = navigate(createParticipantTypeaheadState(), view, "k", 1, "ctx");
  assert.equal(result.focusIdentity, "private-1");

  const second = navigate(result.state, view, "k", 2, "ctx");
  assert.equal(second.focusIdentity, "private-2");
});

test("non-ASCII labels match normalized Unicode prefixes", () => {
  const view = expandedView("board-a", [person("id-1", "Élodie"), person("id-2", "東京")]);
  const result = navigate(createParticipantTypeaheadState(), view, "é", 1, "ctx");
  assert.equal(result.focusIdentity, "id-1");
  const japanese = navigate(result.state, view, "東", 800, "ctx");
  assert.equal(japanese.focusIdentity, "id-2");
});

test("no match leaves focus untouched while retaining a bounded prefix", () => {
  const view = expandedView("board-a", [person("id-1", "Ada")], "id-1");
  const result = navigate(createParticipantTypeaheadState(), view, "z", 1, "ctx");
  assert.equal(Object.hasOwn(result, "focusIdentity"), false);
  assert.equal(result.state.buffer, "z");
});

test("the accumulated prefix has a fixed upper bound", () => {
  const view = expandedView("board-a", [person("id-1", "Ada")]);
  let state = createParticipantTypeaheadState();
  for (let index = 0; index < 80; index += 1) {
    const character = String.fromCharCode(97 + (index % 26));
    state = navigate(state, view, character, index + 1, "ctx").state;
  }
  assert.equal(Array.from(state.buffer).length, 64);
});

test("composition, modified shortcuts, and editable targets are ignored", () => {
  const view = expandedView("board-a", [person("id-1", "Ada")]);
  const initial = createParticipantTypeaheadState();
  for (const event of [
    { isComposing: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { target: { tagName: "INPUT" } },
    { target: { tagName: "TEXTAREA" } },
    { target: { tagName: "SELECT" } },
    { target: { isContentEditable: true } },
    { target: { role: "textbox" } },
  ]) {
    const result = navigate(initial, view, "a", 1, "ctx", event);
    assert.deepEqual(result.state, {
      buffer: "",
      lastAt: null,
      contextKey: "ctx",
      focusedIdentity: null,
    });
    assert.equal(Object.hasOwn(result, "focusIdentity"), false);
  }
});

test("collapse, board change, and lost access clear buffered input", () => {
  const expanded = expandedView("board-a", [person("id-1", "Ada")]);
  const started = navigate(createParticipantTypeaheadState(), expanded, "a", 1, "guild/board-a");
  const collapsed = { ...expanded, expanded: false };
  const afterCollapse = navigate(started.state, collapsed, "b", 2, "guild/board-a");
  assert.equal(afterCollapse.state.buffer, "");

  const boardB = expandedView("board-b", [person("id-2", "Bea")]);
  const afterSwitch = navigate(started.state, boardB, "b", 2, "guild/board-b");
  assert.equal(afterSwitch.state.buffer, "b");
  assert.equal(afterSwitch.focusIdentity, "id-2");

  const denied = projectParticipantList(
    applyParticipantSnapshot(createParticipantListState(), { boardId: "board-a", readAuthorized: false }),
  );
  const afterLoss = navigate(started.state, denied, "b", 2, "guild/board-a");
  assert.equal(afterLoss.state.buffer, "");
});

test("a departing focused participant is skipped and focus follows the next match", () => {
  let list = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("id-a", "Ari"), person("id-b", "Abe")]),
  );
  list = setParticipantListExpanded(list, true);
  list = { ...list, focusedIdentity: "id-b" };
  list = applyParticipantSnapshot(list, snapshot("board-a", [person("id-a", "Ari")]));
  const afterDeparture = projectParticipantList(list);
  assert.equal(afterDeparture.focusedIdentity, null);
  const next = navigate(createParticipantTypeaheadState(), afterDeparture, "a", 2, "ctx");
  assert.equal(next.focusIdentity, "id-a");
});

test("identical participant identities in different access contexts do not share buffered text", () => {
  const contextA = expandedView("shared-board-id", [person("same-id", "Alix")]);
  const contextB = expandedView("shared-board-id", [person("same-id", "Bea")]);
  const started = navigate(
    createParticipantTypeaheadState(),
    contextA,
    "a",
    1,
    "guild-a/shared-board-id",
  );
  const switched = navigate(
    started.state,
    contextB,
    "b",
    2,
    "guild-b/shared-board-id",
  );

  assert.equal(switched.state.buffer, "b");
  assert.equal(switched.focusIdentity, "same-id");
});

