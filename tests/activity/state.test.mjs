import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState, reduce, visible } from "../../apps/activity/src/state/save.ts";

const scope = { guildId: "g", boardId: "b", lineageId: "l", actorUserId: "u" };
const board = { ...scope, revision: "0", content: "original" };
const op = {
  version: 1,
  operationId: "op",
  boardId: "b",
  lineageId: "l",
  expectedPolicyGeneration: "2",
  baseRevision: "0",
  kind: "edit",
  payload: '{"text":"new"}',
};
const receipt = {
  version: 1,
  outcome: "accepted",
  operationId: "op",
  boardId: "b",
  lineageId: "l",
  revision: "1",
};
const send = (s, event) => reduce(s, event);
function ready() {
  return send(initialState(), { type: "open", scope, access: "editor", board });
}
function pending() {
  return send(send(ready(), { type: "edit", draft: "new" }), { type: "submit", operation: op });
}
test("draft and pending preserve accepted view, matching receipt saves without applying content", () => {
  const s = pending();
  assert.equal(visible(s).phase, "pending");
  assert.equal(visible(s).board.content, "original");
  const saved = send(s, {
    type: "receipt",
    scope,
    receipt,
    currentLineageId: "l",
    authorized: true,
  });
  assert.equal(visible(saved).phase, "saved");
  assert.equal(visible(saved).board.revision, "0");
  assert.equal(visible(saved).savedRevision, "1");
});
test("unknown, authorized retry reuses exact frozen intent, ambiguous denial stays unknown", () => {
  let s = send(pending(), { type: "interrupt" });
  assert.equal(visible(s).phase, "unknown");
  s = send(s, { type: "retry", authorized: false });
  assert.equal(visible(s).phase, "unknown");
  s = send(s, { type: "retry", authorized: true });
  assert.equal(visible(s).phase, "pending");
  assert.deepEqual(visible(s).operation, op);
  s = send(s, { type: "ambiguous" });
  assert.equal(visible(s).phase, "unknown");
});
test("definitive rejection preserves draft, invalid or unrelated results cannot settle", () => {
  let s = pending();
  for (const r of [
    { ...receipt, operationId: "other" },
    { ...receipt, version: 2 },
    { ...receipt, revision: "01" },
  ]) {
    assert.strictEqual(
      send(s, { type: "receipt", scope, receipt: r, currentLineageId: "l", authorized: true }),
      s,
    );
  }
  s = send(s, { type: "reject", scope, operationId: "op", authorized: true });
  assert.equal(visible(s).phase, "rejected");
  assert.equal(visible(s).draft, "new");
  assert.equal(visible(s).board.revision, "0");
});
test("read withdrawal hides state and blocks results until fresh authorization", () => {
  let s = send(pending(), { type: "withdraw" });
  assert.equal(visible(s).board, undefined);
  assert.equal(visible(s).draft, undefined);
  assert.strictEqual(
    send(s, { type: "receipt", scope, receipt, currentLineageId: "l", authorized: false }),
    s,
  );
  s = send(s, { type: "open", scope, access: "viewer", board });
  assert.equal(visible(s).phase, "unknown");
  s = send(s, { type: "receipt", scope, receipt, currentLineageId: "l", authorized: true });
  assert.equal(visible(s).phase, "saved");
});
test("scope switches isolate results, historical receipts never mark restored lineage saved", () => {
  const other = { ...scope, boardId: "c" };
  const otherBoard = { ...board, boardId: "c" };
  let s = send(pending(), { type: "open", scope: other, access: "editor", board: otherBoard });
  const before = visible(s);
  s = send(s, { type: "receipt", scope, receipt, currentLineageId: "l", authorized: true });
  assert.deepEqual(visible(s), before);
  let h = send(pending(), { type: "interrupt" });
  h = send(h, { type: "receipt", scope, receipt, currentLineageId: "new", authorized: true });
  assert.notEqual(visible(h).phase, "saved");
});
test("viewer cannot edit or submit and actor changes clear retained operations", () => {
  let s = send(initialState(), { type: "open", scope, access: "viewer", board });
  assert.strictEqual(send(s, { type: "edit", draft: "x" }), s);
  assert.strictEqual(send(s, { type: "submit", operation: op }), s);
  s = send(pending(), {
    type: "open",
    scope: { ...scope, actorUserId: "v" },
    access: "viewer",
    board: { ...board, actorUserId: "v" },
  });
  s = send(s, { type: "open", scope, access: "editor", board });
  assert.equal(visible(s).phase, "ready");
});

test("stale rejection and denied late result cannot settle a newer intent", () => {
  const s = pending();
  assert.strictEqual(send(s, { type: "reject", scope, operationId: "old", authorized: true }), s);
  assert.strictEqual(
    send(s, {
      type: "receipt",
      scope: { ...scope, guildId: "other" },
      receipt,
      currentLineageId: "l",
      authorized: true,
    }),
    s,
  );
  assert.strictEqual(
    send(s, { type: "receipt", scope, receipt, currentLineageId: "l", authorized: false }),
    s,
  );
});
