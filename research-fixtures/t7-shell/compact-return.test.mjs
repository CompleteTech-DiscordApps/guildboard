import assert from "node:assert/strict";
import test from "node:test";
import {
  changeBoard,
  createCompactReturn,
  getCompactReturnView,
  requestExpansion,
  updateAvailableSpace,
  updateWriteAccess,
} from "./compact-return.mjs";

const compact = { width: 280, height: 180 };
const expanded = { width: 800, height: 600 };
const editorSpace = { width: 420, height: 320 };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(overrides = {}) {
  const calls = [];
  const model = createCompactReturn({
    availableSpace: compact,
    editingSpace: editorSpace,
    canExpand: true,
    canWrite: true,
    board: "board-a",
    role: "editor",
    mode: "moderated",
    saveFeedback: "Draft not saved",
    navigation: ["board-a", "board-b"],
    draft: { text: "local draft", x: 27 },
    logicalFocus: "note-text",
    onExpand: (request) => { calls.push(request); },
    ...overrides,
  });
  return { model, calls };
}

test("compact layout keeps shell context readable and exposes expansion only when supported", () => {
  const { model } = fixture();
  assert.deepEqual(getCompactReturnView(model), {
    layout: "compact",
    board: "board-a",
    role: "editor",
    mode: "moderated",
    saveFeedback: "Draft not saved",
    navigation: ["board-a", "board-b"],
    shellReadable: true,
    editingControlsVisible: false,
    expandAvailable: true,
    expansionPending: false,
    draft: { text: "local draft", x: 27 },
    logicalFocus: "note-text",
  });

  const unsupported = fixture({ canExpand: false, onExpand: undefined }).model;
  assert.equal(getCompactReturnView(unsupported).expandAvailable, false);
  assert.equal(getCompactReturnView(unsupported).shellReadable, true);
});

test("keyboard and pointer requests call the host callback once and preserve draft and focus", async () => {
  for (const source of ["keyboard", "pointer"]) {
    const { model, calls } = fixture();
    const before = getCompactReturnView(model);
    const result = await requestExpansion(model, source);
    assert.equal(result.requested, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].source, source);
    assert.equal(calls[0].board, "board-a");
    assert.deepEqual(result.view.draft, before.draft);
    assert.equal(result.view.logicalFocus, before.logicalFocus);
    assert.equal(result.view.layout, "compact", "callback completion does not invent resized geometry");
  }
});

test("repeated activation while the host request is pending is ignored", async () => {
  const gate = deferred();
  const { model, calls } = fixture({ onExpand: (request) => { calls.push(request); return gate.promise; } });
  const first = requestExpansion(model, "keyboard");
  assert.equal(getCompactReturnView(model).expansionPending, true);
  const repeated = await requestExpansion(model, "pointer");
  assert.equal(repeated.requested, false);
  assert.equal(calls.length, 1);
  gate.resolve();
  await first;
  assert.equal(getCompactReturnView(model).expansionPending, false);
});

test("a rejected host request and delayed resize preserve state until geometry changes", async () => {
  const gate = deferred();
  const { model } = fixture({ onExpand: () => gate.promise });
  const pending = requestExpansion(model, "pointer");
  const waiting = getCompactReturnView(model);
  assert.deepEqual(waiting.draft, { text: "local draft", x: 27 });
  assert.equal(waiting.logicalFocus, "note-text");
  assert.equal(waiting.layout, "compact");
  gate.reject(new Error("host denied expansion"));
  const rejected = await pending;
  assert.equal(rejected.view.layout, "compact");
  assert.equal(rejected.view.expandAvailable, true);
  assert.deepEqual(rejected.view.draft, waiting.draft);
  assert.equal(rejected.view.logicalFocus, waiting.logicalFocus);

  const acceptedGate = deferred();
  const acceptedFixture = fixture({ onExpand: () => acceptedGate.promise });
  const accepted = requestExpansion(acceptedFixture.model, "keyboard");
  acceptedGate.resolve();
  await accepted;
  assert.equal(getCompactReturnView(acceptedFixture.model).layout, "compact");
  assert.equal(updateAvailableSpace(acceptedFixture.model, expanded).layout, "expanded");
  assert.equal(updateAvailableSpace(acceptedFixture.model, compact).layout, "compact");
  assert.deepEqual(getCompactReturnView(acceptedFixture.model).draft, { text: "local draft", x: 27 });
  assert.equal(getCompactReturnView(acceptedFixture.model).logicalFocus, "note-text");
});

test("write withdrawal while waiting hides editing controls and keeps shell focus and draft", async () => {
  const gate = deferred();
  const { model } = fixture({ onExpand: () => gate.promise });
  const pending = requestExpansion(model, "keyboard");
  const withdrawn = updateWriteAccess(model, { canWrite: false, role: "viewer", logicalFocus: "board-navigation" });
  assert.equal(withdrawn.editingControlsVisible, false);
  assert.equal(withdrawn.expandAvailable, true);
  assert.equal(withdrawn.logicalFocus, "board-navigation");
  assert.deepEqual(withdrawn.draft, { text: "local draft", x: 27 });
  gate.resolve();
  await pending;
  assert.equal(getCompactReturnView(model).role, "viewer");
  assert.equal(getCompactReturnView(model).editingControlsVisible, false);
});

test("a board change replaces scoped draft and focus while an expansion request is pending", async () => {
  const gate = deferred();
  const { model } = fixture({ onExpand: () => gate.promise });
  const pending = requestExpansion(model, "pointer");
  const changed = changeBoard(model, {
    board: "board-b",
    role: "editor",
    mode: "open",
    saveFeedback: "Saved revision 8",
    navigation: ["board-a", "board-b"],
    canWrite: true,
    draft: { text: "other board", x: 5 },
    logicalFocus: "board-navigation",
  });
  assert.equal(changed.board, "board-b");
  assert.deepEqual(changed.draft, { text: "other board", x: 5 });
  assert.equal(changed.logicalFocus, "board-navigation");
  gate.resolve();
  await pending;
  assert.equal(getCompactReturnView(model).board, "board-b");
  assert.deepEqual(getCompactReturnView(model).draft, { text: "other board", x: 5 });
});

test("a viewer without an editable target keeps navigation focus and cannot expose editing controls", async () => {
  const { model, calls } = fixture({
    canWrite: false,
    role: "viewer",
    draft: null,
    logicalFocus: "board-navigation",
  });
  const result = await requestExpansion(model, "keyboard");
  assert.equal(result.requested, true);
  assert.equal(result.view.editingControlsVisible, false);
  assert.equal(result.view.logicalFocus, "board-navigation");
  assert.equal(result.view.draft, null);
  assert.equal(calls.length, 1);
});

test("invalid geometry and implicit capabilities fail closed", () => {
  assert.throws(() => fixture({ availableSpace: { width: Number.NaN, height: 100 } }), /availableSpace/);
  assert.throws(() => fixture({ canExpand: undefined }), /explicit booleans/);
  assert.throws(() => fixture({ canExpand: true, onExpand: undefined }), /callback/);
});
