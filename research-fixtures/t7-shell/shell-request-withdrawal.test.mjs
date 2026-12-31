import assert from "node:assert/strict";
import test from "node:test";
import {
  activateWithdrawal,
  createWithdrawalFixture,
  focusReturnTarget,
  observeWithdrawal,
} from "./shell-request-withdrawal.mjs";

const pending = (requestId, overrides = {}) => ({
  requestId,
  connected: true,
  outcome: "pending",
  availableActions: ["request-withdrawal"],
  ...overrides,
});

test("available actions gate asking; asking does not confirm removal", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-1"));

  const result = activateWithdrawal(model, "board-a", { focusReturn: "request-1-actions" });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.request, {
    boardId: "board-a",
    requestId: "request-1",
    action: "request-withdrawal",
  });
  assert.equal(result.state.outcome, "withdrawal-requested");
  assert.notEqual(result.state.outcome, "removed");
});

test("repeated activation is suppressed until an observation settles the request", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-1"));
  assert.equal(activateWithdrawal(model, "board-a").accepted, true);
  const repeated = activateWithdrawal(model, "board-a");
  assert.equal(repeated.accepted, false);
  assert.equal(repeated.request, null);
  assert.equal(repeated.state.outcome, "withdrawal-requested");
});

test("confirmed removal clears the control and returns focus to its recorded target", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-1"));
  activateWithdrawal(model, "board-a", { focusReturn: "request-1-actions" });

  const state = observeWithdrawal(model, "board-a", pending("request-1", {
    outcome: "removed",
    availableActions: [],
  }));
  assert.equal(state.outcome, "removed");
  assert.equal(state.withdrawalControlVisible, false);
  assert.equal(focusReturnTarget(model, "board-a"), "request-1-actions");
});

test("a moderator decision that crosses an outstanding withdrawal is distinct", () => {
  for (const outcome of ["moderator-approved", "moderator-rejected"]) {
    const model = createWithdrawalFixture();
    observeWithdrawal(model, "board-a", pending("request-1"));
    activateWithdrawal(model, "board-a");

    const state = observeWithdrawal(model, "board-a", pending("request-1", {
      outcome,
      availableActions: [],
    }));
    assert.equal(state.outcome, outcome);
    assert.equal(state.withdrawalControlVisible, false);
    assert.equal(state.askedToWithdraw, true);
  }
});

test("disconnect after asking withdraws controls and leaves the outcome unknown", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-1"));
  activateWithdrawal(model, "board-a");

  const state = observeWithdrawal(model, "board-a", pending("request-1", {
    connected: false,
    outcome: "pending",
    availableActions: ["request-withdrawal"],
  }));
  assert.equal(state.outcome, "unknown");
  assert.equal(state.withdrawalControlVisible, false);
  assert.deepEqual(state.availableActions, []);
});

test("cancellation permits a new request and ignores a late old response", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-old"));
  activateWithdrawal(model, "board-a");
  observeWithdrawal(model, "board-a", pending("request-old", {
    outcome: "cancelled",
    availableActions: [],
  }));

  const next = observeWithdrawal(model, "board-a", pending("request-new"));
  assert.equal(next.requestId, "request-new");
  assert.equal(next.outcome, "pending");
  assert.equal(next.askedToWithdraw, false);
  assert.equal(activateWithdrawal(model, "board-a").request.requestId, "request-new");

  const afterLateResponse = observeWithdrawal(model, "board-a", pending("request-old", {
    outcome: "removed",
    availableActions: [],
  }));
  assert.equal(afterLateResponse.requestId, "request-new");
  assert.equal(afterLateResponse.outcome, "withdrawal-requested");
});

test("controls require an observed available action, even while connected", () => {
  const model = createWithdrawalFixture();
  const state = observeWithdrawal(model, "board-a", pending("request-1", {
    availableActions: [],
  }));
  assert.equal(state.withdrawalControlVisible, false);
  assert.equal(activateWithdrawal(model, "board-a").accepted, false);
});

test("boards keep independent requests, actions, outcomes, and focus targets", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-a"));
  observeWithdrawal(model, "board-b", pending("request-b"));
  activateWithdrawal(model, "board-a", { focusReturn: "actions-a" });

  const boardB = activateWithdrawal(model, "board-b", { focusReturn: "actions-b" });
  assert.equal(boardB.state.requestId, "request-b");
  assert.equal(boardB.state.outcome, "withdrawal-requested");
  const boardA = observeWithdrawal(model, "board-a", pending("request-a", {
    outcome: "removed",
    availableActions: [],
  }));
  assert.equal(boardA.outcome, "removed");
  assert.equal(focusReturnTarget(model, "board-a"), "actions-a");
  assert.equal(focusReturnTarget(model, "board-b"), "actions-b");
  assert.equal(observeWithdrawal(model, "board-b", pending("request-b")).outcome, "withdrawal-requested");
});

test("malformed or unsupported observations fail without changing state", () => {
  const model = createWithdrawalFixture();
  observeWithdrawal(model, "board-a", pending("request-1"));
  const before = observeWithdrawal(model, "board-a", pending("request-1"));

  assert.throws(() => observeWithdrawal(model, "board-a", pending("request-1", {
    availableActions: ["invented-write"],
  })), /availableActions/);
  assert.throws(() => observeWithdrawal(model, "board-a", pending("request-1", {
    outcome: "maybe-removed",
  })), /outcome/);
  const after = observeWithdrawal(model, "board-a", pending("request-1"));
  assert.deepEqual(after, before);
});
