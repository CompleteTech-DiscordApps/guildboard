import assert from "node:assert/strict";
import test from "node:test";
import { createOutlineRelationWalk } from "./outline-relation-walk.mjs";

const row = (id, label) => ({ id, label, readable: true, boardId: "board" });
const edge = (id, sourceId, destinationId, meaning) => ({
  id, sourceId, destinationId, meaning, readable: true, boardId: "board",
});
const snapshot = (changes = {}) => ({
  authorized: true, guildId: "guild", boardId: "board", lineageId: "line",
  rows: [row("a", "Start"), row("b", "Review"), row("c", "Review")],
  relations: [
    edge("first", "a", "b", "requests approval"),
    edge("second", "a", "b", "sends notes"),
    edge("third", "a", "c", "requests approval"),
    edge("reply", "b", "a", "returns edits"),
  ],
  ...changes,
});
const unavailable = { status: "unavailable" };

test("lists authored meaning and named endpoints in supplied order despite duplicate names", () => {
  const walk = createOutlineRelationWalk();
  const board = snapshot();
  const before = structuredClone(board);
  const start = walk.start(board, "a");
  assert.deepEqual(start.row, { id: "a", label: "Start", position: 1 });
  assert.deepEqual(start.incoming, [{
    status: "ready", direction: "incoming", relationId: "reply", meaning: "returns edits",
    endpoint: { id: "b", label: "Review", position: 2 },
  }]);
  assert.deepEqual(start.outgoing.map(({ relationId, direction, meaning, endpoint }) =>
    [relationId, direction, meaning, endpoint]), [
    ["first", "outgoing", "requests approval", { id: "b", label: "Review", position: 2 }],
    ["second", "outgoing", "sends notes", { id: "b", label: "Review", position: 2 }],
    ["third", "outgoing", "requests approval", { id: "c", label: "Review", position: 3 }],
  ]);
  assert.equal(walk.visit(board, start.outgoing[2]).row.id, "c");
  assert.deepEqual(board, before);
});

test("Back restores the exact parallel relation across reorder and refreshes names and meaning", () => {
  const walk = createOutlineRelationWalk();
  const board = snapshot();
  const choice = walk.start(board, "a").outgoing[1];
  assert.equal(walk.visit(board, choice).row.id, "b");
  choice.relationId = "first";
  const changed = snapshot({
    rows: [row("b", "Team"), row("a", "Draft")],
    relations: [edge("second", "a", "b", "shares text"), board.relations[0]],
  });
  const back = walk.back(changed);
  assert.deepEqual(back.focus, { kind: "relation", rowId: "a", direction: "outgoing", relationId: "second" });
  assert.deepEqual(back.row, { id: "a", label: "Draft", position: 2 });
  assert.equal(back.outgoing[0].endpoint.label, "Team");
  assert.equal(back.outgoing[0].meaning, "shares text");
  assert.equal(back.canReturn, false);
});

test("refresh keeps the restored parallel control through edits and reordering", () => {
  const board = snapshot();
  const walk = createOutlineRelationWalk();
  walk.visit(board, walk.start(board, "a").outgoing[1]);
  const focus = { kind: "relation", rowId: "a", direction: "outgoing", relationId: "second" };
  assert.deepEqual(walk.back(board).focus, focus);
  assert.deepEqual(walk.list(board).focus, focus);
  const edited = snapshot();
  edited.rows[2].label = "Unrelated edit";
  assert.deepEqual(walk.list(edited).focus, focus);
  edited.rows.reverse();
  edited.relations = [edge("second", "a", "b", "revised"), board.relations[0]];
  const refreshed = walk.list(edited);
  assert.deepEqual(refreshed.focus, focus);
  assert.equal(refreshed.row.position, 3);
  assert.equal(refreshed.outgoing[0].meaning, "revised");
  assert.equal(refreshed.canReturn, false);
});

test("a removed or retargeted control cannot reclaim focus after fallback to its row", () => {
  const board = snapshot();
  for (const changed of [
    snapshot({ relations: [board.relations[0]] }),
    snapshot({ relations: [edge("second", "a", "c")] }),
    snapshot({ relations: [edge("second", "b", "a")] }),
    snapshot({ relations: [{ ...board.relations[1], readable: false }] }),
    snapshot({ rows: [row("a", "Start"), row("c", "Review")] }),
  ]) {
    const walk = createOutlineRelationWalk();
    walk.visit(board, walk.start(board, "a").outgoing[1]);
    const back = walk.back(board);
    assert.deepEqual(walk.list(board).focus, back.focus);
    assert.deepEqual(walk.list(changed).focus, { kind: "row", rowId: "a" });
    assert.deepEqual(walk.list(board).focus, { kind: "row", rowId: "a" });
  }
});

test("even refused navigation rechecks whether the restored control still exists", () => {
  const board = snapshot();
  const removed = snapshot({ relations: [] });
  for (const action of ["visit", "back"]) {
    const walk = createOutlineRelationWalk();
    const choice = walk.start(board, "a").outgoing[1];
    walk.visit(board, choice);
    const back = walk.back(board);
    assert.deepEqual(walk[action](board, unavailable), unavailable);
    assert.deepEqual(walk.list(board).focus, back.focus);
    assert.deepEqual(walk[action](removed, choice), unavailable);
    assert.deepEqual(walk.list(board).focus, { kind: "row", rowId: "a" });
  }
});

for (const action of ["visit", "back"]) {
  test(`a refused ${action} withdraws a missing row even if it later reappears`, () => {
    const board = snapshot();
    const removed = snapshot({ rows: board.rows.slice(1), relations: [] });
    const walk = createOutlineRelationWalk();
    const choice = walk.start(board, "a").outgoing[1];
    walk.visit(board, choice);
    walk.back(board);

    assert.deepEqual(walk[action](removed, choice), { status: "unavailable", focus: { kind: "heading" } });
    assert.deepEqual(walk.list(board), unavailable);
    assert.deepEqual(walk.visit(board, choice), unavailable);
  });
}

test("a refused visit from a hidden row preserves Back to a surviving row", () => {
  const board = snapshot();
  const walk = createOutlineRelationWalk();
  const next = walk.visit(board, walk.start(board, "a").outgoing[1]);
  const changed = snapshot({ rows: [board.rows[0], { ...board.rows[1], visible: false }] });
  assert.deepEqual(walk.visit(changed, next.outgoing[0]), { status: "unavailable", focus: { kind: "heading" } });
  assert.deepEqual(walk.list(board), unavailable);
  assert.deepEqual(walk.back(changed).focus, { kind: "row", rowId: "a" });
  assert.deepEqual(walk.back(board), unavailable);
});

test("a restored incoming control is withdrawn on row or scope loss", () => {
  const board = snapshot();
  const walk = createOutlineRelationWalk();
  for (const changes of [{ rows: [board.rows[1]] }, { authorized: false }, { lineageId: "other" }]) {
    const start = walk.start(board, "a");
    assert.deepEqual(start.focus, { kind: "row", rowId: "a" });
    walk.visit(board, start.incoming[0]);
    const back = walk.back(board);
    assert.deepEqual(walk.list(board).focus, back.focus);
    const result = walk.list(snapshot(changes));
    assert.deepEqual(result, changes.rows ? { status: "unavailable", focus: { kind: "heading" } } : unavailable);
    assert.deepEqual(walk.list(board), unavailable);
  }
});

test("incoming visits and cycles move one hop per choice and unwind in reverse order", () => {
  const board = snapshot();
  const walk = createOutlineRelationWalk();
  const start = walk.start(board, "a");
  const next = walk.visit(board, start.incoming[0]);
  assert.equal(next.row.id, "b");
  assert.equal(walk.visit(board, next.incoming[0]).row.id, "a");
  assert.equal(walk.back(board).row.id, "b");
  assert.deepEqual(walk.back(board).focus, {
    kind: "relation", rowId: "a", direction: "incoming", relationId: "reply",
  });
  assert.deepEqual(walk.back(board), unavailable);
  assert.equal(walk.list(board).row.id, "a");
});

test("a self reference appears once in each direction and can return to either control", () => {
  const board = snapshot({ relations: [edge("loop", "a", "a", "rechecks")] });
  const walk = createOutlineRelationWalk();
  const start = walk.start(board, "a");
  for (const direction of ["outgoing", "incoming"]) {
    assert.equal(start[direction].length, 1);
    const visit = walk.visit(board, start[direction][0]);
    assert.equal(visit.row.id, "a");
    assert.deepEqual(visit.focus, { kind: "row", rowId: "a" });
    assert.equal(visit.canReturn, true);
    const focus = { kind: "relation", rowId: "a", direction, relationId: "loop" };
    assert.deepEqual(walk.back(board).focus, focus);
    assert.deepEqual(walk.list(board).focus, focus);
  }
  assert.deepEqual(walk.start(board, "a").focus, { kind: "row", rowId: "a" });
});

test("only supplied readable relations participate, without spatial or label inference", () => {
  const board = snapshot({
    rows: ["a", "b"].map((id) => ({ ...row(id, "Twin"), x: 5, y: 5 })),
    relations: [
      { ...edge("private", "a", "b", "hidden"), readable: false },
      { ...edge("other", "a", "b", "foreign"), boardId: "elsewhere" },
    ],
  });
  const start = createOutlineRelationWalk().start(board, "a");
  assert.deepEqual(start.incoming, []);
  assert.deepEqual(start.outgoing, []);
});

test("missing, hidden and foreign endpoints have identical neutral results in both directions", () => {
  const privateRow = row("secret", "Hidden name");
  for (const extra of [[], [{ ...privateRow, readable: false }], [{ ...privateRow, boardId: "other" }]]) {
    const board = snapshot({
      rows: [...extra, row("a", "Start")],
      relations: [
        edge("one", "a", "secret", "Hidden meaning"),
        edge("two", "secret", "a", "Hidden meaning"),
        edge("three", "a", null, "Hidden meaning"),
      ],
    });
    const walk = createOutlineRelationWalk();
    const start = walk.start(board, "a");
    assert.deepEqual(start, {
      status: "ready", row: { id: "a", label: "Start", position: 1 },
      incoming: [unavailable], outgoing: [unavailable, unavailable],
      focus: { kind: "row", rowId: "a" }, canReturn: false,
    });
    assert.deepEqual(walk.visit(board, start.incoming[0]), unavailable);
    assert.deepEqual(walk.list(board), start);
    assert.deepEqual(walk.start(board, "secret"), unavailable);
  }
});

test("a refused visit cannot redirect focus or push history after removal, retargeting or loss of access", () => {
  const walk = createOutlineRelationWalk();
  const board = snapshot();
  const start = walk.start(board, "a");
  const choice = start.outgoing[0];
  for (const changed of [
    snapshot({ rows: [row("a", "Start")] }),
    snapshot({ relations: [] }),
    snapshot({ relations: [edge("first", "a", "c", "changed")] }),
    snapshot({ relations: [{ ...board.relations[0], readable: false }] }),
  ]) {
    assert.deepEqual(walk.visit(changed, choice), unavailable);
    assert.deepEqual(walk.list(board), start);
  }
  assert.deepEqual(walk.visit(board, { ...choice, direction: "incoming" }), unavailable);
  assert.deepEqual(walk.back(board), unavailable);
});

test("return falls back to the initiating object if the relation or visited endpoint disappears", () => {
  for (const changed of [snapshot({ relations: [] }), snapshot({ rows: [row("a", "Start")] })]) {
    const walk = createOutlineRelationWalk();
    const board = snapshot();
    walk.visit(board, walk.start(board, "a").outgoing[0]);
    const back = walk.back(changed);
    assert.deepEqual(back.focus, { kind: "row", rowId: "a" });
    assert.equal(back.canReturn, false);
  }
});

test("a removed initiating row sends focus to the outline heading without redirecting by name", () => {
  const walk = createOutlineRelationWalk();
  const board = snapshot();
  walk.visit(board, walk.start(board, "a").outgoing[0]);
  const changed = snapshot({ rows: [row("new", "Start"), row("b", "Review")] });
  assert.deepEqual(walk.back(changed), { status: "unavailable", focus: { kind: "heading" } });
  assert.deepEqual(walk.list(board), unavailable);
});

test("history drops the oldest hop at the limit and keeps the latest return targets", () => {
  const walk = createOutlineRelationWalk({ historyLimit: 2 });
  const board = snapshot();
  let current = walk.start(board, "a");
  for (const index of [0, 0, 1]) current = walk.visit(board, current.outgoing[index]);
  assert.equal(walk.back(board).focus.relationId, "second");
  assert.equal(walk.back(board).focus.relationId, "reply");
  assert.deepEqual(walk.back(board), unavailable);
  for (const historyLimit of [0, -1, 1.5, 65, Infinity]) {
    assert.throws(() => createOutlineRelationWalk({ historyLimit }), RangeError);
  }
});

test("a scope change or read loss clears all state even when object IDs collide", () => {
  for (const changes of [
    { boardId: "other", rows: snapshot().rows.map((item) => ({ ...item, boardId: "other" })) },
    { guildId: "other" }, { lineageId: "other" }, { authorized: false }, { authorized: undefined },
  ]) {
    const board = snapshot();
    const walk = createOutlineRelationWalk();
    const next = walk.visit(board, walk.start(board, "a").outgoing[0]);
    assert.equal(next.canReturn, true);
    assert.deepEqual(walk.list(snapshot(changes)), unavailable);
    assert.deepEqual(walk.back(board), unavailable);
    assert.deepEqual(walk.list(board), unavailable);
  }
});

test("ambiguous identities and invalid or excessive observations fail closed", () => {
  const board = snapshot();
  for (const changes of [
    { rows: [row("a", "First"), row("a", "Second")] },
    { relations: [board.relations[0], board.relations[0]] },
    { relations: null }, { rows: [null] }, { rows: [row("a", " ")] },
    { rows: [row("a", "x".repeat(1025))] },
    { relations: [edge("one", "a", "b", "x".repeat(4097))] },
    { relations: [edge("one", "a", { id: "b" }, "indirect")] },
  ]) {
    assert.deepEqual(createOutlineRelationWalk().start(snapshot(changes), "a"), unavailable);
  }
});

test("observation counts are bounded before filtering", () => {
  const board = snapshot();
  const rows = [row("a", "Start"), ...Array(9999).fill({ readable: false })];
  const relations = Array(10000).fill({ readable: false });
  const walk = createOutlineRelationWalk();
  assert.equal(walk.start({ ...board, rows, relations }, "a").status, "ready");
  assert.deepEqual(walk.start({ ...board, rows: [...rows, row("b", "Review")] }, "a"), unavailable);
  assert.deepEqual(walk.start({ ...board, relations: [...relations, board.relations[0]] }, "a"), unavailable);
});

test("a refresh withdraws a removed destination but still allows returning to the surviving row", () => {
  const walk = createOutlineRelationWalk();
  const board = snapshot();
  walk.visit(board, walk.start(board, "a").outgoing[1]);
  const changed = snapshot({ rows: [row("a", "Revised start")] });
  assert.deepEqual(walk.list(changed), { status: "unavailable", focus: { kind: "heading" } });
  const back = walk.back(changed);
  assert.equal(back.row.label, "Revised start");
  assert.deepEqual(back.focus, { kind: "row", rowId: "a" });
  assert.deepEqual(back.outgoing, [unavailable, unavailable, unavailable]);
});

test("Back and Visit check the current scope without waiting for an explicit refresh", () => {
  const board = snapshot();
  const other = snapshot({
    boardId: "elsewhere",
    rows: board.rows.map((item) => ({ ...item, boardId: "elsewhere" })),
    relations: board.relations.map((item) => ({ ...item, boardId: "elsewhere" })),
  });
  for (const changed of [other, snapshot({ authorized: false })]) {
    const walk = createOutlineRelationWalk();
    const choice = walk.start(board, "a").outgoing[1];
    assert.deepEqual(walk.visit(changed, choice), unavailable);
    assert.deepEqual(walk.list(board), unavailable);
    const fresh = walk.start(board, "a");
    walk.visit(board, fresh.outgoing[1]);
    assert.deepEqual(walk.back(changed), unavailable);
    assert.deepEqual(walk.back(board), unavailable);
  }
});

test("missing authored meaning stays absent and identical parallel edges stay independently reachable", () => {
  const board = snapshot({ relations: [edge("one", "a", "b"), edge("two", "a", "b")] });
  const walk = createOutlineRelationWalk();
  const start = walk.start(board, "a");
  assert.deepEqual(start.outgoing.map((item) => item.meaning), [null, null]);
  for (const item of start.outgoing) {
    assert.equal(walk.visit(board, item).row.id, "b");
    assert.equal(walk.back(board).focus.relationId, item.relationId);
  }
});

test("an observation outside the active guild or lineage cannot supply a label or meaning", () => {
  for (const scope of [{ guildId: "foreign" }, { lineageId: "expired" }, { visible: false }]) {
    const board = snapshot({
      rows: [row("a", "Start"), { ...row("b", "Hidden name"), ...scope }],
      relations: [edge("one", "a", "b", "Hidden meaning"), { ...edge("two", "b", "a"), ...scope }],
    });
    const start = createOutlineRelationWalk().start(board, "a");
    assert.deepEqual(start.outgoing, [unavailable]);
    assert.deepEqual(start.incoming, []);
  }
});
