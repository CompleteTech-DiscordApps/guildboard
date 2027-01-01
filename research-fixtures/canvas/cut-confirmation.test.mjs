import assert from "node:assert/strict";
import { test } from "node:test";
import { createClipboardPort } from "../../tests/support/clipboard-port.mjs";
import { createCutConfirmation } from "./cut-confirmation.mjs";

function context() {
  const record = (elementRevision, x) => ({
    elementRevision, editable: true, isDeleted: false, element: { points: [[x, 0]] },
  });
  return {
    scope: { guildId: "guild", boardId: "board", lineageId: "line", accessPeriod: "visit-1" },
    canWrite: true,
    selectedIds: ["b", "a"],
    scene: new Map([
      ["a", record("9007199254740993", 1)],
      ["b", record("7", 2)],
      ["c", record("7", 3)],
    ]),
  };
}

function fixture() {
  const current = context();
  const { createClient, driver } = createClipboardPort();
  const client = createClient();
  const payloads = [];
  const getContext = () => current;
  function writeClipboard(payload) {
    payloads.push(payload);
    // Arbitrary test bytes. The fixture leaves clipboard formats to its caller.
    return client.write("text/plain", Uint8Array.of(42));
  }
  const { begin } = createCutConfirmation({ getContext, writeClipboard });
  return { current, driver, client, payloads, getContext, writeClipboard, begin };
}

function pendingWrite(driver) {
  const pending = driver.pending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].operation, "write");
  return pending[0].id;
}

test("only a successful write can propose the entire original selection, without applying it", async () => {
  const { current, begin, driver, payloads } = fixture();
  const before = structuredClone(current);
  const cut = begin();
  const id = pendingWrite(driver);
  let settled = false;
  cut.completion.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.deepEqual(current, before);
  assert.equal(payloads.length, 1);
  assert.deepEqual(payloads[0], [
    { id: "b", elementRevision: "7", element: { points: [[2, 0]] } },
    { id: "a", elementRevision: "9007199254740993", element: { points: [[1, 0]] } },
  ]);

  // A writer cannot retarget the proposal or edit the accepted scene through its copy.
  payloads[0][0].id = "c";
  payloads[0][1].elementRevision = "8";
  payloads[0][0].element.points[0][0] = 40;
  payloads[0].pop();
  assert.deepEqual(current, before);

  assert.equal(driver.resolve(id), true);
  const result = await cut.completion;
  assert.deepEqual(result, {
    status: "proposed",
    proposal: {
      scope: before.scope,
      remove: [
        { id: "b", expectedElementRevision: "7" },
        { id: "a", expectedElementRevision: "9007199254740993" },
      ],
    },
  });
  assert.equal(driver.resolve(id), false);
  assert.equal(driver.fail(id), false);
  cut.cancel();
  assert.equal(await cut.completion, result);
  assert.equal(driver.metadata().counts.reads, 0);
  assert.deepEqual(current, before);
  current.scope.boardId = "later";
  current.scene.get("b").elementRevision = "10";
  assert.deepEqual(result.proposal.scope, before.scope);
  assert.equal(result.proposal.remove[0].expectedElementRevision, "7");
});

test("a remote edit leaves the pending clipboard payload detached in both directions", async () => {
  const { current, begin, driver, payloads } = fixture();
  const { completion } = begin();
  const captured = structuredClone(payloads[0]);
  const a = current.scene.get("a");
  a.element.points[0][0] = 12;
  a.elementRevision = "9007199254740992";
  assert.deepEqual(payloads[0], captured);
  driver.resolve(pendingWrite(driver));
  assert.deepEqual(await completion, { status: "stale" });
  assert.deepEqual(payloads[0], captured);
  assert.equal(a.element.points[0][0], 12);
});

test("reordering the same IDs and revising an unselected element preserve eligibility", async () => {
  const { current, begin, driver } = fixture();
  const { completion } = begin();
  current.selectedIds.reverse();
  current.scene.get("c").elementRevision = "8";
  const before = structuredClone(current);
  driver.resolve(pendingWrite(driver));
  const { proposal } = await completion;
  assert.deepEqual(proposal.remove.map(({ id }) => id), ["b", "a"]);
  assert.deepEqual(current, before);
});

const ineligible = {
  "no write access": state => { state.canWrite = false; },
  "one read-only member": state => { state.scene.get("a").editable = false; },
  "missing editability": state => { delete state.scene.get("a").editable; },
  "remote deletion": state => { state.scene.get("a").isDeleted = true; },
  "vanished member": state => { state.scene.delete("b"); },
  "missing element data": state => { delete state.scene.get("a").element; },
  "missing revision": state => { delete state.scene.get("a").elementRevision; },
  "invalid revision": state => { state.scene.get("a").elementRevision = "0"; },
  "exhausted revision": state => { state.scene.get("a").elementRevision = "18446744073709551615"; },
  "missing access period": state => { delete state.scope.accessPeriod; },
  "empty selection": state => { state.selectedIds = []; },
  "duplicate ID": state => { state.selectedIds[1] = "b"; },
  "over 100 elements": state => {
    state.selectedIds = Array.from({ length: 101 }, (_, i) => String(i));
    for (const id of state.selectedIds) state.scene.set(id, state.scene.get("a"));
  },
};

for (const [reason, change] of Object.entries(ineligible)) {
  test(`no clipboard access for an ineligible selection with ${reason}`, async () => {
    const { current, begin, driver, payloads } = fixture();
    change(current);
    const before = structuredClone(current);
    const { completion } = begin();
    assert.deepEqual(payloads, []);
    assert.equal(driver.metadata().counts.writes, 0);
    assert.deepEqual(await completion, { status: "ineligible" });
    assert.deepEqual(current, before);
  });
}

const stale = {
  ...ineligible,
  "one fewer ID": state => { state.selectedIds.pop(); },
  "one additional ID": state => { state.selectedIds.push("c"); },
  "one replacement with the same revision": state => { state.selectedIds[0] = "c"; },
  "swapped revisions": state => {
    state.scene.get("b").elementRevision = "9007199254740993";
    state.scene.get("a").elementRevision = "7";
  },
  "foreign guild with colliding IDs": state => { state.scope.guildId = "other"; },
  "different board": state => { state.scope.boardId = "other"; },
  "restored lineage": state => { state.scope.lineageId = "restored"; },
  "access withdrawn and regranted": state => {
    state.canWrite = false;
    state.scope.accessPeriod = "new-grant";
    state.canWrite = true;
  },
  "return to the same board": state => {
    state.scope.boardId = "away";
    state.scope.boardId = "board";
    state.scope.accessPeriod = "visit-2";
  },
};

for (const [reason, change] of Object.entries(stale)) {
  test(`no partial proposal after ${reason}`, async () => {
    const { current, begin, driver } = fixture();
    const { completion } = begin();
    change(current);
    const before = structuredClone(current);
    driver.resolve(pendingWrite(driver));
    assert.deepEqual(await completion, { status: "stale" });
    assert.deepEqual(current, before);
  });
}

for (const failure of ["deny", "fail", "dispose"]) {
  test(`a pending write that ends in ${failure} cannot remove anything`, async () => {
    const { current, client, begin, driver } = fixture();
    const before = structuredClone(current);
    const { completion } = begin();
    const id = pendingWrite(driver);
    if (failure === "dispose") client.dispose();
    else driver[failure](id);
    assert.deepEqual(await completion, { status: "unavailable" });
    assert.equal(driver.resolve(id), false);
    assert.deepEqual(current, before);
  });
}

test("unavailable, thrown and unconfirmed writes fail without exposing clipboard errors", async () => {
  const { current, getContext } = fixture();
  const before = structuredClone(current);
  for (const writeClipboard of [
    undefined,
    () => { throw new Error("synthetic clipboard content"); },
    () => undefined,
    async () => false,
  ]) {
    const { begin } = createCutConfirmation({ getContext, writeClipboard });
    assert.deepEqual(await begin().completion, { status: "unavailable" });
    assert.deepEqual(current, before);
  }
});

test("an unreadable context prevents both capture and confirmation", async () => {
  const { current, driver, writeClipboard, payloads } = fixture();
  let readable = false;
  const { begin } = createCutConfirmation({
    getContext() {
      if (!readable) throw new Error("context unavailable");
      return current;
    },
    writeClipboard,
  });
  assert.deepEqual(await begin().completion, { status: "ineligible" });
  assert.deepEqual(payloads, []);
  readable = true;
  const { completion } = begin();
  driver.resolve(pendingWrite(driver));
  readable = false;
  assert.deepEqual(await completion, { status: "stale" });
  assert.deepEqual(current, context());
});

test("a late write failure cannot retire a newer gesture on another selection", async () => {
  const { current, driver, begin } = fixture();
  const first = begin();
  const oldId = pendingWrite(driver);
  current.selectedIds = ["c"];
  const second = begin();
  driver.fail(oldId);
  assert.deepEqual(await first.completion, { status: "stale" });
  driver.resolve(pendingWrite(driver));
  const { proposal } = await second.completion;
  assert.deepEqual(proposal.remove, [{ id: "c", expectedElementRevision: "7" }]);
  assert.deepEqual(current.scene, context().scene);
});

test("cancellation settles without waiting for a write and cannot cancel the next cut", async () => {
  const { current, begin, driver } = fixture();
  const first = begin();
  const oldId = pendingWrite(driver);
  first.cancel();
  assert.deepEqual(await first.completion, { status: "cancelled" });
  current.selectedIds = ["c"];
  const second = begin();
  first.cancel();
  assert.equal(driver.resolve(oldId), true);
  driver.resolve(pendingWrite(driver));
  const { proposal } = await second.completion;
  assert.deepEqual(proposal.remove, [{ id: "c", expectedElementRevision: "7" }]);
  assert.deepEqual(await first.completion, { status: "cancelled" });
  assert.deepEqual(current.scene, context().scene);
});

for (const olderFirst of [true, false]) {
  test(`only the latest cut can win for identical selections (older first = ${olderFirst})`, async () => {
    const { current, begin, driver } = fixture();
    const first = begin();
    const second = begin();
    const [older, newer] = driver.pending();
    driver.resolve(olderFirst ? older.id : newer.id);
    await Promise.resolve();
    driver.resolve(olderFirst ? newer.id : older.id);
    assert.deepEqual(await first.completion, { status: "stale" });
    assert.equal((await second.completion).status, "proposed");
    assert.deepEqual(current, context());
  });
}

test("a duplicate success callback and a late failure trigger only one recheck", async () => {
  const { current, driver, writeClipboard } = fixture();
  let reads = 0;
  const { begin } = createCutConfirmation({
    getContext() { reads++; return current; },
    writeClipboard(payload) {
      const barrier = writeClipboard(payload);
      return {
        then(succeed, fail) {
          barrier.then(() => { succeed(); succeed(); fail(new Error("late")); }, fail);
        },
      };
    },
  });
  const { completion } = begin();
  driver.resolve(pendingWrite(driver));
  assert.equal((await completion).status, "proposed");
  assert.equal(reads, 2);
  assert.deepEqual(current, context());
});
