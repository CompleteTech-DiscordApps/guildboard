import assert from "node:assert/strict";
import { test } from "node:test";

import {
  acceptPermissionResponse,
  beginPermissionRefresh,
  initialPermissionState,
  projectPermissionExplanation,
  projectPermissionState,
  withdrawPermissionRead,
} from "./explanations.mjs";

function facts(overrides = {}) {
  return {
    guildSettings: { status: "fresh", canView: true, canConfigure: false, value: { visibility: "private" } },
    boardSettings: { status: "fresh", canView: true, canConfigure: true, value: { title: "Planning" } },
    editing: { status: "fresh", access: "view" },
    ...overrides,
  };
}

test("server-provided capabilities project names, values, and plain text reasons", () => {
  const view = projectPermissionExplanation({ theme: "light", evidence: facts() });
  assert.equal(view.settings[0].accessibleName, "Guild settings");
  assert.equal(view.settings[0].value.visibility, "private");
  assert.equal(view.settings[0].state, "view-only");
  assert.match(view.settings[0].reason, /cannot change/);
  assert.equal(view.settings[1].state, "available");
  assert.equal(view.settings[1].value.title, "Planning");
  assert.equal(view.editing.accessibleName, "Editing access");
  assert.equal(view.editing.state, "view-only");
  assert.equal(view.editing.disabled, true);
  assert.equal(view.editing.disabledText, "Editing disabled");
});

test("hidden settings values are omitted and never appear in the projected description", () => {
  const secret = "hidden-private-setting-value";
  const view = projectPermissionExplanation({
    theme: "light",
    evidence: facts({ guildSettings: { status: "fresh", canView: false, canConfigure: false, value: secret } }),
  });
  assert.deepEqual(view.settings[0], { accessibleName: "Guild settings", hidden: true });
  assert.equal(JSON.stringify(view).includes(secret), false);
});

test("unavailable, view-only, temporary, locked and pending states stay distinct", () => {
  const unavailable = projectPermissionExplanation({ theme: "dark", evidence: facts({ editing: { status: "unavailable" } }) });
  const viewer = projectPermissionExplanation({ theme: "dark", evidence: facts({ editing: { status: "fresh", access: "view" } }) });
  const temporary = projectPermissionExplanation({ theme: "dark", evidence: facts({ editing: { status: "fresh", access: "temporary" } }) });
  const locked = projectPermissionExplanation({ theme: "dark", evidence: facts({ editing: { status: "fresh", access: "edit", locked: true } }) });
  const pending = projectPermissionExplanation({ theme: "dark", evidence: facts({ editing: { status: "pending" } }) });
  assert.equal(unavailable.editing.state, "unavailable");
  assert.equal(viewer.editing.state, "view-only");
  assert.equal(temporary.editing.state, "temporary-access");
  assert.equal(temporary.editing.disabled, false);
  assert.equal(locked.editing.state, "locked");
  assert.equal(locked.editing.disabled, true);
  assert.equal(pending.editing.state, "pending-refresh");
  const lockedTemporary = projectPermissionExplanation({
    theme: "dark",
    evidence: facts({ editing: { status: "fresh", access: "temporary", locked: true } }),
  });
  assert.equal(lockedTemporary.editing.state, "locked");
  assert.equal(lockedTemporary.editing.disabled, true);
  assert.equal(lockedTemporary.editing.disabledText, "Editing disabled");
});

test("theme changes preserve the permission meaning without relying on color", () => {
  const evidence = facts({ editing: { status: "fresh", access: "view" } });
  const light = projectPermissionExplanation({ theme: "light", evidence });
  const dark = projectPermissionExplanation({ theme: "dark", evidence });
  assert.equal(light.theme, "light");
  assert.equal(dark.theme, "dark");
  assert.equal(light.editing.reason, dark.editing.reason);
  assert.equal(light.editing.disabledText, dark.editing.disabledText);
  assert.equal(light.editing.colorIndependent, true);
  assert.equal(dark.editing.colorIndependent, true);
});

test("read withdrawal removes projected values and restoration starts from unavailable evidence", () => {
  let state = acceptPermissionResponse(beginPermissionRefresh(initialPermissionState("board-a"), "board-a", "request-1"), {
    boardId: "board-a", requestId: "request-1", evidence: facts(),
  });
  assert.equal(projectPermissionState(state, "light").settings[1].value.title, "Planning");
  state = withdrawPermissionRead(state);
  const withdrawn = projectPermissionState(state, "light");
  assert.equal(withdrawn.settings.some((setting) => "value" in setting), false);
  assert.equal(withdrawn.editing.state, "unavailable");
  state = beginPermissionRefresh(state, "board-a", "request-2");
  assert.equal(projectPermissionState(state, "light").editing.state, "pending-refresh");
  const restored = acceptPermissionResponse(state, {
    boardId: "board-a", requestId: "request-2", evidence: facts(),
  });
  assert.equal(projectPermissionState(restored, "light").settings[1].value.title, "Planning");
});

test("late old-board and older same-board responses cannot replace current permission facts", () => {
  let state = beginPermissionRefresh(initialPermissionState("board-a"), "board-a", "a-1");
  state = acceptPermissionResponse(state, { boardId: "board-a", requestId: "a-1", evidence: facts() });
  state = beginPermissionRefresh(state, "board-b", "b-1");
  const afterBoardChange = acceptPermissionResponse(state, {
    boardId: "board-a", requestId: "a-1", evidence: facts({ boardSettings: { status: "fresh", canView: true, canConfigure: true, value: { title: "Old board" } } }),
  });
  assert.equal(afterBoardChange, state);
  assert.equal(projectPermissionState(afterBoardChange, "light").settings.some((setting) => "value" in setting), false);
  state = acceptPermissionResponse(state, { boardId: "board-b", requestId: "b-1", evidence: facts() });
  const newer = state;
  const afterLateSameBoard = acceptPermissionResponse(beginPermissionRefresh(newer, "board-b", "b-2"), {
    boardId: "board-b", requestId: "b-1", evidence: facts({ boardSettings: { status: "fresh", canView: true, canConfigure: true, value: { title: "Stale" } } }),
  });
  assert.equal(afterLateSameBoard.status, "pending");
  assert.equal(projectPermissionState(afterLateSameBoard, "light").settings.some((setting) => "value" in setting), false);
});

test("responses without an active pending request cannot restore unavailable evidence", () => {
  const unavailable = initialPermissionState("board-a");
  const ignoredInitial = acceptPermissionResponse(unavailable, {
    boardId: "board-a", requestId: null, evidence: facts(),
  });
  assert.equal(ignoredInitial, unavailable);

  const withdrawn = withdrawPermissionRead(beginPermissionRefresh(unavailable, "board-a", "request-1"));
  const ignoredAfterWithdrawal = acceptPermissionResponse(withdrawn, {
    boardId: "board-a", requestId: null, evidence: facts(),
  });
  assert.equal(ignoredAfterWithdrawal, withdrawn);
  assert.equal(projectPermissionState(ignoredAfterWithdrawal, "light").settings.some((setting) => "value" in setting), false);
});

test("invalid themes and incomplete server evidence fail closed", () => {
  assert.throws(() => projectPermissionExplanation({ theme: "blue", evidence: facts() }), /theme/);
  assert.throws(() => projectPermissionExplanation({ theme: "light", evidence: { ...facts(), editing: { status: "fresh", access: "admin" } } }), /editing.access/);
});

test("fresh editing evidence validates access and supplied lock flags before acceptance", () => {
  const malformedEditing = [
    { status: "fresh" },
    { status: "fresh", access: "admin" },
    { status: "fresh", access: "edit", locked: "true" },
    { status: "fresh", access: "temporary", locked: 1 },
    { status: "fresh", access: "view", locked: null },
  ];

  for (const editing of malformedEditing) {
    const state = beginPermissionRefresh(initialPermissionState("board-a"), "board-a", "request-1");
    const response = { boardId: "board-a", requestId: "request-1", evidence: facts({ editing }) };
    assert.throws(() => acceptPermissionResponse(state, response), /editing\.(access|locked)/);
    assert.throws(() => projectPermissionExplanation({ theme: "light", evidence: response.evidence }), /editing\.(access|locked)/);
  }
});
