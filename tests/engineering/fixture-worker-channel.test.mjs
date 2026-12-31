import assert from "node:assert/strict";
import test from "node:test";
import { createFixtureWorkerChannelPair } from "../support/fixture-worker-channel.mjs";

test("clones at enqueue and transfers the fixture-owned buffer to the receiver", () => {
  const { port1, port2 } = createFixtureWorkerChannelPair();
  let received;
  port2.onmessage = (event) => {
    received = event.data;
  };

  const buffer = new ArrayBuffer(3);
  new Uint8Array(buffer).set([4, 5, 6]);
  const data = { label: "before enqueue", buffer };
  port1.postMessage(data, [buffer]);
  data.label = "after enqueue";

  assert.equal(buffer.byteLength, 0);
  assert.equal(port2.queuedMessageCount, 1);
  assert.equal(port2.deliverOne(), false);
  port2.start();
  assert.equal(port2.deliverOne(), true);
  assert.equal(received.label, "before enqueue");
  assert.deepEqual([...new Uint8Array(received.buffer)], [4, 5, 6]);
});

test("a failed structured clone leaves the source buffer attached and queues nothing", () => {
  const { port1, port2 } = createFixtureWorkerChannelPair();
  const buffer = new ArrayBuffer(2);

  assert.throws(() => port1.postMessage({ buffer, callback() {} }, [buffer]));
  assert.equal(buffer.byteLength, 2);
  assert.equal(port2.queuedMessageCount, 0);
});

test("a full destination queue rejects before transferring the next source buffer", () => {
  const { port1, port2 } = createFixtureWorkerChannelPair({ maxQueueSize: 1 });
  port1.postMessage("first");
  const buffer = new ArrayBuffer(4);

  assert.throws(() => port1.postMessage({ buffer }, [buffer]), /queue is full/u);
  assert.equal(buffer.byteLength, 4);
  assert.equal(port2.queuedMessageCount, 1);
});

test("callbacks may post a reply without implicitly delivering it", () => {
  const { port1, port2 } = createFixtureWorkerChannelPair();
  let reply;
  port2.onmessage = (event) => {
    assert.equal(event.data, "request");
    port2.postMessage("reply");
  };
  port1.onmessage = (event) => {
    reply = event.data;
  };
  port1.start();
  port2.start();
  port1.postMessage("request");

  assert.equal(port2.deliverOne(), true);
  assert.equal(reply, undefined);
  assert.equal(port1.queuedMessageCount, 1);
  assert.equal(port1.deliverOne(), true);
  assert.equal(reply, "reply");
});

test("close during delivery drops remaining messages and closes only that endpoint", () => {
  const { port1, port2 } = createFixtureWorkerChannelPair();
  const received = [];
  port2.onmessage = (event) => {
    received.push(event.data);
    port2.close();
  };
  port2.start();
  port1.postMessage("first");
  port1.postMessage("second");

  assert.equal(port2.deliverOne(), true);
  assert.deepEqual(received, ["first"]);
  assert.equal(port2.queuedMessageCount, 0);
  assert.equal(port2.deliverOne(), false);
  assert.throws(() => port2.postMessage("closed sender"), /closed/u);
  assert.throws(() => port1.postMessage("closed receiver"), /closed/u);
  assert.equal(port1.isClosed, false);
});

test("queue bounds are independent between pairs and in each direction", () => {
  const first = createFixtureWorkerChannelPair({ maxQueueSize: 1 });
  const second = createFixtureWorkerChannelPair({ maxQueueSize: 1 });
  first.port1.postMessage("to first receiver");
  first.port2.postMessage("to second receiver");

  assert.equal(first.port1.queuedMessageCount, 1);
  assert.equal(first.port2.queuedMessageCount, 1);
  assert.throws(() => first.port1.postMessage("full"), /queue is full/u);
  assert.doesNotThrow(() => second.port1.postMessage("isolated"));
  assert.equal(second.port2.queuedMessageCount, 1);
});
