import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createTestTabMessages } from "../support/tab-messages.mjs";

function fixture(options) {
  const clock = createTestClock();
  const messages = createTestTabMessages(clock, options);
  const environment = {};
  const channel = (name = "notes", origin = "https://guildboard.test", env = environment) =>
    messages.createChannel({ environment: env, origin, name });
  return { clock, messages, environment, channel };
}

test("scopes delivery to environment, origin, and channel name across two senders", () => {
  const { clock, messages, channel } = fixture();
  const first = channel();
  const second = channel();
  const peer = channel();
  const otherName = channel("other");
  const otherOrigin = channel("notes", "https://other.test");
  const otherEnvironment = channel("notes", "https://guildboard.test", {});
  const received = [];
  for (const target of [first, second, peer, otherName, otherOrigin, otherEnvironment]) {
    target.onmessage = ({ data }) => received.push([target, data]);
  }

  first.postMessage({ from: "first" });
  second.postMessage({ from: "second" });
  assert.equal(messages.pendingCount(), 4);
  assert.equal(clock.advanceBy(0), 4);
  assert.deepEqual(received, [
    [second, { from: "first" }],
    [peer, { from: "first" }],
    [first, { from: "second" }],
    [peer, { from: "second" }],
  ]);
  assert.equal(messages.pendingCount(), 0);
  assert.equal(messages.closeAll(), true);
});

test("snapshots at send time and isolates each recipient copy from listener mutation", () => {
  const { clock, channel } = fixture();
  const sender = channel();
  const mutator = channel();
  const observer = channel();
  const source = { nested: { value: 1 } };
  let observed;
  mutator.onmessage = ({ data }) => {
    data.nested.value = 9;
  };
  observer.onmessage = ({ data }) => {
    observed = data;
  };

  sender.postMessage(source);
  source.nested.value = 2;
  clock.runAll();

  assert.equal(observed.nested.value, 1);
  assert.equal(source.nested.value, 2);
});

test("skips listeners removed or cleared by close during delivery, like native BroadcastChannel", async () => {
  const { clock, channel } = fixture();
  const sender = channel();
  const recipient = channel();
  const calls = [];
  const removed = () => calls.push("removed");
  recipient.addEventListener("message", () => {
    calls.push("first");
    recipient.removeEventListener("message", removed);
  });
  recipient.addEventListener("message", removed);
  sender.postMessage("remove");
  clock.runAll();
  assert.deepEqual(calls, ["first"]);

  const closingSender = channel();
  const closingRecipient = channel();
  const closeCalls = [];
  closingRecipient.addEventListener("message", () => {
    closeCalls.push("first");
    closingRecipient.close();
  });
  closingRecipient.addEventListener("message", () => closeCalls.push("after close"));
  closingSender.postMessage("close");
  clock.runAll();
  assert.deepEqual(closeCalls, ["first"]);

  const nativeName = `guildboard-listener-removal-${process.pid}-${Date.now()}`;
  const nativeSender = new BroadcastChannel(nativeName);
  const nativeReceiver = new BroadcastChannel(nativeName);
  const nativeCalls = [];
  let resolveNative;
  const nativeDelivered = new Promise((resolve) => {
    resolveNative = resolve;
  });
  const nativeRemoved = () => nativeCalls.push("removed");
  nativeReceiver.addEventListener("message", () => {
    nativeCalls.push("first");
    nativeReceiver.removeEventListener("message", nativeRemoved);
    resolveNative();
  });
  nativeReceiver.addEventListener("message", nativeRemoved);
  nativeSender.postMessage("remove");
  try {
    await nativeDelivered;
    assert.deepEqual(nativeCalls, ["first"]);
  } finally {
    nativeSender.close();
    nativeReceiver.close();
  }
});

test("closing a recipient before delivery cancels its queued message", () => {
  const { clock, messages, channel } = fixture();
  const sender = channel();
  const recipient = channel();
  let called = false;
  recipient.onmessage = () => {
    called = true;
  };
  sender.postMessage("queued");
  recipient.close();
  assert.equal(messages.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  clock.runAll();
  assert.equal(called, false);
  assert.equal(messages.closeAll(), true);
});

test("rejects unsupported structured-clone values without queue or timer side effects", () => {
  const { clock, messages, channel } = fixture();
  const sender = channel();
  const recipient = channel();
  assert.throws(() => sender.postMessage(() => {}), { name: "DataCloneError" });
  assert.equal(messages.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(recipient.closed, false);
  messages.closeAll();
});

test("queue exhaustion refuses the whole broadcast without scheduling a partial delivery", () => {
  const { clock, messages, channel } = fixture({ maxPending: 1 });
  const sender = channel();
  channel();
  channel();
  assert.throws(() => sender.postMessage({ safe: true }), /capacity/);
  assert.equal(messages.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(messages.closeAll(), true);
});

test("complete teardown closes every channel and cancels all pending deliveries", () => {
  const { clock, messages, channel } = fixture();
  const sender = channel();
  const one = channel();
  const two = channel();
  sender.postMessage("pending");
  assert.equal(messages.pendingCount(), 2);
  assert.equal(messages.closeAll(), true);
  assert.equal(messages.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(sender.closed, true);
  assert.equal(one.closed, true);
  assert.equal(two.closed, true);
});
