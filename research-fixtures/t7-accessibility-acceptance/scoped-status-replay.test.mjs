import assert from "node:assert/strict";
import { test } from "node:test";

import { createScopedStatusReplay } from "./scoped-status-replay.mjs";

const original = Object.freeze({
  guildId: "101",
  actorUserId: "201",
  boardId: "board-a",
  lineageId: "first",
  revision: "7",
  fresh: true,
  readAccess: true,
  writeAccess: true,
});
const restored = { ...original, lineageId: "second", revision: "0" };
const cleared = { visibleStatus: null, accessibleSummary: null };

// The T7 shell's six receipt fields. Authority and local lifetime are separate.
function receipt(scope, operationId = "op", revision = String(BigInt(scope.revision) + 1n)) {
  return Object.freeze({
    version: 1,
    boardId: scope.boardId,
    lineageId: scope.lineageId,
    operationId,
    revision,
    outcome: "accepted",
  });
}

function submit(replay, view, operationId = "op") {
  assert.equal(replay.apply(view, { type: "edit" }), true);
  assert.equal(replay.apply(view, { type: "submit", operationId }), true);
}

function checkStatus(replay, view, status, savedRevision = null, operationId = null) {
  const { visibleStatus, accessibleSummary } = replay.query(view);
  assert.equal(visibleStatus, status);
  assert.equal(accessibleSummary.status, status);
  assert.equal(accessibleSummary.savedRevision, savedRevision);
  assert.equal(accessibleSummary.operationId, operationId);
  assert.ok(accessibleSummary.message.length > 0);
}

test("restore isolates reused operation IDs and settles an authorized historical receipt once", () => {
  const replay = createScopedStatusReplay();
  const old = replay.join(original);
  submit(replay, old);
  assert.equal(replay.apply(old, { type: "disconnect" }), true);
  checkStatus(replay, old, "unknown", null, "op");

  const view = replay.join(restored);
  assert.deepEqual(replay.query(old), cleared);
  assert.deepEqual(replay.query(view), cleared);
  submit(replay, view);
  const pending = replay.query(view);
  const announcePending = replay.announcement(view);
  const historical = receipt(original);

  assert.equal(replay.receive(old, original, historical), false);
  for (const change of [
    { fresh: false }, { readAccess: false }, { readAccess: "true" },
    { guildId: "102" }, { actorUserId: "202" }, { boardId: "other" }, { lineageId: "second" },
  ]) {
    assert.equal(replay.receive(view, { ...original, ...change }, historical), false);
  }
  for (const change of [
    { operationId: "unrelated" }, { boardId: "other" }, { lineageId: "second" },
    { revision: "7" }, { revision: "0" }, { revision: "08" }, { revision: "18446744073709551616" },
    { outcome: "rejected" }, { version: 2 },
  ]) {
    assert.equal(replay.receive(view, original, { ...historical, ...change }), false);
  }
  assert.deepEqual(replay.query(view), pending);
  assert.equal(replay.receive(view, { ...original, writeAccess: false }, historical), "historical");
  assert.equal(replay.receive(view, original, historical), false);
  assert.deepEqual(replay.query(old), cleared);
  assert.deepEqual(replay.query(view), pending);
  assert.equal(announcePending(), "A save is pending. Its outcome is not confirmed yet.");
  assert.equal(replay.announcement(view)(), null);
  assert.equal(replay.submissions(), 2);

  assert.equal(replay.receive(view, restored, receipt(restored)), "current");
  checkStatus(replay, view, "saved", "1");
  assert.equal(replay.announcement(view)(), "Revision 1 is saved.");
  assert.equal(replay.receive(view, restored, receipt(restored)), false);
  assert.equal(replay.announcement(view)(), null);
});

test("the same board, lineage, operation and revision in different guilds never share feedback", () => {
  const replay = createScopedStatusReplay();
  const other = { ...original, guildId: "102" };
  const first = replay.join(original);
  submit(replay, first);
  const late = replay.announcement(first);
  const second = replay.join(other);
  assert.deepEqual(replay.query(first), cleared);
  assert.deepEqual(replay.query(second), cleared);
  submit(replay, second);
  assert.equal(replay.apply(first, { type: "access-loss" }), false);
  assert.equal(replay.apply(first, { type: "edit" }), false);
  assert.equal(replay.receive(first, original, receipt(original)), false);
  assert.equal(replay.receive(second, original, receipt(original)), false);
  assert.equal(late(), null);
  checkStatus(replay, second, "pending", null, "op");
  assert.equal(replay.receive(second, other, receipt(other)), "current");
  checkStatus(replay, second, "saved", "8");

  const back = replay.join(original);
  assert.deepEqual(replay.query(second), cleared);
  checkStatus(replay, back, "unknown", null, "op");
  assert.equal(replay.submissions(), 2);
  assert.equal(replay.receive(back, original, receipt(original)), "current");
  checkStatus(replay, back, "saved", "8");
});

test("a delayed announcement cannot cross a rejoin even with identical visible text", () => {
  const replay = createScopedStatusReplay();
  const old = replay.join(original);
  submit(replay, old);
  assert.equal(replay.receive(old, original, receipt(original)), "current");
  const lateSave = replay.announcement(old);
  assert.equal(replay.retire(old), true);
  assert.deepEqual(replay.query(old), cleared);
  const next = replay.join({ ...original, revision: "8" });
  assert.deepEqual(replay.query(next), cleared);
  assert.equal(lateSave(), null);
  assert.equal(replay.retire(old), false);
  assert.equal(replay.apply(next, { type: "edit" }), true);
  const lateDraft = replay.announcement(next);
  const current = replay.join({ ...original, revision: "8" });
  assert.equal(replay.apply(current, { type: "edit" }), true);
  assert.equal(lateDraft(), null);
  assert.equal(replay.announcement(current)(), "New edits are not saved yet.");
  assert.equal(replay.announcement(current)(), null);
});

test("a fresh edit invalidates queued success and a newer draft survives a pending receipt", () => {
  const replay = createScopedStatusReplay();
  const view = replay.join(original);
  submit(replay, view);
  assert.equal(replay.receive(view, original, receipt(original)), "current");
  const lateSave = replay.announcement(view);
  assert.equal(replay.apply(view, { type: "edit" }), true);
  checkStatus(replay, view, "draft", "8");
  assert.equal(lateSave(), null);
  assert.match(replay.announcement(view)(), /New edits are not saved yet/);
  assert.equal(replay.apply(view, { type: "submit", operationId: "next" }), true);
  assert.equal(replay.apply(view, { type: "edit" }), true);
  assert.match(replay.query(view).accessibleSummary.message, /newer edits/i);
  assert.equal(replay.receive(view, original, receipt(original, "next", "9")), "current");
  checkStatus(replay, view, "draft", "9");
  assert.match(replay.announcement(view)(), /New edits are not saved yet/);
});

test("read withdrawal clears both channels and preserves uncertainty until a verified rejoin", () => {
  const replay = createScopedStatusReplay();
  const view = replay.join(original);
  submit(replay, view);
  const late = replay.announcement(view);
  assert.equal(replay.apply(view, { type: "access-loss" }), true);
  assert.deepEqual(replay.query(view), cleared);
  assert.equal(late(), null);
  assert.equal(replay.receive(view, original, receipt(original)), false);
  assert.equal(replay.apply(view, { type: "access-restored" }), false);
  for (const change of [{ fresh: false }, { readAccess: false }, { readAccess: 1 }]) {
    assert.equal(replay.join({ ...original, ...change }), null);
    assert.deepEqual(replay.query(view), cleared);
  }
  const reader = { ...original, writeAccess: false, revision: "10" };
  const back = replay.join(reader);
  checkStatus(replay, back, "unknown", null, "op");
  assert.doesNotMatch(replay.query(back).accessibleSummary.message, /retry/i);
  assert.equal(replay.apply(back, { type: "retry" }), false);
  assert.equal(replay.apply(back, { type: "edit" }), false);
  assert.equal(replay.receive(back, reader, receipt(original)), "current");
  checkStatus(replay, back, "saved", "8");
  assert.equal(replay.apply(back, { type: "access-loss" }), true);
  assert.deepEqual(replay.query(back), cleared);
  assert.deepEqual(replay.query(replay.join(reader)), cleared);
  assert.equal(replay.submissions(), 1);
});

test("only definitive precommit evidence for the matching attempt can report rejection", () => {
  const replay = createScopedStatusReplay();
  const view = replay.join(original);
  submit(replay, view);
  const reject = { type: "reject", operationId: "op", precommit: true };
  assert.equal(replay.apply(view, { ...reject, operationId: "other" }), false);
  checkStatus(replay, view, "pending", null, "op");
  assert.equal(replay.apply(view, { ...reject, precommit: false }), true);
  checkStatus(replay, view, "unknown", null, "op");
  assert.match(replay.announcement(view)(), /outcome is unknown/);
  assert.equal(replay.apply(view, reject), true);
  checkStatus(replay, view, "rejected");
  assert.match(replay.announcement(view)(), /rejected/i);
  assert.equal(replay.receive(view, original, receipt(original)), false);
  submit(replay, view, "corrected");
  assert.equal(replay.receive(view, original, receipt(original, "corrected")), "current");
  checkStatus(replay, view, "saved", "8");
});

test("queries and delayed reads never submit, including during an explicit retry", () => {
  const replay = createScopedStatusReplay();
  let view = replay.join(original);
  function repeat(expected, count) {
    assert.equal(replay.submissions(), count);
    const before = replay.query(view);
    assert.equal(before.visibleStatus, expected);
    for (let index = 0; index < 10; index++) {
      assert.deepEqual(replay.query(view), before);
      replay.announcement(view)();
    }
    assert.equal(replay.submissions(), count);
  }
  repeat(null, 0);
  submit(replay, view);
  repeat("pending", 1);
  assert.equal(replay.apply(view, { type: "disconnect" }), true);
  repeat("unknown", 1);
  assert.equal(replay.apply(view, { type: "retry" }), false);
  assert.doesNotMatch(replay.query(view).accessibleSummary.message, /retry/i);
  view = replay.join(original);
  repeat("unknown", 1);
  assert.match(replay.query(view).accessibleSummary.message, /retry/i);
  assert.equal(replay.apply(view, { type: "retry" }), true);
  repeat("pending", 2);
  checkStatus(replay, view, "pending", null, "op");
  assert.equal(replay.receive(view, original, receipt(original)), "current");
  repeat("saved", 2);
  assert.equal(replay.apply(view, { type: "edit" }), true);
  repeat("draft", 2);
  assert.equal(replay.retire(view), true);
  repeat(null, 2);
});

test("invalid inputs, mismatched releases and out-of-phase events have no side effects", () => {
  const replay = createScopedStatusReplay();
  for (const change of [
    { guildId: "" }, { boardId: " " }, { lineageId: 1 }, { actorUserId: undefined },
    { revision: "01" }, { revision: "18446744073709551616" }, { fresh: "true" },
  ]) {
    assert.equal(replay.join({ ...original, ...change }), null);
  }
  const context = { ...original };
  const view = replay.join(context);
  context.guildId = "102";
  assert.deepEqual(replay.query(null), cleared);
  assert.equal(replay.apply(view, { type: "submit", operationId: "op" }), false);
  assert.equal(replay.apply(view, { type: "edit", guildId: "102" }), false);
  assert.deepEqual(replay.query(view), cleared);
  submit(replay, view);
  const pending = replay.query(view);
  for (const event of [
    null, { type: "retry" }, { type: "submit", operationId: "op" },
    { type: "receipt", operationId: "op", revision: "8" },
    { type: "reject", operationId: "op", precommit: "true" },
  ]) {
    assert.equal(replay.apply(view, event), false);
  }
  for (const change of [
    { guildId: "102" }, { boardId: "other" }, { actorUserId: "202" },
    { lineageId: "third" }, { fresh: false }, { readAccess: false },
  ]) {
    assert.equal(replay.receive(view, { ...original, ...change }, receipt(original)), false);
  }
  for (const change of [
    { revision: 8 }, { revision: "08" }, { revision: "0" }, { revision: "7" },
    { revision: "18446744073709551616" },
    { operationId: "other" }, { boardId: "other" }, { lineageId: "third" },
    { version: 0 }, { outcome: "failed" }, { guildId: original.guildId },
  ]) {
    assert.equal(replay.receive(view, original, { ...receipt(original), ...change }), false);
  }
  assert.deepEqual(replay.query(view), pending);
  assert.equal(replay.submissions(), 1);
  assert.equal(replay.receive(view, original, receipt(original)), "current");
  checkStatus(replay, view, "saved", "8");
});

test("a verified actor change discards the previous actor's unresolved attempts", () => {
  for (const readAccess of [true, false]) {
    const replay = createScopedStatusReplay();
    const old = replay.join(original);
    submit(replay, old);
    const other = replay.join({ ...original, actorUserId: "202", readAccess });
    assert.deepEqual(replay.query(other), cleared);
    assert.equal(replay.receive(other, original, receipt(original)), false);
    const back = replay.join(original);
    assert.deepEqual(replay.query(back), cleared);
    assert.equal(replay.receive(back, original, receipt(original)), false);
    assert.equal(replay.submissions(), 1);
  }
});

test("the retry budget refuses excess submissions without evicting the first attempt", () => {
  const replay = createScopedStatusReplay();
  for (let index = 0; index < 8; index++) {
    submit(replay, replay.join({ ...original, lineageId: String(index) }));
  }
  const view = replay.join(restored);
  assert.equal(replay.apply(view, { type: "edit" }), true);
  assert.equal(replay.apply(view, { type: "submit", operationId: "op" }), false);
  checkStatus(replay, view, "draft");
  assert.equal(replay.submissions(), 8);
  const oldest = { ...original, lineageId: "0" };
  assert.equal(replay.receive(view, oldest, receipt(oldest)), "historical");
  checkStatus(replay, view, "draft");
  assert.equal(replay.apply(view, { type: "submit", operationId: "op" }), true);
  assert.equal(replay.submissions(), 9);
});

test("rejoin keeps only the pending attempt and refuses old callbacks for the same scope", () => {
  const replay = createScopedStatusReplay();
  const old = replay.join(original);
  submit(replay, old);
  assert.equal(replay.receive(old, original, receipt(original)), "current");
  submit(replay, old, "next");
  assert.equal(replay.apply(old, { type: "edit" }), true);
  const late = replay.announcement(old);
  assert.equal(replay.apply(old, { type: "access-loss" }), true);

  const next = { ...original, revision: "8" };
  const view = replay.join(next);
  const accepted = receipt(next, "next");
  assert.equal(late(), null);
  assert.equal(replay.receive(old, next, accepted), false);
  assert.equal(replay.apply(old, { type: "reject", operationId: "next", precommit: true }), false);
  checkStatus(replay, view, "unknown", null, "next");
  assert.equal(replay.apply(view, { type: "retry" }), true);
  checkStatus(replay, view, "pending", null, "next");
  assert.doesNotMatch(replay.query(view).accessibleSummary.message, /newer edits/i);
  assert.equal(replay.receive(view, next, accepted), "current");
  checkStatus(replay, view, "saved", "9");
  assert.equal(replay.submissions(), 3);
});

test("revision arithmetic stays exact at the unsigned 64-bit limit", () => {
  const replay = createScopedStatusReplay();
  const last = { ...original, revision: "18446744073709551614" };
  const view = replay.join(last);
  submit(replay, view);
  assert.equal(replay.receive(view, last, receipt(last)), "current");
  checkStatus(replay, view, "saved", "18446744073709551615");
  assert.equal(replay.apply(view, { type: "edit" }), true);
  assert.equal(replay.apply(view, { type: "submit", operationId: "overflow" }), false);
  checkStatus(replay, view, "draft", "18446744073709551615");
  assert.equal(replay.submissions(), 1);
});

test("matching receipts settle higher commit revisions and refuse non-advancing ones without throwing", () => {
  const replay = createScopedStatusReplay();
  const view = replay.join(original);
  submit(replay, view, "op");
  for (const bad of ["0", "7", "09", "18446744073709551616", 9]) {
    assert.equal(replay.receive(view, original, receipt(original, "op", bad)), false);
  }
  checkStatus(replay, view, "pending", null, "op");
  assert.equal(replay.receive(view, original, receipt(original, "op", "9")), "current");
  checkStatus(replay, view, "saved", "9");
  assert.equal(replay.announcement(view)(), "Revision 9 is saved.");

  submit(replay, view, "next");
  assert.equal(replay.apply(view, { type: "edit" }), true);
  for (const stale of ["0", "8", "9", "010", "18446744073709551616"]) {
    assert.equal(replay.receive(view, original, receipt(original, "next", stale)), false);
  }
  checkStatus(replay, view, "pending", "9", "next");
  assert.equal(replay.receive(view, original, receipt(original, "next", "11")), "current");
  checkStatus(replay, view, "draft", "11");
  assert.match(replay.announcement(view)(), /New edits are not saved yet/);

  const retryReplay = createScopedStatusReplay();
  const first = retryReplay.join(original);
  submit(retryReplay, first, "retry-op");
  assert.equal(retryReplay.apply(first, { type: "disconnect" }), true);
  const rejoined = retryReplay.join(original);
  assert.equal(retryReplay.apply(rejoined, { type: "retry" }), true);
  assert.equal(retryReplay.receive(rejoined, original, receipt(original, "retry-op", "9")), "current");
  checkStatus(retryReplay, rejoined, "saved", "9");
  assert.equal(retryReplay.submissions(), 2);

  const histReplay = createScopedStatusReplay();
  submit(histReplay, histReplay.join(original), "hist-op");
  const restoredView = histReplay.join(restored);
  submit(histReplay, restoredView, "cur-op");
  assert.equal(histReplay.receive(restoredView, original, receipt(original, "hist-op", "7")), false);
  assert.equal(histReplay.receive(restoredView, original, receipt(original, "hist-op", "9")), "historical");
  assert.equal(histReplay.receive(restoredView, original, receipt(original, "hist-op", "9")), false);
  checkStatus(histReplay, restoredView, "pending", null, "cur-op");
  assert.equal(histReplay.receive(restoredView, restored, receipt(restored, "cur-op", "0")), false);
  assert.equal(histReplay.receive(restoredView, restored, receipt(restored, "cur-op", "3")), "current");
  checkStatus(histReplay, restoredView, "saved", "3");
});

test("rejoining an unresolved save queues a fresh announcement once while retired callbacks stay silent", () => {
  const replay = createScopedStatusReplay();
  const old = replay.join(original);
  submit(replay, old);
  const latePending = replay.announcement(old);
  assert.equal(replay.apply(old, { type: "disconnect" }), true);
  const lateDisconnect = replay.announcement(old);

  const rejoined = replay.join(original);
  assert.equal(latePending(), null);
  assert.equal(lateDisconnect(), null);
  checkStatus(replay, rejoined, "unknown", null, "op");
  assert.equal(
    replay.announcement(rejoined)(),
    "The save outcome is unknown. Retry the same operation to check its receipt.",
  );
  assert.equal(replay.announcement(rejoined)(), null);

  assert.equal(replay.retire(rejoined), true);
  const afterRetire = replay.join(original);
  const staleReconnect = replay.announcement(afterRetire);
  assert.equal(replay.apply(afterRetire, { type: "retry" }), true);
  assert.equal(staleReconnect(), null);
  assert.equal(
    replay.announcement(afterRetire)(),
    "A save is pending. Its outcome is not confirmed yet.",
  );

  assert.equal(replay.apply(afterRetire, { type: "access-loss" }), true);
  const reader = replay.join({ ...original, writeAccess: false });
  checkStatus(replay, reader, "unknown", null, "op");
  assert.equal(replay.announcement(reader)(), "The save outcome is unknown.");
  assert.equal(replay.announcement(reader)(), null);

  const other = replay.join(restored);
  assert.deepEqual(replay.query(other), cleared);
  assert.equal(replay.announcement(other)(), null);

  const back = replay.join(original);
  checkStatus(replay, back, "unknown", null, "op");
  assert.equal(
    replay.announcement(back)(),
    "The save outcome is unknown. Retry the same operation to check its receipt.",
  );
  assert.equal(replay.announcement(back)(), null);

  assert.equal(replay.receive(back, original, receipt(original)), "current");
  assert.equal(replay.announcement(back)(), "Revision 8 is saved.");
  const clean = replay.join({ ...original, revision: "8" });
  assert.deepEqual(replay.query(clean), cleared);
  assert.equal(replay.announcement(clean)(), null);
});
