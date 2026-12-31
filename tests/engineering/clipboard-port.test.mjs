import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ClipboardPortError,
  SYNTHETIC_CLIPBOARD_TYPES,
  createClipboardPort,
} from "../support/clipboard-port.mjs";

const TEXT = "text/plain";

function pendingId(driver, operation, type = TEXT) {
  const match = driver
    .pending()
    .find((entry) => entry.operation === operation && entry.type === type);
  assert.ok(match, `expected pending ${operation} for ${type}`);
  return match.id;
}

function expectCode(promise, code) {
  return assert.rejects(
    promise,
    (error) => error instanceof ClipboardPortError && error.code === code,
  );
}

test("copies bytes on offer, write submission, and read completion", async () => {
  const { createClient, driver } = createClipboardPort({ maxBytes: 8 });
  const client = createClient();
  const offered = Uint8Array.of(1, 2, 3);
  driver.offer(client, TEXT, offered);
  offered[0] = 99;

  const read = client.read(TEXT);
  const readId = pendingId(driver, "read");
  assert.equal(driver.resolve(readId), true);
  const result = await read;
  assert.deepEqual([...result], [1, 2, 3]);
  result[1] = 77;
  const nextRead = client.read(TEXT);
  assert.equal(driver.resolve(pendingId(driver, "read")), true);
  assert.deepEqual([...(await nextRead)], [1, 2, 3]);

  const written = Uint8Array.of(4, 5, 6);
  const write = client.write(TEXT, written);
  written.fill(0);
  const writeId = pendingId(driver, "write");
  assert.equal(driver.resolve(writeId), true);
  await write;
  const readWritten = client.read(TEXT);
  assert.equal(driver.resolve(pendingId(driver, "read")), true);
  assert.deepEqual([...(await readWritten)], [4, 5, 6]);
  assert.deepEqual(driver.metadata().counts, {
    reads: 3,
    writes: 1,
    denied: 0,
    failed: 0,
    completed: 4,
  });
});

test("keeps supported formats explicit and bounds all copied data", async () => {
  const { createClient, driver } = createClipboardPort({ maxBytes: 2 });
  const client = createClient();
  assert.deepEqual(SYNTHETIC_CLIPBOARD_TYPES, [
    "text/plain",
    "image/png",
    "application/x-guildboard-elements",
  ]);
  assert.throws(
    () => client.read("text/html"),
    (error) => error.code === "FORMAT_UNAVAILABLE",
  );
  assert.throws(
    () => client.write(TEXT, Uint8Array.of(1, 2, 3)),
    (error) => error.code === "SIZE_LIMIT",
  );
  assert.throws(
    () => driver.offer(client, TEXT, Uint8Array.of(1, 2, 3)),
    (error) => error.code === "SIZE_LIMIT",
  );
  assert.equal(driver.metadata().counts.reads, 0);
  assert.equal(driver.metadata().counts.writes, 0);
  assert.equal(driver.metadata().pending, 0);
});

test("denies a queued request and reports read and write failures", async () => {
  const { createClient, driver } = createClipboardPort();
  const client = createClient();
  const deniedRead = client.read(TEXT);
  assert.equal(driver.deny(pendingId(driver, "read")), true);
  await expectCode(deniedRead, "DENIED");

  const failedRead = client.read(TEXT);
  assert.equal(driver.fail(pendingId(driver, "read")), true);
  await expectCode(failedRead, "READ_FAILED");

  const failedWrite = client.write(TEXT, Uint8Array.of(8));
  assert.equal(driver.fail(pendingId(driver, "write")), true);
  await expectCode(failedWrite, "WRITE_FAILED");
  assert.deepEqual(driver.metadata().counts, {
    reads: 2,
    writes: 1,
    denied: 1,
    failed: 2,
    completed: 0,
  });
});

test("defers reads independently, permits out-of-order completion, and isolates clients", async () => {
  const { createClient, driver } = createClipboardPort();
  const first = createClient();
  const second = createClient();
  driver.offer(first, TEXT, Uint8Array.of(1));
  driver.offer(second, TEXT, Uint8Array.of(2));

  const firstRead = first.read(TEXT);
  const secondRead = second.read(TEXT);
  const [firstId, secondId] = driver.pending().map(({ id }) => id);
  assert.equal(driver.resolve(secondId), true);
  assert.equal(driver.resolve(firstId), true);
  assert.deepEqual([...(await secondRead)], [2]);
  assert.deepEqual([...(await firstRead)], [1]);
  assert.deepEqual(driver.pending(), []);
  assert.equal(driver.metadata().clients, 2);
});

test("uses the latest offered bytes at completion and rejects unavailable formats", async () => {
  const { createClient, driver } = createClipboardPort();
  const client = createClient();
  driver.offer(client, TEXT, Uint8Array.of(1));
  const read = client.read(TEXT);
  driver.offer(client, TEXT, Uint8Array.of(9, 8));
  assert.equal(driver.resolve(pendingId(driver, "read")), true);
  assert.deepEqual([...(await read)], [9, 8]);

  const unavailable = client.read("image/png");
  assert.equal(driver.resolve(pendingId(driver, "read", "image/png")), true);
  await expectCode(unavailable, "FORMAT_UNAVAILABLE");
});

test("disposal rejects pending reads and ignores late driver completion", async () => {
  const { createClient, driver } = createClipboardPort();
  const client = createClient();
  driver.offer(client, TEXT, Uint8Array.of(3));
  const pending = client.read(TEXT);
  const id = pendingId(driver, "read");
  assert.equal(client.dispose(), true);
  assert.equal(client.dispose(), false);
  await expectCode(pending, "CLIENT_DISPOSED");
  assert.equal(driver.resolve(id), false);
  assert.equal(driver.metadata().pending, 0);
  assert.throws(
    () => client.read(TEXT),
    (error) => error.code === "CLIENT_DISPOSED",
  );
});

test("paste consumer ignores an obsolete deferred result", async () => {
  const { createClient, driver } = createClipboardPort();
  const client = createClient();
  driver.offer(client, TEXT, Uint8Array.of(1));
  let generation = 0;
  const applied = [];
  const paste = async () => {
    const mine = ++generation;
    const bytes = await client.read(TEXT);
    if (mine !== generation) return false;
    applied.push([...bytes]);
    return true;
  };

  const obsolete = paste();
  const obsoleteId = pendingId(driver, "read");
  driver.offer(client, TEXT, Uint8Array.of(2));
  const current = paste();
  const currentId = driver.pending().find(({ id }) => id !== obsoleteId).id;
  assert.equal(driver.resolve(currentId), true);
  assert.equal(await current, true);
  assert.equal(driver.resolve(obsoleteId), true);
  assert.equal(await obsolete, false);
  assert.deepEqual(applied, [[2]]);
});
