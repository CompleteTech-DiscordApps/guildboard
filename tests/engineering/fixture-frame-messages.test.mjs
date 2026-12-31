import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureFrameMessages } from "../support/fixture-frame-messages.mjs";

test("delivers cloned messages on explicit steps with stable endpoint identities", () => {
  const frames = createFixtureFrameMessages();
  const received = [];
  frames.child.addEventListener("message", (event) => received.push(event));
  const payload = { nested: { values: [1, 2] } };

  frames.parent.postMessage(payload, frames.child.origin);
  payload.nested.values.push(3);
  assert.equal(frames.pendingCount, 1);
  assert.equal(received.length, 0);
  assert.equal(frames.deliverNext(), true);
  assert.deepEqual(received[0].data, { nested: { values: [1, 2] } });
  assert.equal(received[0].origin, frames.parent.origin);
  assert.equal(received[0].source, frames.parent.source);
  assert.equal(frames.deliverNext(), false);
  frames.dispose();
});

test("checks target origin when delivered and preserves the sender origin at send time", () => {
  const frames = createFixtureFrameMessages();
  const events = [];
  frames.child.addEventListener("message", (event) => events.push(event));

  frames.parent.postMessage("before-navigation", frames.child.origin);
  const oldParentOrigin = frames.parent.origin;
  frames.parent.navigate("https://parent-next.fixture.test");
  frames.child.navigate("https://child-next.fixture.test");
  assert.equal(frames.deliverNext(), true);
  assert.deepEqual(events, []);

  const sendOrigin = frames.parent.origin;
  frames.parent.postMessage("sender-origin-snapshot", frames.child.origin);
  frames.parent.navigate("https://parent-final.fixture.test");
  assert.equal(frames.deliverNext(), true);
  assert.equal(events[0].data, "sender-origin-snapshot");
  assert.equal(events[0].origin, sendOrigin);
  assert.equal(events[0].source, frames.parent.source);

  frames.parent.postMessage("after-navigation", frames.child.origin);
  assert.equal(frames.deliverNext(), true);
  assert.equal(events.length, 2);
  assert.equal(events[1].data, "after-navigation");
  assert.equal(events[1].origin, frames.parent.origin);
  assert.notEqual(events[1].origin, oldParentOrigin);
  assert.equal(events[1].source, frames.parent.source);
  frames.dispose();
});

test("supports wildcard targets and listener removal before delivery", () => {
  const frames = createFixtureFrameMessages();
  const received = [];
  const listener = (event) => received.push(event.data);
  frames.child.addEventListener("message", listener);
  frames.child.removeEventListener("message", listener);
  frames.parent.postMessage("ignored", frames.child.origin);
  assert.equal(frames.deliverNext(), true);
  assert.deepEqual(received, []);
  frames.child.addEventListener("message", listener);
  frames.parent.postMessage("wildcard", "*");

  assert.equal(frames.deliverNext(), true);
  assert.deepEqual(received, ["wildcard"]);
  frames.dispose();
});

test("rejects unsupported clone values without consuming queue capacity", () => {
  const frames = createFixtureFrameMessages({ maxQueueSize: 1 });
  assert.throws(() => frames.parent.postMessage(() => {}, frames.child.origin));
  assert.equal(frames.pendingCount, 0);
  frames.parent.postMessage({ ok: true }, frames.child.origin);
  assert.throws(
    () => frames.parent.postMessage("full", frames.child.origin),
    /queue is full/,
  );
  assert.equal(frames.pendingCount, 1);
  assert.equal(frames.deliverNext(), true);
  assert.equal(frames.pendingCount, 0);
  frames.dispose();
});

test("disposing during dispatch stops remaining listeners and clears queued events", () => {
  const frames = createFixtureFrameMessages();
  const events = [];
  frames.child.addEventListener("message", () => {
    events.push("first");
    frames.dispose();
  });
  frames.child.addEventListener("message", () => events.push("second"));
  frames.parent.postMessage("dispatch", frames.child.origin);
  frames.parent.postMessage("queued", frames.child.origin);

  assert.equal(frames.deliverNext(), true);
  assert.deepEqual(events, ["first"]);
  assert.equal(frames.pendingCount, 0);
  assert.equal(frames.deliverNext(), false);
  assert.throws(
    () => frames.parent.postMessage("late", frames.child.origin),
    /disposed/,
  );
  frames.dispose();
});

test("keeps instances isolated and teardown idempotent", () => {
  const first = createFixtureFrameMessages();
  const second = createFixtureFrameMessages();
  const firstEvents = [];
  const secondEvents = [];
  first.child.addEventListener("message", (event) => firstEvents.push(event.data));
  second.child.addEventListener("message", (event) => secondEvents.push(event.data));
  first.parent.postMessage("first", first.child.origin);
  second.parent.postMessage("second", second.child.origin);

  first.dispose();
  first.dispose();
  assert.equal(first.pendingCount, 0);
  assert.equal(second.pendingCount, 1);
  assert.equal(second.deliverNext(), true);
  assert.deepEqual(firstEvents, []);
  assert.deepEqual(secondEvents, ["second"]);
  assert.equal(first.deliverNext(), false);
  assert.throws(() => first.child.addEventListener("message", () => {}), /disposed/);
  second.dispose();
});

test("validates options, origins, listeners, and delivery targets", () => {
  assert.throws(() => createFixtureFrameMessages({ maxQueueSize: 0 }), TypeError);
  assert.throws(() => createFixtureFrameMessages({ parentOrigin: "" }), TypeError);
  const frames = createFixtureFrameMessages();
  assert.throws(() => frames.parent.addEventListener("load", () => {}), TypeError);
  assert.throws(() => frames.parent.addEventListener("message", null), TypeError);
  assert.throws(() => frames.parent.navigate(""), TypeError);
  assert.throws(() => frames.parent.postMessage("bad", ""), TypeError);
  frames.dispose();
});
