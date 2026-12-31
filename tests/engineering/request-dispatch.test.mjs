import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequestDispatch, RequestDispatchError } from "../support/request-dispatch.mjs";

function reply(label, chunks = [label]) {
  return { chunks };
}

test("matches exact method and destination and consumes each script step once", async () => {
  const dispatch = createRequestDispatch({
    steps: [
      { method: "GET", destination: "https://fixture.invalid/a", label: "a", response: reply("a") },
      { method: "POST", destination: "https://fixture.invalid/a", label: "post", response: reply("post") },
    ],
  });
  assert.equal(await (await dispatch.fetch("https://fixture.invalid/a")).text(), "a");
  assert.equal(
    await (await dispatch.fetch("https://fixture.invalid/a", { method: "POST" })).text(),
    "post",
  );
  await assert.rejects(dispatch.fetch("https://fixture.invalid/a"), RequestDispatchError);
  assert.deepEqual(dispatch.observe(), {
    dispatched: 2,
    unexpected: 1,
    abortedBeforeDispatch: 0,
    cancelledWhileHeld: 0,
    released: 0,
    pending: 0,
    unused: 0,
    labels: ["a", "post"],
  });
  assert.throws(() => dispatch.assertComplete(), /[Uu]nexpected/);
});

test("a method or destination mismatch is unexpected and leaves its step available", async () => {
  const dispatch = createRequestDispatch({
    steps: [
      { method: "GET", destination: "https://fixture.invalid/exact", label: "exact", response: reply("exact") },
    ],
  });
  await assert.rejects(dispatch.fetch("https://fixture.invalid/other"), RequestDispatchError);
  await assert.rejects(
    dispatch.fetch("https://fixture.invalid/exact", { method: "POST" }),
    RequestDispatchError,
  );
  assert.equal(dispatch.observe().unexpected, 2);
  assert.equal(dispatch.observe().unused, 1);
  assert.equal(await (await dispatch.fetch("https://fixture.invalid/exact")).text(), "exact");
  assert.equal(dispatch.observe().unused, 0);
});

test("concurrent destinations match independently and releases can be reversed", async () => {
  const dispatch = createRequestDispatch({
    steps: [
      { method: "GET", destination: "https://fixture.invalid/left", label: "left", response: reply("left"), hold: true },
      { method: "GET", destination: "https://fixture.invalid/right", label: "right", response: reply("right"), hold: true },
    ],
  });
  const left = dispatch.fetch("https://fixture.invalid/left");
  const right = dispatch.fetch("https://fixture.invalid/right");
  assert.equal(dispatch.observe().pending, 2);
  assert.equal(dispatch.release("right"), true);
  assert.equal(await (await right).text(), "right");
  assert.equal(dispatch.release("left"), true);
  assert.equal(await (await left).text(), "left");
  assert.equal(dispatch.release("left"), false);
  dispatch.assertComplete();
  assert.equal(dispatch.observe().pending, 0);
});

test("an already-aborted request is not dispatched or consumed", async () => {
  const dispatch = createRequestDispatch({
    steps: [{ method: "GET", destination: "https://fixture.invalid/a", label: "a", response: reply("a") }],
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(dispatch.fetch("https://fixture.invalid/a", { signal: controller.signal }), {
    name: "AbortError",
  });
  assert.equal(dispatch.observe().abortedBeforeDispatch, 1);
  assert.equal(dispatch.observe().unused, 1);
  assert.equal(await (await dispatch.fetch("https://fixture.invalid/a")).text(), "a");
  dispatch.assertComplete();
});

test("abort while held cancels the wait and consumes only that step", async () => {
  const dispatch = createRequestDispatch({
    steps: [{ method: "GET", destination: "https://fixture.invalid/a", label: "a", response: reply("a"), hold: true }],
  });
  const controller = new AbortController();
  const pending = dispatch.fetch("https://fixture.invalid/a", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(dispatch.observe().cancelledWhileHeld, 1);
  assert.equal(dispatch.observe().pending, 0);
  assert.equal(dispatch.release("a"), false);
  dispatch.assertComplete();
});

test("close rejects outstanding waits and reports unused steps", async () => {
  const dispatch = createRequestDispatch({
    steps: [
      { method: "GET", destination: "https://fixture.invalid/a", label: "waiting", response: reply("waiting"), hold: true },
      { method: "GET", destination: "https://fixture.invalid/b", label: "unused", response: reply("unused") },
    ],
  });
  const pending = dispatch.fetch("https://fixture.invalid/a");
  dispatch.close();
  await assert.rejects(pending, /closed/);
  assert.equal(dispatch.observe().pending, 0);
  assert.equal(dispatch.observe().unused, 1);
  assert.throws(() => dispatch.assertComplete(), /[Uu]nused/);
});

test("instances are isolated", async () => {
  const first = createRequestDispatch({
    steps: [{ method: "GET", destination: "https://fixture.invalid/a", label: "first", response: reply("first"), hold: true }],
  });
  const second = createRequestDispatch({
    steps: [{ method: "GET", destination: "https://fixture.invalid/a", label: "second", response: reply("second") }],
  });
  const pending = first.fetch("https://fixture.invalid/a");
  assert.equal(await (await second.fetch("https://fixture.invalid/a")).text(), "second");
  assert.equal(second.release("first"), false);
  assert.equal(first.observe().pending, 1);
  first.release("first");
  assert.equal(await (await pending).text(), "first");
  first.assertComplete();
  second.assertComplete();
});

