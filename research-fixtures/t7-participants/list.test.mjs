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

test("duplicate labels stay with continuing identities across reorder, joins, and departures", () => {
  let state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("a", "Kai"), person("b", "Kai"), person("c", "Kai (2)")]),
  );
  assert.deepEqual(projectParticipantList(state).accessibleNames, ["Kai (3)", "Kai (4)", "Kai (2)"]);

  state = applyParticipantSnapshot(
    state,
    snapshot("board-a", [person("b", "Kai"), person("d", "Kai"), person("a", "Kai"), person("c", "Kai (2)")]),
  );
  assert.deepEqual(projectParticipantList(state).accessibleNames, ["Kai (4)", "Kai (5)", "Kai (3)", "Kai (2)"]);

  state = applyParticipantSnapshot(
    state,
    snapshot("board-a", [person("d", "Kai"), person("a", "Kai"), person("c", "Kai (2)")]),
  );
  assert.deepEqual(projectParticipantList(state).accessibleNames, ["Kai (5)", "Kai (3)", "Kai (2)"]);
});

for (const [kind, separator] of Object.entries({ LF: "\n", CR: "\r", CRLF: "\r\n", LS: "\u2028", PS: "\u2029" })) {
  test(`duplicate names containing ${kind} keep labels and focus by identity after reorder`, () => {
    const name = `Kai${separator}Lee`;
    const a = person("a", name);
    const b = person("b", name);
    const initial = applyParticipantSnapshot(createParticipantListState(), snapshot("board-a", [a, b]));
    const focused = focusParticipant(initial, "a");
    const rowA = { identity: "a", label: `${name} (2)`, accessibleName: `${name} (2)`, focused: true };
    const rowB = { identity: "b", label: `${name} (3)`, accessibleName: `${name} (3)`, focused: false };
    assert.deepEqual(projectParticipantList(focused).rows, [rowA, rowB]);

    const reordered = applyParticipantSnapshot(focused, snapshot("board-a", [b, a]));
    assert.deepEqual(projectParticipantList(reordered).rows, [rowB, rowA]);
  });
}

test("blank duplicate names and literal numeric suffixes reserve unambiguous labels", () => {
  const state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [
      person("blank-a", " "),
      person("literal", "Participant (2)"),
      person("blank-b", ""),
      person("literal-two", "Participant (3)"),
    ]),
  );

  assert.deepEqual(projectParticipantList(state).accessibleNames, [
    "Participant (4)", "Participant (2)", "Participant (5)", "Participant (3)",
  ]);
});

test("only an explicit true read flag accepts a replacement snapshot", () => {
  const initial = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("a", "Kai"), person("b", "Kai")]),
  );
  for (const readAuthorized of [undefined, false, 1, "true", {}]) {
    const rejected = applyParticipantSnapshot(initial, {
      boardId: "board-a",
      readAuthorized,
      participants: [person("new", "Rin")],
    });
    assert.equal(rejected.readAuthorized, false);
    assert.deepEqual(projectParticipantList(rejected).rows, []);
    assert.equal(rejected.focusedIdentity, null);
    assert.equal(rejected.labelByIdentity.size, 0);
  }
});

test("replacement snapshots keep current row order while collapse and reopen retain labels", () => {
  let state = applyParticipantSnapshot(
    createParticipantListState(),
    snapshot("board-a", [person("a", "Kai"), person("b", "Kai"), person("c", "Mina")]),
  );
  state = setParticipantListExpanded(state, false);
  state = applyParticipantSnapshot(
    state,
    snapshot("board-a", [person("b", "Kai"), person("c", "Mina"), person("a", "Kai")]),
  );
  assert.deepEqual(projectParticipantList(state).rows.map((row) => row.identity), ["b", "c", "a"]);
  assert.deepEqual(projectParticipantList(state).accessibleNames, ["Kai (3)", "Mina", "Kai (2)"]);
  state = setParticipantListExpanded(state, true);
  assert.deepEqual(projectParticipantList(state).accessibleNames, ["Kai (3)", "Mina", "Kai (2)"]);
});

test("retained labels are bounded to current participants through repeated churn", () => {
  let state = createParticipantListState();
  for (let i = 0; i < 100; i += 1) {
    state = applyParticipantSnapshot(
      state,
      snapshot("board-a", [person(`current-${i}`, "Guest"), person(`current-${i}-b`, "Guest")]),
    );
    assert.deepEqual([...state.labelByIdentity.keys()].sort(), [`current-${i}`, `current-${i}-b`].sort());
  }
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
  assert.deepEqual([...state.labelByIdentity.keys()], ["synthetic-c"]);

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
  assert.equal(state.labelByIdentity.size, 0);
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
