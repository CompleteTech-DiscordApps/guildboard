import test from "node:test";
import assert from "node:assert/strict";
import { createPasteContext } from "./paste-context.mjs";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function offer(text) {
  return { types: ["text/plain"], getData(type) {
    assert.equal(type, "text/plain");
    return text;
  } };
}

function context(overrides = {}) {
  return {
    boardId: "board-a",
    selection: ["element-a"],
    target: { id: "text-a", exists: true, editable: true },
    canWrite: true,
    draft: { text: "before", revision: 4 },
    ...overrides,
  };
}

function harness(reads, initial = context()) {
  let current = structuredClone(initial);
  const applied = [];
  const errors = [];
  const controller = createPasteContext({
    clipboardPort: { read: () => reads.shift().promise },
    getContext: () => current,
    applyDraft: value => applied.push(value),
    reportError: value => errors.push(value),
    limits: { maxBytes: 100, maxLines: 20 },
  });
  return {
    controller, applied, errors,
    replaceCurrent(value) { current = value; },
    current: () => current,
  };
}

test("stale selection cannot replace a changed draft or target another board", async () => {
  const read = deferred();
  const h = harness([read]);
  const attempt = h.controller.begin();
  h.replaceCurrent(context({
    boardId: "board-b",
    selection: ["element-b"],
    target: { id: "text-b", exists: true, editable: true },
    draft: { text: "new local draft", revision: 5 },
  }));

  read.resolve(offer("late clipboard value"));

  assert.deepEqual(await attempt.completion, { status: "stale" });
  assert.deepEqual(h.applied, []);
  assert.deepEqual(h.errors, []);
  assert.equal(h.current().draft.text, "new local draft");
});

test("overlapping reads resolving in reverse order only apply the current attempt", async () => {
  const older = deferred();
  const newer = deferred();
  const h = harness([older, newer]);
  const first = h.controller.begin();
  const second = h.controller.begin();

  newer.resolve(offer("newest"));
  assert.equal((await second.completion).status, "applied");
  older.resolve(offer("older"));

  assert.deepEqual(await first.completion, { status: "stale" });
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].draft.text, "newest");
});

test("permission withdrawal makes a pending result stale without feedback", async () => {
  const read = deferred();
  const h = harness([read]);
  const attempt = h.controller.begin();
  h.replaceCurrent(context({ canWrite: false }));
  read.resolve(offer("must not apply"));

  assert.deepEqual(await attempt.completion, { status: "stale" });
  assert.deepEqual(h.applied, []);
  assert.deepEqual(h.errors, []);
});

test("target removal makes a pending result stale", async () => {
  const read = deferred();
  const h = harness([read]);
  const attempt = h.controller.begin();
  h.replaceCurrent(context({ target: { id: "text-a", exists: false, editable: false } }));
  read.resolve(offer("must not apply"));

  assert.deepEqual(await attempt.completion, { status: "stale" });
  assert.deepEqual(h.applied, []);
});

test("explicit cancellation fences the pending read", async () => {
  const read = deferred();
  const h = harness([read]);
  const attempt = h.controller.begin();
  attempt.cancel();
  read.resolve(offer("cancelled value"));

  assert.deepEqual(await attempt.completion, { status: "stale" });
  assert.deepEqual(h.applied, []);
  assert.deepEqual(h.errors, []);
});

test("unchanged eligible context receives one detached plain-text draft", async () => {
  const read = deferred();
  const h = harness([read]);
  const attempt = h.controller.begin();
  read.resolve(offer("plain text\nonly"));

  const result = await attempt.completion;
  assert.deepEqual(result, {
    status: "applied", boardId: "board-a", targetId: "text-a", draft: { text: "plain text\nonly" },
  });
  assert.equal(h.applied.length, 1);
  assert.deepEqual(h.applied[0], {
    boardId: "board-a", targetId: "text-a", draft: { text: "plain text\nonly" },
  });
  assert.notEqual(h.applied[0].draft, result.draft);
  assert.deepEqual(h.errors, []);
});

test("clipboard failure feedback never includes clipboard or exception text", async () => {
  const read = deferred();
  const h = harness([read]);
  const attempt = h.controller.begin();
  read.reject(new Error("secret clipboard contents"));

  assert.deepEqual(await attempt.completion, { status: "error", code: "PASTE_UNAVAILABLE" });
  assert.deepEqual(h.errors, [{ code: "PASTE_UNAVAILABLE" }]);
  assert.equal(JSON.stringify(h.errors).includes("secret clipboard contents"), false);
  assert.deepEqual(h.applied, []);
});
