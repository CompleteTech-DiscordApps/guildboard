import assert from "node:assert/strict";
import test from "node:test";
import { observeModalBackground } from "./accessible-modal-background.mjs";

const group = (id, parentId = null) => ({ kind: "group", id, parentId });
const dialog = (id, parentId = null) => ({ kind: "dialog", id, parentId });
const control = (id, parentId, tabStop, exposed) => ({
  kind: "control", id, parentId, tabStop, exposed,
});
const details = { id: "details" };
const confirm = { id: "confirm" };
const snapshot = (sequence, dialogStack, nodes) => ({ sequence, dialogStack, nodes });
const observe = (...snapshots) => observeModalBackground({ version: 1, snapshots });

test("checks only the top dialog, then the parent, then records restored board access", () => {
  const opener = control("open", "board", true, true);
  const board = group("board");
  const outer = [dialog("details", "board"), group("form", "details")];
  const edit = control("edit", "form", true, true);
  const hiddenOpener = control("open", "board", false, false);
  const nested = [dialog("confirm", "form"), control("cancel", "confirm", true, true)];
  const trace = [
    snapshot(0, [], [board, opener]),
    snapshot(1, [details], [board, hiddenOpener, ...outer, edit]),
    snapshot(2, [details, confirm], [board, hiddenOpener, ...outer, edit, ...nested]),
    snapshot(3, [details, confirm], [
      board, hiddenOpener, ...outer, control("edit", "form", false, false), ...nested,
    ]),
    snapshot(4, [details], [board, hiddenOpener, ...outer, edit]),
    snapshot(5, [], [board, opener]),
  ];
  const before = structuredClone(trace);
  const result = observe(...trace);
  assert.equal(result.status, "leak");
  assert.deepEqual(result.snapshots.map(({ sequence, topDialogId, status }) =>
    [sequence, topDialogId, status]), [
    [0, null, "no-modal"],
    [1, "details", "clean"],
    [2, "confirm", "leak"],
    [3, "confirm", "clean"],
    [4, "details", "clean"],
    [5, null, "no-modal"],
  ]);
  for (const channel of ["tabStops", "accessibilityTree"]) {
    assert.deepEqual(result.snapshots.map((row) => row[channel].background),
      [[], [], ["edit"], [], [], []]);
    assert.deepEqual(result.snapshots.map((row) => row[channel].present),
      [["open"], ["edit"], ["edit", "cancel"], ["cancel"], ["edit"], ["open"]]);
  }
  assert.deepEqual(trace, before);
  assert.deepEqual(observe(...trace), result);
});

test("a hidden tab stop, a keyboard-inert exposed control and a double leak stay distinct", () => {
  const { snapshots: [row] } = observe(snapshot(1, [details], [
    control("hidden", "board", true, false),
    control("inert", "board", false, true),
    control("both", "board", true, true),
    control("safe", "board", false, false),
    control("dismiss", "details", true, true),
    dialog("details"), group("board"),
  ]));
  assert.equal(row.status, "leak");
  assert.deepEqual(row.tabStops.background, ["hidden", "both"]);
  assert.deepEqual(row.accessibilityTree.background, ["inert", "both"]);
});

test("a detached portal belongs only to its declared dialog in the current snapshot", () => {
  const portal = { ...details, portalRoots: ["popup"] };
  const nodes = [
    control("choice", "menu", true, true), group("menu", "popup"), group("popup"),
    dialog("details"), dialog("confirm"), control("open", null, false, false),
  ];
  const { snapshots } = observe(
    snapshot(1, [details], nodes),
    snapshot(2, [portal], nodes),
    snapshot(3, [portal, confirm], nodes),
    snapshot(4, [portal], nodes),
    snapshot(5, [details], nodes),
  );
  for (const channel of ["tabStops", "accessibilityTree"]) {
    assert.deepEqual(snapshots.map((row) => row[channel].background),
      [["choice"], [], ["choice"], [], ["choice"]]);
  }
});

test("a confirmation in the parent's portal can own a separate popup", () => {
  const stack = [
    { ...details, portalRoots: ["menu"] },
    { ...confirm, portalRoots: ["picker"] },
  ];
  const nodes = [
    dialog("details"), group("menu"), control("edit", "menu", true, false),
    dialog("confirm", "menu"), control("cancel", "confirm", true, true),
    group("picker"), control("choice", "picker", true, true),
  ];
  const [row] = observe(snapshot(1, stack, nodes)).snapshots;
  assert.equal(row.status, "leak");
  assert.equal(row.backgroundCount, 1);
  assert.deepEqual(row.tabStops.background, ["edit"]);
  assert.deepEqual(row.accessibilityTree.background, []);
});

test("missing measurements never stand in for negative observations or hide a known leak", () => {
  const frame = (sequence, ...controls) =>
    snapshot(sequence, [details], [dialog("details"), ...controls]);
  const unknown = { kind: "control", id: "unknown", parentId: null };
  const partial = frame(1, unknown, control("partial", null, false, null));
  const clean = frame(2, control("unknown", null, false, false));
  const result = observe(partial, clean);
  assert.equal(result.status, "incomplete");
  assert.deepEqual(result.snapshots[0].tabStops.missing, ["unknown"]);
  assert.deepEqual(result.snapshots[0].accessibilityTree.missing, ["unknown", "partial"]);
  assert.equal(result.snapshots[0].status, "incomplete");
  assert.equal(observe(clean).status, "clean");
  const { snapshots: [leak] } = observe(frame(3, control("partial", null, null, true)));
  assert.equal(leak.status, "leak");
  assert.deepEqual(leak.tabStops.missing, ["partial"]);
  assert.deepEqual(leak.accessibilityTree.background, ["partial"]);
});

test("empty traces, no active dialog and no background controls cannot prove isolation", () => {
  assert.equal(observe().status, "incomplete");
  assert.equal(observe(snapshot(1, [], [control("open", null, true, true)])).status, "no-modal");
  assert.equal(observe(snapshot(1, [details], [
    dialog("details"), control("dismiss", "details", true, true),
  ])).status, "incomplete");
});

test("rejects duplicate IDs, dangling references and cycles even outside observed paths", () => {
  for (const extra of [
    [group("board"), group("board", "details")],
    [control("orphan", "missing", false, false)],
    [group("self", "self")],
    [group("a", "b"), group("b", "a")],
  ]) {
    assert.throws(() => observe(snapshot(1, [details], [dialog("details"), ...extra])), TypeError);
  }
});

test("rejects ambiguous or cyclic dialog and portal ownership", () => {
  const portal = { ...details, portalRoots: ["popup"] };
  const roots = [dialog("details"), dialog("confirm"), group("popup")];
  for (const stack of [
    [details, details],
    [{ id: "absent" }],
    [{ id: "popup" }],
    [{ ...details, portalRoots: ["absent"] }],
    [{ ...details, portalRoots: ["popup", "popup"] }],
    [{ ...details, portalRoots: ["confirm"] }, confirm],
    [portal, { ...confirm, portalRoots: ["popup"] }],
  ]) {
    assert.throws(() => observe(snapshot(1, stack, roots)), TypeError);
  }
  for (const nodes of [
    [dialog("details", "popup"), group("popup"), dialog("confirm")],
    [dialog("details", "confirm"), group("popup"), dialog("confirm")],
    [dialog("details"), group("popup", "confirm"), dialog("confirm")],
  ]) {
    assert.throws(() => observe(snapshot(1, [portal, confirm], nodes)), TypeError);
  }
});

test("rejects overlapping portal subtrees and cycles between detached roots", () => {
  const stack = [
    { ...details, portalRoots: ["menu"] },
    { ...confirm, portalRoots: ["picker"] },
  ];
  assert.throws(() => observe(snapshot(1, stack, [
    dialog("details"), dialog("confirm"), group("menu"), group("picker", "menu"),
  ])), /Conflicting portal ownership/);
  assert.throws(() => observe(snapshot(1, stack, [
    dialog("details", "picker"), dialog("confirm", "menu"), group("menu"), group("picker"),
  ])), /Conflicting dialog ancestry/);
});

test("walks deep ancestry and bounds the inventory and trace", () => {
  const nodes = [dialog("details"), control("open", null, false, false)];
  let parent = "details";
  for (let index = 0; index < 2045; index++) {
    const id = `wrapper-${index}`;
    nodes.push(group(id, parent));
    parent = id;
  }
  nodes.push(control("dismiss", parent, true, true));
  assert.equal(observe(snapshot(1, [details], nodes)).status, "clean");
  assert.throws(() => observe(snapshot(1, [details], [...nodes, group("extra")])), /Invalid nodes/);
  assert.throws(() => observe(snapshot(1, [], [group("a".repeat(129))])), /node ID/);
  const trace = Array.from({ length: 129 }, (_, index) => snapshot(index, [], []));
  assert.throws(() => observe(...trace), /Invalid snapshots/);
});

test("rejects invalid versions, order, shape and non-boolean observations", () => {
  const row = snapshot(2, [details], [dialog("details")]);
  assert.throws(() => observeModalBackground({ version: 2, snapshots: [row] }), TypeError);
  for (const sequence of [2, 1, -1, 2.5, "3", Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => observe(row, { ...row, sequence }), TypeError);
  }
  for (const invalid of [
    null, { ...row, dialogStack: null }, { ...row, nodes: {} },
    { ...row, dialogStack: [{ ...details, portalRoots: "popup" }] },
    snapshot(1, [], [group(" ")]),
    snapshot(1, [], [{ ...group("a"), tabStop: true }]),
    snapshot(1, [], [{ id: "a", kind: "group" }]),
    snapshot(1, [], [{ id: "a", parentId: null, kind: "unknown" }]),
    snapshot(1, [], [control("a", null, 1, false)]),
    snapshot(1, [], [control("a", null, true, "false")]),
    snapshot(1, [], new Array(1)),
  ]) {
    assert.throws(() => observe(invalid), TypeError);
  }
});
