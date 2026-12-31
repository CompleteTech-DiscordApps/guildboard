import assert from "node:assert/strict";
import test from "node:test";
import {
  beginTemporaryNavigation,
  cancelTemporaryNavigation,
  createToolReturnState,
  endTemporaryNavigation,
  loseWindowFocus,
  presentTool,
  selectTool,
  updateToolReturnContext,
} from "./tool-return.mjs";

const editorActions = [
  { id: "pen", label: "Pen", requiresWrite: true, focusTarget: "pen-control" },
  { id: "pan", label: "Pan", requiresWrite: false, focusTarget: "pan-control" },
  { id: "select", label: "Select", requiresWrite: true, focusTarget: "select-control" },
];

function editorState() {
  return createToolReturnState({
    actions: editorActions,
    access: "editor",
    boardId: "board-a",
    selectedActionId: "pen",
  });
}

function pressState(state, id) {
  return presentTool(state).pressed.find((item) => item.id === id)?.pressed;
}

test("temporary keyboard and pointer navigation restore the selected drawing tool", () => {
  for (const interactionId of ["keyboard-space-1", "pointer-7"]) {
    let state = editorState();
    state = beginTemporaryNavigation(state, { interactionId, actionId: "pan" });
    assert.equal(presentTool(state).toolName, "Pan");
    assert.equal(pressState(state, "pan"), true);
    assert.equal(pressState(state, "pen"), false);
    assert.equal(presentTool(state).focusDestination, "pan-control");

    state = endTemporaryNavigation(state, interactionId);
    assert.equal(presentTool(state).toolName, "Pen");
    assert.equal(pressState(state, "pen"), true);
    assert.equal(presentTool(state).focusDestination, "pen-control");
  }
});

test("focus loss and cancellation end the matching temporary interaction", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "key-1", actionId: "pan" });
  state = loseWindowFocus(state, "key-1");
  assert.equal(presentTool(state).toolName, "Pen");

  state = beginTemporaryNavigation(state, { interactionId: "pointer-2", actionId: "pan" });
  state = cancelTemporaryNavigation(state, "pointer-2");
  assert.equal(presentTool(state).toolName, "Pen");
  assert.equal(state.activeInteraction, null);
});

test("a repeated activation is idempotent and does not replace its return tool", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "key-3", actionId: "pan" });
  const repeated = beginTemporaryNavigation(state, { interactionId: "key-3", actionId: "pan" });
  assert.equal(repeated, state);
  state = endTemporaryNavigation(repeated, "key-3");
  assert.equal(presentTool(state).toolName, "Pen");
});

test("explicit tool picking replaces a temporary return and stale release is inert", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "pointer-old", actionId: "pan" });
  state = selectTool(state, "select");
  assert.equal(presentTool(state).toolName, "Select");
  const picked = state;
  state = endTemporaryNavigation(state, "pointer-old");
  assert.equal(state, picked);
  assert.equal(presentTool(state).toolName, "Select");
});

test("revocation makes a stale release unable to restore the writer tool", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "pointer-revoke", actionId: "pan" });
  state = updateToolReturnContext(state, {
    actions: editorActions,
    access: "viewer",
    boardId: "board-a",
  });
  assert.equal(presentTool(state).toolName, "Pan");
  const revoked = state;
  state = endTemporaryNavigation(state, "pointer-revoke");
  assert.notEqual(state, revoked);
  assert.equal(presentTool(state).toolName, "Pan");
  assert.equal(pressState(state, "pen"), false);
});

test("board switch invalidates the interaction so its late release cannot restore an old tool", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "key-board-switch", actionId: "pan" });
  state = updateToolReturnContext(state, {
    actions: [editorActions[1], { id: "zoom", label: "Zoom", focusTarget: "zoom-control" }],
    access: "viewer",
    boardId: "board-b",
  });
  assert.equal(state.activeInteraction, null);
  assert.equal(presentTool(state).toolName, "Pan");
  const switched = state;
  state = endTemporaryNavigation(state, "key-board-switch");
  assert.equal(state, switched);
  assert.equal(presentTool(state).toolName, "Pan");
});

test("a replacement interaction owns release; the earlier release cannot end it", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "pointer-first", actionId: "pan" });
  state = beginTemporaryNavigation(state, { interactionId: "key-replacement", actionId: "pan" });
  const replacement = state;
  state = endTemporaryNavigation(state, "pointer-first");
  assert.equal(state, replacement);
  assert.equal(state.activeInteraction.interactionId, "key-replacement");
  state = endTemporaryNavigation(state, "key-replacement");
  assert.equal(presentTool(state).toolName, "Pen");
});

test("removing the return tool or focusing a text field does not restore an unavailable writer", () => {
  let state = beginTemporaryNavigation(editorState(), { interactionId: "key-remove", actionId: "pan" });
  state = updateToolReturnContext(state, {
    actions: [editorActions[1], { id: "comment", label: "Comment", focusTarget: "comment-field" }],
    access: "editor",
    boardId: "board-a",
  });
  state = endTemporaryNavigation(state, "key-remove");
  assert.equal(presentTool(state).toolName, "Pan");

  state = selectTool(state, "comment");
  assert.equal(presentTool(state).focusDestination, "comment-field");
  assert.equal(pressState(state, "comment"), true);
});

test("viewer navigation control is available and writer actions are never presented pressed", () => {
  const state = createToolReturnState({
    actions: editorActions,
    access: "viewer",
    boardId: "board-a",
    selectedActionId: "pen",
  });
  assert.equal(presentTool(state).toolName, "Pan");
  assert.equal(pressState(state, "pan"), true);
  assert.equal(pressState(state, "pen"), false);
  assert.equal(selectTool(state, "pen"), state);
});
