import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyParticipantSnapshot,
  createParticipantListState,
  focusParticipant,
  projectParticipantList,
  setParticipantListExpanded,
} from "./list.mjs";

const snapshot = (boardId, participants, extra = {}) => ({
  boardId,
  readAuthorized: true,
  participants,
  ...extra,
});

const person = (identity, displayName, extra = {}) => ({ identity, displayName, ...extra });

test("empty and single-participant snapshots expose a named list and compact count", () => {
  const empty = applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", []));
  assert.deepEqual(projectParticipantList(empty), {
    visible: true,
    expanded: false,
    count: 0,
    compactCount: "0 participants",
    rows: [],
    accessibleNames: [],
    focusedIdentity: null,
  });

  const one = applyParticipantSnapshot(empty, snapshot("board-a", [person("synthetic-1", "Rin")]));
  const view = projectParticipantList(one);
  assert.equal(view.compactCount, "1 participant");
  assert.deepEqual(view.accessibleNames, ["Rin"]);
  assert.deepEqual(view.rows, [
    { identity: "synthetic-1", label: "Rin", accessibleName: "Rin", focused: false },
  ]);
});

test("large and repeated snapshots are ordered, idempotent, and deduplicate stable identities", () => {
  const participants = Array.from({ length: 512 }, (_, i) => person(`synthetic-${i}`, `Guest ${i}`));
  const state = applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", participants));
  const repeated = applyParticipantSnapshot(state, snapshot("board-a", [...participants, participants[0]]));

  assert.equal(projectParticipantList(repeated).count, 512);
  assert.deepEqual(projectParticipantList(repeated).rows, projectParticipantList(state).rows);
  assert.equal(projectParticipantList(repeated).rows[511].label, "Guest 511");
});

test("focus follows the stable synthetic identity through reorder and clears on departure", () => {
  let state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("synthetic-a", "Ada"), person("synthetic-b", "Bo")]),
  );
  state = focusParticipant(state, "synthetic-b");
  state = applyParticipantSnapshot(
    state,
    snapshot("board-a", [person("synthetic-b", "Bo"), person("synthetic-a", "Ada")]),
  );
  assert.equal(projectParticipantList(state).rows[0].focused, true);

  state = applyParticipantSnapshot(state, snapshot("board-a", [person("synthetic-a", "Ada")]));
  assert.equal(projectParticipantList(state).focusedIdentity, null);
  assert.equal(projectParticipantList(state).rows.some((row) => row.focused), false);
});

test("duplicate display labels get distinct accessible names without exposing private IDs", () => {
  const state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [
      person("private-user-91", "Kai"),
      person("private-user-42", "Kai"),
      person("private-user-7", "Kai (2)"),
    ]),
  );
  const view = projectParticipantList(state);

  assert.deepEqual(view.accessibleNames, ["Kai (3)", "Kai (4)", "Kai (2)"]);
  assert.equal(view.rows.some((row) => /private-user/.test(row.accessibleName)), false);
});

test("pointer movement is ignored by presentation and cannot produce an announcement", () => {
  const base = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("synthetic-a", "Ada", { pointer: { x: 1, y: 2 } })]),
  );
  const moved = applyParticipantSnapshot(
    base,
    snapshot("board-a", [person("synthetic-a", "Ada", { pointer: { x: 900, y: 300 } })]),
  );

  assert.deepEqual(projectParticipantList(moved), projectParticipantList(base));
  assert.equal(Object.hasOwn(projectParticipantList(moved), "announcement"), false);
});

test("read withdrawal clears rows and accessible names, including while expanded on a board change", () => {
  let state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("synthetic-a", "Ada"), person("synthetic-b", "Bo")]),
  );
  state = setParticipantListExpanded(state, true);
  state = focusParticipant(state, "synthetic-a");

  state = applyParticipantSnapshot(state, snapshot("board-b", [person("synthetic-c", "Cy")]));
  assert.deepEqual(projectParticipantList(state).rows.map((row) => row.accessibleName), ["Cy"]);
  assert.equal(projectParticipantList(state).focusedIdentity, null);
  assert.equal(projectParticipantList(state).expanded, true);

  state = applyParticipantSnapshot(state, { boardId: "board-b", readAuthorized: false });
  assert.deepEqual(projectParticipantList(state), {
    visible: false,
    expanded: true,
    count: 0,
    compactCount: "0 participants",
    rows: [],
    accessibleNames: [],
    focusedIdentity: null,
  });
});

test("a withdrawn or departed participant cannot be focused", () => {
  const state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("synthetic-a", "Ada")]),
  );
  const unchanged = focusParticipant(state, "synthetic-missing");
  assert.equal(unchanged, state);

  const withdrawn = applyParticipantSnapshot(state, { boardId: "board-a", readAuthorized: false });
  assert.equal(focusParticipant(withdrawn, "synthetic-a"), withdrawn);
});
