import assert from "node:assert/strict";
import test from "node:test";
import { createLayerDestinationSession } from "./keyboard-layer-destination.mjs";

const row = (id, label = id) => ({ id, label });
const make = (rows, movingIds, boardId = "board-a") => createLayerDestinationSession({ boardId, rows, movingIds });

test("projects top and bottom insertion gaps and returns ordered previews", () => {
  const rows = [row("a", "Alpha"), row("b", "Beta"), row("c", "Gamma")];
  const session = make(rows, ["b"]);
  const top = session.destinations.find((gap) => gap.leftId === null);
  const bottom = session.destinations.find((gap) => gap.rightId === null);

  assert.match(top.announcement, /before Alpha/u);
  assert.match(bottom.announcement, /after Gamma/u);
  assert.deepEqual(session.confirm(top.key, { boardId: "board-a", rows }), {
    status: "confirmed", boardId: "board-a", order: ["b", "a", "c"], announcement: top.announcement,
  });
});

test("keeps a discontiguous selection in display order when projecting each gap", () => {
  const rows = [row("a"), row("b"), row("c"), row("d"), row("e")];
  const session = make(rows, ["b", "d"]);
  const beforeE = session.destinations.find((gap) => gap.rightId === "e");
  const result = session.confirm(beforeE.key, { boardId: "board-a", rows });
  assert.deepEqual(result.order, ["a", "c", "b", "d", "e"]);
});

test("labels a gap by both visible neighbors and disambiguates repeated labels by position", () => {
  const rows = [row("a", "Same"), row("b", "Same"), row("c", "Moving")];
  const session = make(rows, ["c"]);
  const gap = session.destinations.find((candidate) => candidate.leftId === "a" && candidate.rightId === "b");
  assert.match(gap.announcement, /between Same and Same/u);
  assert.match(gap.announcement, /Position 2 of 3/u);
  assert.doesNotMatch(gap.announcement, /\ba\b|\bc\b/u);
});

test("omits a no-op destination when the selection is already at that gap", () => {
  const rows = [row("a"), row("b"), row("c")];
  const session = make(rows, ["a"]);
  assert.equal(session.destinations.some((gap) => gap.leftId === null), false);
  assert.deepEqual(session.destinations.map((gap) => gap.order), [["b", "a", "c"], ["b", "c", "a"]]);
});

test("invalidates a destination if its neighbor moves or disappears", () => {
  const rows = [row("a"), row("b"), row("c"), row("d")];
  const session = make(rows, ["b"]);
  const gap = session.destinations.find((candidate) => candidate.leftId === "c" && candidate.rightId === "d");
  assert.equal(session.confirm(gap.key, { boardId: "board-a", rows: [row("a"), row("c"), row("x"), row("d"), row("b")] }).status, "stale");

  const movedNeighbor = make(rows, ["b"]);
  const endGap = movedNeighbor.destinations.find((candidate) => candidate.rightId === null);
  assert.equal(movedNeighbor.confirm(endGap.key, { boardId: "board-a", rows: [row("a"), row("d"), row("c"), row("b")] }).status, "stale");

  const second = make(rows, ["b"]);
  assert.equal(second.confirm(gap.key, { boardId: "board-a", rows: [row("a"), row("b"), row("c")] }).status, "stale");
});

test("reports a missing moving member and never returns an ordered preview", () => {
  const rows = [row("a"), row("b"), row("c")];
  const session = make(rows, ["b"]);
  const gap = session.destinations[0];
  assert.deepEqual(session.confirm(gap.key, { boardId: "board-a", rows: [row("a"), row("c")] }), { status: "missing-member" });
});

test("cancellation prevents confirmation", () => {
  const rows = [row("a"), row("b")];
  const session = make(rows, ["b"]);
  const key = session.destinations[0].key;
  assert.deepEqual(session.cancel(), { status: "cancelled" });
  assert.deepEqual(session.confirm(key, { boardId: "board-a", rows }), { status: "cancelled" });
});

test("sessions are isolated across boards, including confirmation context", () => {
  const rows = [row("a"), row("b"), row("c")];
  const first = make(rows, ["b"], "board-a");
  const second = make(rows, ["b"], "board-b");
  const key = first.destinations.at(-1).key;
  assert.equal(first.confirm(key, { boardId: "board-b", rows }).status, "stale");
  assert.equal(second.confirm(key, { boardId: "board-b", rows }).boardId, "board-b");
});

test("rejects duplicate, empty, or unknown moving identifiers", () => {
  const rows = [row("a"), row("b")];
  assert.equal(make(rows, []).status, "invalid");
  assert.equal(make(rows, ["b", "b"]).status, "invalid");
  assert.equal(make(rows, ["missing"]).status, "invalid");
});
