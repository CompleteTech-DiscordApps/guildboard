import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFixtureResponseBranching,
  FixtureBufferLimitError,
} from "../support/fixture-response-branching.mjs";

test("a fast reader can finish while the preview retains its independent position", async () => {
  const source = createFixtureResponseBranching({ bufferLimitBytes: 8 });
  const { preview, consumer } = source.branch();
  source.enqueue(new Uint8Array([1, 2]));
  source.close();

  assert.deepEqual(await consumer.read(), { value: new Uint8Array([1, 2]), done: false });
  assert.deepEqual(await consumer.read(), { value: undefined, done: true });
  assert.equal(source.observe().sourceDisposed, false);
  assert.deepEqual(source.observe().queueSizes, { preview: 1, consumer: 0 });
  assert.deepEqual(await preview.read(), { value: new Uint8Array([1, 2]), done: false });
  assert.deepEqual(await preview.read(), { value: undefined, done: true });
  assert.equal(source.observe().sourceDisposed, true);
  assert.equal(source.observe().retainedBytes, 0);
});

test("cancelling one reader settles its pending read without stopping the other", async () => {
  const source = createFixtureResponseBranching();
  const { preview, consumer } = source.branch();
  const pending = preview.read();
  await preview.cancel("preview closed");
  assert.deepEqual(await pending, { value: undefined, done: true });
  source.enqueue(new Uint8Array([7]));
  assert.deepEqual(await consumer.read(), { value: new Uint8Array([7]), done: false });
  assert.equal(source.observe().sourceDisposed, false);
  await consumer.cancel();
  assert.equal(source.observe().sourceDisposed, true);
});

test("both branches cancelling disposes the source and clears retained bytes", async () => {
  const source = createFixtureResponseBranching();
  const { preview, consumer } = source.branch();
  source.enqueue(new Uint8Array([4, 5, 6]));
  assert.equal(source.observe().retainedBytes, 3);
  await Promise.all([preview.cancel(), consumer.cancel()]);
  assert.deepEqual(source.observe().queueSizes, { preview: 0, consumer: 0 });
  assert.equal(source.observe().retainedBytes, 0);
  assert.equal(source.observe().sourceDisposed, true);
  assert.throws(() => source.enqueue(new Uint8Array([1])), /not open/);
});

test("a source error follows the shared prefix and reaches both readers", async () => {
  const source = createFixtureResponseBranching();
  const { preview, consumer } = source.branch();
  const failure = new Error("synthetic upstream failure");
  source.enqueue(new Uint8Array([8, 9]));
  source.error(failure);

  for (const reader of [preview, consumer]) {
    assert.deepEqual(await reader.read(), { value: new Uint8Array([8, 9]), done: false });
    await assert.rejects(reader.read(), (error) => error === failure);
  }
  assert.equal(source.observe().sourceDisposed, true);
  assert.equal(source.observe().retainedBytes, 0);
});

test("input and delivered byte views are copied at ownership boundaries", async () => {
  const source = createFixtureResponseBranching();
  const { preview, consumer } = source.branch();
  const input = new Uint8Array([10, 11]);
  source.enqueue(input);
  input[0] = 99;

  const previewChunk = (await preview.read()).value;
  previewChunk[1] = 88;
  assert.deepEqual((await consumer.read()).value, new Uint8Array([10, 11]));
  source.close();
  assert.deepEqual(await preview.read(), { value: undefined, done: true });
  assert.deepEqual(await consumer.read(), { value: undefined, done: true });
});

test("retained queue bytes stop at the configured ceiling until both queued copies drain", async () => {
  const source = createFixtureResponseBranching({ bufferLimitBytes: 3 });
  const { preview, consumer } = source.branch();
  source.enqueue(new Uint8Array([1, 2, 3]));
  assert.equal(source.observe().retainedBytes, 3);
  assert.deepEqual(source.observe().queueSizes, { preview: 1, consumer: 1 });
  assert.throws(
    () => source.enqueue(new Uint8Array([4])),
    (error) => error instanceof FixtureBufferLimitError,
  );

  await preview.read();
  assert.equal(source.observe().retainedBytes, 3);
  await consumer.read();
  assert.equal(source.observe().retainedBytes, 0);
  source.enqueue(new Uint8Array([4]));
  assert.equal(source.observe().retainedBytes, 1);
  await preview.cancel();
  await consumer.cancel();
});
