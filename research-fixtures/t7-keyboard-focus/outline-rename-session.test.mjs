import assert from "node:assert/strict";
import test from "node:test";
import { createOutlineRenameSession, transitionOutlineRename } from "./outline-rename-session.mjs";

const rows = (...entries) => entries.map(([id, text]) => ({ id, text }));
const start = (boardId = "board-a", initialRows = rows(["r1", "Draft"], ["r2", "Draft"]), rowId = "r1") =>
  createOutlineRenameSession({ boardId, rows: initialRows, rowId }).state;
const send = (state, event) => transitionOutlineRename(state, event);

test("starts editing one duplicate-labeled row by identity and separates text, draft, focus and confirmation", () => {
  const result = createOutlineRenameSession({ boardId: "board-a", rows: rows(["r1", "same"], ["r2", "same"]), rowId: "r2" });

  assert.equal(result.state.originalText, "same");
  assert.deepEqual(result.state.draft, { text: "same", selectionStart: 4, selectionEnd: 4 });
  assert.equal(result.state.activeRowId, "r2");
  assert.equal(result.state.pendingConfirmation, null);
  assert.equal(result.focusId, "rename:r2");
  assert.equal(result.announcement, "Editing same");
});

test("uses the existing selected-range fixture and a validation failure preserves the draft", () => {
  const initial = start("board-a", rows(["r1", "alpha beta"]));
  const edited = send({ ...initial, draft: { text: "alpha beta", selectionStart: 6, selectionEnd: 10 } }, { type: "edit", replacement: "gamma" });
  assert.equal(edited.state.draft.text, "alpha gamma");
  assert.equal(edited.state.draft.selectionStart, 11);
  const failed = send(edited.state, { type: "request-confirmation", confirmationId: "c1", valid: false });
  assert.equal(failed.state.pendingConfirmation, null);
  assert.equal(failed.state.draft.text, "alpha gamma");
  assert.equal(failed.announcement, "Rename validation failed");
});

test("cancel restores navigation to the same row and does not change its accepted text", () => {
  const initial = start("board-a", rows(["r1", "before"], ["r2", "neighbor"]));
  const edited = send(initial, { type: "edit", replacement: "after" }).state;
  const canceled = send(edited, { type: "cancel" });

  assert.equal(canceled.state.rows[0].text, "before");
  assert.equal(canceled.state.rows[1].text, "neighbor");
  assert.equal(canceled.state.activeRowId, null);
  assert.equal(canceled.state.draft, null);
  assert.equal(canceled.focusId, "row:r1");
  assert.match(canceled.announcement, /canceled/);
});

test("confirmation is pending separately and accepted result updates only the targeted row", () => {
  const initial = start("board-a", rows(["r1", "one"], ["r2", "two"]));
  const edited = send(initial, { type: "edit", replacement: " changed" }).state;
  const pending = send(edited, { type: "request-confirmation", confirmationId: "confirm-1", valid: true });
  assert.deepEqual(pending.state.pendingConfirmation, { id: "confirm-1", rowId: "r1", text: "one changed" });
  assert.equal(pending.state.rows[0].text, "one");
  const confirmed = send(pending.state, { type: "confirmation-result", confirmationId: "confirm-1", accepted: true });

  assert.deepEqual(confirmed.state.rows, rows(["r1", "one changed"], ["r2", "two"]));
  assert.equal(confirmed.state.activeRowId, null);
  assert.equal(confirmed.state.pendingConfirmation, null);
  assert.equal(confirmed.focusId, "row:r1");
  assert.equal(confirmed.announcement, "Renamed to one changed");
});

test("edits are rejected while confirmation is pending and the submitted text is accepted intact", () => {
  const initial = start("board-a", rows(["r1", "before"], ["r2", "neighbor"]));
  const edited = send(initial, { type: "edit", replacement: " first" }).state;
  const pending = send(edited, { type: "request-confirmation", confirmationId: "locked", valid: true });
  const attemptedEdit = send(pending.state, { type: "edit", replacement: " second" });

  assert.equal(attemptedEdit.state.draft.text, "before first");
  assert.deepEqual(attemptedEdit.state.pendingConfirmation, { id: "locked", rowId: "r1", text: "before first" });
  assert.equal(attemptedEdit.announcement, "Rename confirmation pending");
  const confirmed = send(attemptedEdit.state, { type: "confirmation-result", confirmationId: "locked", accepted: true });
  assert.equal(confirmed.state.rows[0].text, "before first");
  assert.equal(confirmed.state.draft, null);
});

test("accepted remote rename updates the row while preserving an in-progress draft", () => {
  const edited = send(start("board-a", rows(["r1", "before"])), { type: "edit", replacement: " local" }).state;
  const remote = send(edited, { type: "remote-rename", rowId: "r1", text: "remote" });

  assert.equal(remote.state.originalText, "before");
  assert.equal(remote.state.draft.text, "before local");
  assert.equal(remote.state.rows[0].text, "remote");
  assert.equal(remote.state.activeRowId, "r1");
  assert.equal(remote.focusId, "rename:r1");
  assert.equal(remote.announcement, "Row changed remotely; draft preserved");
});

test("late confirmation after cancellation is ignored and cannot rename a neighbor", () => {
  const initial = start("board-a", rows(["r1", "first"], ["r2", "second"]));
  const pending = send(initial, { type: "request-confirmation", confirmationId: "late", valid: true }).state;
  const canceled = send(pending, { type: "cancel" }).state;
  const late = send(canceled, { type: "confirmation-result", confirmationId: "late", accepted: true });

  assert.deepEqual(late.state.rows, rows(["r1", "first"], ["r2", "second"]));
  assert.equal(late.state.activeRowId, null);
  assert.equal(late.state.pendingConfirmation, null);
  assert.equal(late.focusId, "row:r1");
  assert.equal(late.announcement, "Ignored stale rename confirmation");
});

test("removing the edited row clears the session and focuses the outline without shifting text", () => {
  const initial = start("board-a", rows(["r1", "first"], ["r2", "second"]));
  const pending = send(initial, { type: "request-confirmation", confirmationId: "c", valid: true }).state;
  const removed = send(pending, { type: "remove-row", rowId: "r1" });
  const late = send(removed.state, { type: "confirmation-result", confirmationId: "c", accepted: true });

  assert.deepEqual(removed.state.rows, rows(["r2", "second"]));
  assert.equal(removed.state.draft, null);
  assert.equal(removed.state.activeRowId, null);
  assert.equal(removed.focusId, "outline");
  assert.deepEqual(late.state.rows, rows(["r2", "second"]));
  assert.equal(late.state.announcement, "Ignored stale rename confirmation");
});

test("removing a row that still owns navigation focus moves focus to a surviving row or outline", () => {
  const canceled = send(start("board-a", rows(["r1", "first"], ["r2", "second"])), { type: "cancel" }).state;
  const afterCancel = send(canceled, { type: "remove-row", rowId: "r1" });
  assert.deepEqual(afterCancel.state.rows, rows(["r2", "second"]));
  assert.equal(afterCancel.focusId, "row:r2");

  const initial = start("board-a", rows(["r1", "first"]));
  const pending = send(initial, { type: "request-confirmation", confirmationId: "done", valid: true }).state;
  const confirmed = send(pending, { type: "confirmation-result", confirmationId: "done", accepted: true }).state;
  const noRows = send(confirmed, { type: "remove-row", rowId: "r1" });
  assert.deepEqual(noRows.state.rows, []);
  assert.equal(noRows.focusId, "outline");
});

test("read-only transition cancels editing and prevents later draft changes or confirmation", () => {
  const edited = send(start(), { type: "edit", replacement: " changed" }).state;
  const locked = send(edited, { type: "read-only", value: true });
  const noEdit = send(locked.state, { type: "edit", replacement: "bad" });
  const noConfirm = send(locked.state, { type: "request-confirmation", confirmationId: "c", valid: true });

  assert.equal(locked.state.draft, null);
  assert.equal(locked.state.activeRowId, null);
  assert.equal(locked.state.readOnly, true);
  assert.equal(locked.focusId, "outline");
  assert.equal(noEdit.state.rows[0].text, "Draft");
  assert.equal(noEdit.state.pendingConfirmation, null);
  assert.equal(noConfirm.state.pendingConfirmation, null);
});

test("same row IDs and labels stay isolated between boards", () => {
  const boardA = send(start("board-a", rows(["r1", "same"], ["r2", "neighbor"])), { type: "edit", replacement: " A" }).state;
  const wrongBoard = send(boardA, { type: "remote-rename", boardId: "board-b", rowId: "r1", text: "foreign" });
  const boardB = start("board-b", rows(["r1", "same"], ["r2", "neighbor"]));

  assert.equal(wrongBoard.state, boardA);
  assert.equal(wrongBoard.focusId, null);
  assert.equal(boardA.draft.text, "same A");
  assert.equal(boardA.rows[0].text, "same");
  assert.equal(boardB.draft.text, "same");
  assert.equal(boardB.rows[0].text, "same");
});

test("missing, malformed and duplicate rows fail closed; confirmation failures keep the draft", () => {
  for (const options of [
    { boardId: "board-a", rows: [], rowId: "r1" },
    { boardId: "board-a", rows: rows(["r1", "x"], ["r1", "y"]), rowId: "r1" },
    { boardId: "board-a", rows: [{ id: "r1", text: 1 }], rowId: "r1" },
  ]) assert.equal(createOutlineRenameSession(options).state, null);
  const initial = start();
  const failed = send(initial, { type: "confirmation-result", confirmationId: "unknown", accepted: true });
  assert.equal(failed.state.draft.text, "Draft");
  assert.equal(failed.state.rows[0].text, "Draft");
  assert.equal(failed.state.pendingConfirmation, null);
});
