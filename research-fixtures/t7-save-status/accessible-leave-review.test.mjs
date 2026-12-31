import assert from "node:assert/strict";
import { test } from "node:test";
import { AccessibleLeaveReview } from "./accessible-leave-review.mjs";

function fixture() {
  return new AccessibleLeaveReview([
    { id: "board-a", revision: "7", text: "Saved A" },
    { id: "board-b", revision: "7", text: "Saved B" },
    { id: "board-c", revision: "2", text: "Saved C" },
  ], "board-a");
}

function operationAndReceipt(model, boardId, text) {
  model.edit(text);
  const operation = model.sendSave();
  return { operation, receipt: { version: 1, outcome: "accepted", operationId: operation.operationId,
    boardId, revision: String(BigInt(operation.baseRevision) + 1n) } };
}

test("leave prompt names local discard and makes clear a sent request is not cancelled", () => {
  const model = fixture();
  model.edit("Local draft");
  const prompt = model.requestLeave("board-b");
  assert.equal(prompt.heading, "Leave this board?");
  assert.equal(prompt.keepAction, "Keep editing");
  assert.equal(prompt.leaveAction, "Leave and discard local draft");
  assert.match(prompt.message, /local draft will be discarded/);
  assert.match(prompt.message, /cannot cancel it/);
  assert.equal(model.view().status, "Unsaved local draft.");
});

test("Escape dismisses the prompt and preserves the draft", () => {
  const model = fixture();
  model.edit("Keep me");
  model.requestLeave("board-b");
  assert.equal(model.keydown("Escape"), true);
  assert.equal(model.view().prompt, null);
  assert.equal(model.view().text, "Keep me");
  assert.equal(model.view().boardId, "board-a");
});

test("repeated navigation changes the destination and rejects an obsolete confirmation", () => {
  const model = fixture();
  model.edit("Draft");
  const first = model.requestLeave("board-b");
  const second = model.requestLeave("board-c");
  assert.equal(second.destinationId, "board-c");
  assert.notEqual(second.generation, first.generation);
  assert.deepEqual(model.confirmLeave(first.generation), { navigated: false, reason: "obsolete-confirmation" });
  assert.equal(model.view().boardId, "board-a");
  assert.equal(model.view().prompt.destinationId, "board-c");
  assert.equal(model.confirmLeave(second.generation).boardId, "board-c");
  assert.equal(model.board("board-a").text, "Saved A");
});

test("matching receipt while prompt is open settles only its board and leaving does not cancel it", () => {
  const model = fixture();
  const { operation, receipt } = operationAndReceipt(model, "board-a", "Sent draft");
  model.requestLeave("board-b");
  assert.equal(model.receiveReceipt({ ...receipt, operationId: "unrelated" }), false);
  assert.equal(model.view().prompt.destinationId, "board-b");
  assert.equal(model.receiveReceipt(receipt), true);
  assert.equal(model.view().prompt.destinationId, "board-b");
  const result = model.confirmLeave();
  assert.equal(result.discardedLocalInput, true);
  assert.equal(result.sentRequestCancelled, false);
  assert.equal(model.view().boardId, "board-b");
  assert.equal(model.board("board-a").operation, null);
  assert.equal(model.board("board-a").revision, "8");
  assert.equal(operation.boardId, "board-a");
});

test("definitive rejection while prompt is open preserves the draft until explicit leave", () => {
  const model = fixture();
  const { operation } = operationAndReceipt(model, "board-a", "Rejected later");
  model.requestLeave("board-b");
  assert.equal(model.receiveRejection("board-a", operation.operationId), false);
  assert.equal(model.receiveRejection("board-a", operation.operationId, { definitivePrecommit: true }), true);
  assert.equal(model.view().prompt.destinationId, "board-b");
  assert.match(model.view().status, /rejected/);
  model.confirmLeave();
  assert.equal(model.view().boardId, "board-b");
  assert.equal(model.board("board-a").text, "Saved A");
});

test("read access loss while prompt is open withdraws protected state and blocks confirmation", () => {
  const model = fixture();
  model.edit("Private draft");
  const prompt = model.requestLeave("board-b");
  model.loseReadAccess("board-a");
  assert.equal(model.view().boardId, "board-b");
  assert.equal(model.view().prompt, null);
  assert.equal(model.board("board-a").text, "");
  assert.deepEqual(model.confirmLeave(prompt.generation), { navigated: false, reason: "obsolete-confirmation" });
});

test("unknown request leaves local input separately and retry reuses the frozen operation", () => {
  const model = fixture();
  const original = model.sendSave();
  assert.equal(original, null);
  const { operation } = operationAndReceipt(model, "board-a", "Request may have saved");
  model.interruptSave();
  assert.match(model.view().status, /does not cancel/);
  model.requestLeave("board-b");
  model.confirmLeave();
  assert.equal(model.board("board-a").text, "Saved A");
  assert.equal(model.board("board-a").operation.status, "unknown");
  model.requestLeave("board-a");
  assert.equal(model.view().boardId, "board-a");
  const uncertainPrompt = model.requestLeave("board-c");
  assert.match(uncertainPrompt.message, /cannot cancel it/);
  model.confirmLeave();
  assert.equal(model.view().boardId, "board-c");
  model.requestLeave("board-a");
  assert.equal(model.view().boardId, "board-a");
  assert.equal(model.reconnect(), true);
  const retried = model.retrySave();
  assert.deepEqual(retried, { ...operation, status: "pending" });
});

test("boards with equal revisions keep receipts and drafts scoped by board identity", () => {
  const model = fixture();
  const { receipt } = operationAndReceipt(model, "board-a", "A revision eight");
  model.requestLeave("board-b");
  model.confirmLeave();
  const { operation: bOperation } = operationAndReceipt(model, "board-b", "B revision eight");
  assert.equal(bOperation.baseRevision, "7");
  assert.equal(model.receiveReceipt({ ...receipt, boardId: "board-b" }), false);
  assert.equal(model.board("board-b").revision, "7");
  assert.equal(model.receiveReceipt(receipt), true);
  assert.equal(model.board("board-a").revision, "8");
  assert.equal(model.board("board-b").revision, "7");
});

