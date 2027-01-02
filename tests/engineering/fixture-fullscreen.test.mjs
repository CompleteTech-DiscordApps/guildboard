import { test } from "node:test";
import assert from "node:assert/strict";
import { createFullscreenDocument } from "../support/fixture-fullscreen.mjs";

function observe(promise) {
  return promise.then(
    (value) => ({ status: "fulfilled", value }),
    (error) => ({ status: "rejected", error }),
  );
}

test("entry separates request, change event, and promise completion", async () => {
  const document = createFullscreenDocument();
  const element = { textContent: "private element contents" };
  const changes = [];
  document.onChange((current) => changes.push(current));

  const entry = document.requestEntry(element);
  const result = observe(entry.promise);
  assert.equal(document.currentElement, null);
  assert.deepEqual(document.pendingOperations, [{ id: entry.id, type: "enter" }]);
  assert.equal(document.step(entry.id, "change"), true);
  assert.equal(document.currentElement, element);
  assert.deepEqual(changes, [element]);
  assert.equal(document.step(entry.id, "resolve"), true);
  assert.deepEqual(await result, { status: "fulfilled", value: undefined });
  assert.equal(document.step(entry.id, "resolve"), false);
  assert.deepEqual(document.pendingOperations, []);
});

test("promise completion can precede the change event", async () => {
  const document = createFullscreenDocument();
  const element = { id: "late-change" };
  const changes = [];
  document.onChange((current) => changes.push(current));
  const entry = document.requestEntry(element);

  assert.equal(document.step(entry.id, "resolve"), true);
  await entry.promise;
  assert.equal(document.currentElement, null);
  assert.deepEqual(changes, []);
  assert.deepEqual(document.pendingOperations, [{ id: entry.id, type: "enter" }]);
  assert.equal(document.step(entry.id, "change"), true);
  assert.equal(document.currentElement, element);
  assert.deepEqual(changes, [element]);
  assert.deepEqual(document.pendingOperations, []);
});

test("exit requested during entry cancels entry and preserves the prior state", async () => {
  const current = { id: "already-active" };
  const document = createFullscreenDocument({ currentElement: current });

  const entry = document.requestEntry({ id: "new-target" });
  const entryResult = observe(entry.promise);
  const exit = document.requestExit();
  const exitResult = observe(exit.promise);
  assert.equal((await entryResult).status, "rejected");
  assert.equal(document.currentElement, current);
  assert.equal(document.step(entry.id, "change"), false);
  assert.equal(document.step(exit.id, "change"), true);
  assert.equal(document.currentElement, null);
  assert.equal(document.step(exit.id, "resolve"), true);
  assert.equal((await exitResult).status, "fulfilled");
});

test("exit cancels a resolved entry whose change event has not fired", async () => {
  const current = { id: "already-active" };
  const document = createFullscreenDocument({ currentElement: current, maxPendingOperations: 1 });
  const entry = document.requestEntry({ id: "resolved-entry" });
  await document.step(entry.id, "resolve");
  assert.equal(document.pendingOperations.length, 1);

  const exit = document.requestExit();
  assert.deepEqual(document.pendingOperations, [{ id: exit.id, type: "exit" }]);
  assert.equal(document.step(entry.id, "change"), false);
  assert.equal(document.currentElement, current);
  assert.equal(document.step(exit.id, "change"), true);
  assert.equal(document.currentElement, null);
  assert.equal(document.step(exit.id, "resolve"), true);
  await exit.promise;
});

test("replacement removes a resolved entry before its late change event", async () => {
  const document = createFullscreenDocument();
  const first = document.requestEntry({ id: "resolved-first" });
  assert.equal(document.step(first.id, "resolve"), true);
  await first.promise;

  const secondTarget = { id: "replacement" };
  const second = document.requestEntry(secondTarget);
  assert.deepEqual(document.pendingOperations, [{ id: second.id, type: "enter" }]);
  assert.equal(document.step(first.id, "change"), false);
  assert.equal(document.step(second.id, "change"), true);
  assert.equal(document.currentElement, secondTarget);
  document.step(second.id, "resolve");
  await second.promise;
});

test("a replaced entry target rejects the old request and ignores its completion", async () => {
  const document = createFullscreenDocument();
  const first = document.requestEntry({ id: "first" });
  const firstResult = observe(first.promise);
  const secondTarget = { id: "second" };
  const second = document.requestEntry(secondTarget);
  const secondResult = observe(second.promise);

  assert.equal((await firstResult).status, "rejected");
  assert.equal(document.step(first.id, "change"), false);
  assert.deepEqual(document.pendingOperations, [{ id: second.id, type: "enter" }]);
  document.step(second.id, "change");
  document.step(second.id, "resolve");
  assert.equal((await secondResult).status, "fulfilled");
  assert.equal(document.currentElement, secondTarget);
});

test("rejection leaves the current element intact", async () => {
  const current = { id: "active" };
  const document = createFullscreenDocument({ currentElement: current });
  const entry = document.requestEntry({ id: "next" });
  const result = observe(entry.promise);

  assert.equal(document.step(entry.id, "reject"), true);
  assert.equal(document.currentElement, current);
  assert.equal((await result).status, "rejected");
  assert.equal(document.step(entry.id, "change"), false);
});

test("two fake documents switch independently", async () => {
  const firstDocument = createFullscreenDocument();
  const secondDocument = createFullscreenDocument();
  const firstElement = { id: "first-document" };
  const secondElement = { id: "second-document" };
  const first = firstDocument.requestEntry(firstElement);
  const second = secondDocument.requestEntry(secondElement);

  firstDocument.step(first.id, "change");
  firstDocument.step(first.id, "resolve");
  assert.equal(firstDocument.currentElement, firstElement);
  assert.equal(secondDocument.currentElement, null);
  secondDocument.step(second.id, "change");
  secondDocument.step(second.id, "resolve");
  assert.equal(firstDocument.currentElement, firstElement);
  assert.equal(secondDocument.currentElement, secondElement);
  await Promise.all([first.promise, second.promise]);
});

test("external exit is an independently stepped change and duplicate steps are inert", () => {
  const current = { id: "active" };
  const document = createFullscreenDocument({ currentElement: current });
  const changes = [];
  document.onChange((element) => changes.push(element));
  const external = document.externalExit();

  assert.equal(document.currentElement, current);
  assert.equal(document.step(external, "change"), true);
  assert.equal(document.currentElement, null);
  assert.equal(document.step(external, "change"), false);
  assert.deepEqual(changes, [null]);
});

test("disposal rejects pending requests, clears listeners, and bounds retained operations", async () => {
  const document = createFullscreenDocument({ maxPendingOperations: 2 });
  const changes = [];
  const unsubscribe = document.onChange((element) => changes.push(element));
  const first = document.requestEntry({ id: "one" });
  const firstResult = observe(first.promise);
  const second = document.externalExit();
  assert.throws(() => document.externalExit(), { code: "CAPACITY" });

  unsubscribe();
  document.dispose();
  assert.equal((await firstResult).status, "rejected");
  assert.deepEqual(document.pendingOperations, []);
  assert.equal(document.listenerCount, 0);
  assert.equal(document.step(first.id, "change"), false);
  assert.equal(document.step(second, "change"), false);
  assert.deepEqual(changes, []);
});
