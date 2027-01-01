import assert from "node:assert/strict";
import { test } from "node:test";

import { auditControlNameAmbiguity } from "./control-name-ambiguity.mjs";

const group = (computedName, exposed = true) => ({ computedName, exposed });
const control = (kind, targetId, computedName, context) => ({
  active: true,
  scopeId: "list",
  role: "button",
  computedName,
  row: { kind, targetId, group: context },
});
const board = (id, name = "Open") => control("board", id, name);
const participant = (id, context) => control("participant", id, "Remove", context);
const request = (id, context) => control("request", id, "Approve", context);
const capture = (controls, layout = "expanded") => ({ layout, controls });
const audit = (...controls) => auditControlNameAmbiguity({ captures: [capture(controls)] });

test("duplicate participant names implicate only the indistinguishable pairs", () => {
  assert.deepEqual(audit(
    participant("p1", group("Ari")),
    participant("p2", group("Jo")),
    participant("p3", group("Ari")),
    participant("p4", group("Ari")),
  ), {
    ambiguous: [
      { capture: 0, positions: [0, 2], reason: "duplicate-group-name" },
      { capture: 0, positions: [0, 3], reason: "duplicate-group-name" },
      { capture: 0, positions: [2, 3], reason: "duplicate-group-name" },
    ],
    missing: [],
  });
});

test("same request action is clear with distinct exposed group names", () => {
  assert.deepEqual(audit(
    request("r1", group("Ari (1)")),
    request("r2", group("Ari (2)")),
    { ...request("r3"), computedName: "Decline" },
  ), { ambiguous: [], missing: [] });
});

test("hidden, blank or absent context cannot distinguish a request from a named row", () => {
  for (const context of [group("Jo", false), group("  \n "), undefined]) {
    assert.deepEqual(audit(request("r1", group("Ari")), request("r2", context)), {
      ambiguous: [{ capture: 0, positions: [0, 1], reason: "no-distinguishing-group" }],
      missing: [],
    });
  }
});

test("an unexposed group only affects comparisons that involve its own row", () => {
  const controls = [
    participant("a", group("North")),
    participant("b", group("South", false)),
    participant("c", group("West")),
    participant("d", { computedName: "East" }),
  ];
  assert.deepEqual(audit(...controls), {
    ambiguous: [
      { capture: 0, positions: [0, 1], reason: "no-distinguishing-group" },
      { capture: 0, positions: [1, 2], reason: "no-distinguishing-group" },
    ],
    missing: [{ capture: 0, position: 3, reason: "missing-group-observation" }],
  });
});

test("canonical Unicode and whitespace equivalents collide in both names and groups", () => {
  const first = control("board", "a", "\tOpen\u00a0Cafe\u0301 ", group("  E\u0301quipe\n  1"));
  const second = control("board", "b", "Open Café", group("Équipe 1"));
  assert.deepEqual(audit(first, second, board("c", "Open Café!"), board("d", "open Café")), {
    ambiguous: [{ capture: 0, positions: [0, 1], reason: "duplicate-group-name" }],
    missing: [],
  });
});

test("only captured truncation collides, and only in the compact capture", () => {
  const full = [board("a", "Open Design north"), board("b", "Open Design south")];
  const compact = full.map((item) => ({ ...item, computedName: "Open Design…" }));
  assert.deepEqual(auditControlNameAmbiguity({
    captures: [capture(full), capture(compact, "compact")],
  }), {
    ambiguous: [{ capture: 1, positions: [0, 1], reason: "no-distinguishing-group" }],
    missing: [],
  });
});

test("scope, row kind, role and activity bound comparisons within one capture", () => {
  assert.deepEqual(audit(
    board("a"),
    { ...board("b"), scopeId: "other-list" },
    control("participant", "c", "Open"),
    { ...board("d"), role: "link" },
    { ...board("e"), active: false },
    { active: false },
  ), { ambiguous: [], missing: [] });
});

test("scope and target identities stay opaque when comparing normalized names", () => {
  assert.deepEqual(audit(
    { ...board("a"), scopeId: "list  1" },
    { ...board("b"), scopeId: "list 1" },
    board("c\u0301"),
    board("ć"),
  ), {
    ambiguous: [{ capture: 0, positions: [2, 3], reason: "no-distinguishing-group" }],
    missing: [],
  });
});

test("a recycled slot gets only its current target and context, even in the same layout", () => {
  const retained = participant("p1", group("Ari"));
  const captures = [
    capture([retained, participant("p2", group("Jo"))]),
    capture([retained, participant("p3", group("Ari"))]),
    capture([participant("p4", group("Ari"))]),
  ];
  assert.deepEqual(auditControlNameAmbiguity({ captures }), {
    ambiguous: [{ capture: 1, positions: [0, 1], reason: "duplicate-group-name" }],
    missing: [],
  });
});

test("two controls for one target are harmless but each can collide with another target", () => {
  assert.deepEqual(audit(board("a"), board("a")), { ambiguous: [], missing: [] });
  assert.deepEqual(audit(board("a"), board("a"), board("b")), {
    ambiguous: [
      { capture: 0, positions: [0, 2], reason: "no-distinguishing-group" },
      { capture: 0, positions: [1, 2], reason: "no-distinguishing-group" },
    ],
    missing: [],
  });
});

test("missing observations retain their slots and do not hide or create collisions", () => {
  const controls = [
    board("a"), null, board("b", "  "), { ...board("c"), role: undefined },
    { ...board("d"), row: null }, board(""), { ...board("e"), scopeId: "" },
    { ...board("f"), active: undefined }, request("r", { exposed: true }), board("g"),
  ];
  assert.deepEqual(audit(...controls), {
    ambiguous: [{ capture: 0, positions: [0, 9], reason: "no-distinguishing-group" }],
    missing: [
      { capture: 0, position: 1, reason: "missing-control" },
      { capture: 0, position: 2, reason: "missing-name" },
      { capture: 0, position: 3, reason: "missing-role" },
      { capture: 0, position: 4, reason: "missing-row" },
      { capture: 0, position: 5, reason: "missing-target" },
      { capture: 0, position: 6, reason: "missing-scope" },
      { capture: 0, position: 7, reason: "missing-activity" },
      { capture: 0, position: 8, reason: "missing-group-observation" },
    ],
  });
});

test("diagnostics contain only positions and fixed reasons, without mutating captures", () => {
  const item = control("board", "target-marker", "name-marker", group("group-marker"));
  const captures = [capture([
    { ...item, scopeId: "scope-marker" },
    { ...item, scopeId: "scope-marker", row: { ...item.row, targetId: "other-marker" } },
    { ...item, role: "" },
  ])];
  const before = structuredClone(captures);
  const result = auditControlNameAmbiguity({ captures });
  assert.deepEqual(result, {
    ambiguous: [{ capture: 0, positions: [0, 1], reason: "duplicate-group-name" }],
    missing: [{ capture: 0, position: 2, reason: "missing-role" }],
  });
  assert.deepEqual(captures, before);
  assert.deepEqual(auditControlNameAmbiguity({ captures }), result);
});

test("rejects malformed or oversized fixtures without echoing supplied values", () => {
  for (const input of [
    {}, { captures: [null] }, { captures: [capture({}, "compact")] },
    { captures: [capture([], "layout-marker")] },
    { captures: [capture([control("kind-marker", "a", "Open")])] },
    { captures: [capture([{ ...board("a"), active: "active-marker" }])] },
    { captures: [capture([request("r", group("group-marker", "false"))])] },
    { captures: [capture([board("a", "name-marker".repeat(500))])] },
    { captures: [capture(new Array(100_000))] },
  ]) {
    assert.throws(() => auditControlNameAmbiguity(input), (error) => {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      assert.doesNotMatch(error.message, /marker/);
      return true;
    });
  }
});
