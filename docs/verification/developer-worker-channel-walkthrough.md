# Follow a worker channel message offline

This walkthrough uses the repository's [`createFixtureWorkerChannelPair`](../../tests/support/fixture-worker-channel.mjs)
fixture. It is a manually stepped in-process model. It does not create a
`Worker`, a browser `MessageChannel`, or a scheduled task.

Run the example from the repository root with the installed Node 24 runtime.
The Python test below invokes the same marked program with a ten second child
timeout and compares its observations with independently written expectations.

## Run the example

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_developer_worker_channel_walkthrough.py -v
```

The program first posts a message carrying an `ArrayBuffer`. Posting clones
the value into the peer's queue immediately; listing the buffer in the transfer
array detaches the sender's buffer at that point. Posting does not call the
receiver's handler. `start()` enables delivery, and `deliverOne()` performs one
explicit delivery. The receiver therefore observes the original label and the
transferred bytes only after that call.

The second pair has a queue limit of two. Two posts fill the receiving queue;
the third throws before transferring its buffer. Starting that receiver still
does not drain the queue. Two calls to `deliverOne()` produce the recorded
`first`, `second` order. A third call reports that there is nothing to deliver.

In the closed-peer case, closing one endpoint leaves the other endpoint open,
but posting to the closed peer throws. Cleanup closes both endpoints and drops
the remaining queued item. These are outcomes of this fixture's implementation,
not claims about native worker ports.

<!-- worker-channel-example -->
```js
import { createFixtureWorkerChannelPair } from "./tests/support/fixture-worker-channel.mjs";

const result = {};
const pair = createFixtureWorkerChannelPair();
const events = [];
let received;
pair.port2.onmessage = (event) => {
  received = { label: event.data.label, bytes: [...new Uint8Array(event.data.buffer)] };
  events.push("received");
};
const source = new ArrayBuffer(3);
new Uint8Array(source).set([4, 5, 6]);
const payload = { label: "before post", buffer: source };
pair.port1.postMessage(payload, [source]);
payload.label = "after post";
result.posted = {
  senderBytes: source.byteLength,
  queued: pair.port2.queuedMessageCount,
  events: [...events],
};
pair.port2.start();
result.started = { delivered: false, events: [...events] };
result.delivery = {
  delivered: pair.port2.deliverOne(),
  received,
  events: [...events],
  queued: pair.port2.queuedMessageCount,
};

const full = createFixtureWorkerChannelPair({ maxQueueSize: 2 });
full.port1.postMessage("first");
full.port1.postMessage("second");
const overflowBuffer = new ArrayBuffer(4);
let overflowRejected = false;
try {
  full.port1.postMessage({ buffer: overflowBuffer }, [overflowBuffer]);
} catch (error) {
  overflowRejected = error instanceof RangeError;
}
const ordered = [];
full.port2.onmessage = (event) => ordered.push(event.data);
full.port2.start();
result.fullQueue = {
  overflowRejected,
  rejectedSenderBytes: overflowBuffer.byteLength,
  queuedBeforeDelivery: full.port2.queuedMessageCount,
  first: full.port2.deliverOne(),
  second: full.port2.deliverOne(),
  third: full.port2.deliverOne(),
  order: ordered,
};

const closed = createFixtureWorkerChannelPair();
closed.port2.postMessage("discarded by cleanup");
closed.port1.close();
let closedPeerRejected = false;
try {
  closed.port2.postMessage("cannot reach closed peer");
} catch (error) {
  closedPeerRejected = error.message === "Cannot post to a closed peer";
}
result.closedPeer = {
  senderClosed: closed.port1.isClosed,
  otherEndpointClosed: closed.port2.isClosed,
  postRejected: closedPeerRejected,
};
closed.port2.close();
full.port1.close();
full.port2.close();
result.cleanup = {
  closedQueue: closed.port2.queuedMessageCount,
  fullQueue: full.port2.queuedMessageCount,
  closedEndpoints: [closed.port1.isClosed, closed.port2.isClosed],
  fullEndpoints: [full.port1.isClosed, full.port2.isClosed],
};

console.log(JSON.stringify(result));
```

## What this establishes

The companion check runs the embedded Node program through Python using a
bounded subprocess. It asserts the queue counts, explicit delivery order,
closed-peer error, cleanup results, sender buffer detachment, and receiver
bytes independently of the values printed by the example. It also checks that
the local source link resolves.

This only exercises the installed fixture code in one Node process. It does
not test real workers, native structured-clone transfer behavior beyond what
Node's `structuredClone` does here, browser task scheduling, event-loop timing,
or Discord Activity behavior. Those need separate browser and platform runs.
