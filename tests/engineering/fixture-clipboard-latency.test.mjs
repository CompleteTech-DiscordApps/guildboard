import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { ClipboardPortError } from "../support/clipboard-port.mjs";
import * as clipboard from "../support/fixture-clipboard-latency.mjs";

const { createClipboardLatency } = clipboard;
const TEXT = "text/plain";
const bytes = (...values) => Uint8Array.of(...values);

function hasCode(code) {
  return (error) => error instanceof ClipboardPortError && error.code === code;
}

function assertInert(driver, handle) {
  assert.equal(driver.resolve(handle, bytes(99)), false);
  assert.equal(driver.reject(handle), false);
  assert.equal(driver.abandon(handle), false);
}

async function readCurrent(client, driver) {
  const result = client.read(TEXT);
  const { handle } = driver.pending().at(-1);
  assert.equal(driver.resolve(handle), true);
  return result;
}

function viewsAfterShrink() {
  const buffer = new ArrayBuffer(4, { maxByteLength: 8 });
  const fixed = new Uint8Array(buffer, 2, 2);
  const tracking = new Uint8Array(buffer, 2);
  buffer.resize(2);
  return { outOfBounds: fixed, empty: tracking };
}

test("only the factory is a value export and ClipboardHandle remains a type", () => {
  assert.deepEqual(Object.keys(clipboard), ["createClipboardLatency"]);

  // Check a consumer in memory against the declaration resolved from the real .mjs import.
  const ts = createRequire(import.meta.url)("typescript");
  const options = {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    lib: ["lib.es2022.d.ts"],
    types: [],
    strict: true,
    noUncheckedIndexedAccess: true,
    verbatimModuleSyntax: true,
    noEmit: true,
  };
  const consumer = "clipboard-consumer.mts";
  const source = `
    import * as fixture from "../support/fixture-clipboard-latency.mjs";
    const values: Record<keyof typeof fixture, true> = { createClipboardLatency: true };
    const { createClient, driver } = fixture.createClipboardLatency();
    const read: Promise<Uint8Array> = createClient().read("text/plain");
    const handle: fixture.ClipboardHandle = driver.pending()[0]!.handle;
    driver.resolve(handle, new Uint8Array());
    // @ts-expect-error Only handles issued by the fixture are valid.
    driver.resolve(Symbol());
  `;
  const host = ts.createCompilerHost(options);
  host.getCurrentDirectory = () => import.meta.dirname;
  host.readFile = (file) => (file === consumer ? source : ts.sys.readFile(file));
  const program = ts.createProgram([consumer], options, host);
  assert.equal(ts.formatDiagnostics(ts.getPreEmitDiagnostics(program), host), "");
});

test("two reads on one client can finish in reverse order across a selection change", async () => {
  const { createClient, driver } = createClipboardLatency();
  const client = createClient();
  const results = [];
  let selection = "first";
  async function observeRead(target) {
    const value = await client.read(TEXT);
    results.push([target, selection, ...value]);
  }

  const first = observeRead(selection);
  selection = "second";
  const second = observeRead(selection);
  const [older, newer] = driver.pending();
  assert.notEqual(older.handle, newer.handle);

  const supplied = bytes(2);
  assert.equal(driver.resolve(newer.handle, supplied), true);
  supplied.fill(0);
  await second;
  assert.deepEqual(results, [["second", "second", 2]]);
  assert.deepEqual(driver.pending(), [older]);
  assertInert(driver, newer.handle);

  assert.equal(driver.resolve(older.handle, bytes(1)), true);
  await first;
  assert.deepEqual(results, [
    ["second", "second", 2],
    ["first", "second", 1],
  ]);
  assert.deepEqual(driver.pending(), []);
});

test("a delayed write publishes its submission snapshot only on completion", async () => {
  const { createClient, driver } = createClipboardLatency();
  const client = createClient();
  const source = bytes(0, 1, 2, 3);
  const write = client.write(TEXT, source.subarray(1, 3));
  source.fill(9);
  const [pending] = driver.pending();
  assert.equal(pending.operation, "write");
  await assert.rejects(readCurrent(client, driver), hasCode("FORMAT_UNAVAILABLE"));
  assert.equal(driver.resolve(pending.handle), true);
  await write;
  assertInert(driver, pending.handle);

  const observed = await readCurrent(client, driver);
  assert.deepEqual(observed, bytes(1, 2));
  observed.fill(0);
  assert.deepEqual(await readCurrent(client, driver), bytes(1, 2));
});

test("denial releases capacity for a retry and cannot publish the refused write", async () => {
  const { createClient, driver } = createClipboardLatency({ maxPending: 1 });
  const client = createClient();
  const denied = client.write(TEXT, bytes(7));
  const [first] = driver.pending();
  assert.equal(driver.reject(first.handle), true);
  await assert.rejects(denied, hasCode("DENIED"));
  await assert.rejects(readCurrent(client, driver), hasCode("FORMAT_UNAVAILABLE"));

  const retry = client.write(TEXT, bytes(8));
  const [next] = driver.pending();
  assert.notEqual(first.handle, next.handle);
  assertInert(driver, first.handle);
  assert.equal(driver.resolve(next.handle), true);
  await retry;
  assert.deepEqual(await readCurrent(client, driver), bytes(8));
});

test("board teardown retires pending reads and writes before a replacement mounts", async () => {
  const { createClient, driver } = createClipboardLatency({ maxPending: 2 });
  const oldBoard = createClient();
  const read = oldBoard.read(TEXT);
  const write = oldBoard.write(TEXT, bytes(1));
  const retired = driver.pending();
  assert.equal(oldBoard.dispose(), true);
  assert.deepEqual(driver.pending(), []);
  assert.equal(oldBoard.dispose(), false);
  assert.throws(() => oldBoard.read(TEXT), hasCode("CLIENT_DISPOSED"));
  assert.throws(() => oldBoard.write(TEXT, bytes(2)), hasCode("CLIENT_DISPOSED"));

  const replacement = createClient();
  const fresh = replacement.read(TEXT);
  for (const { handle } of retired) assertInert(driver, handle);
  await assert.rejects(read, hasCode("CLIENT_DISPOSED"));
  await assert.rejects(write, hasCode("CLIENT_DISPOSED"));
  const [live] = driver.pending();
  assert.equal(driver.resolve(live.handle, bytes(3)), true);
  assert.deepEqual(await fresh, bytes(3));
});

test("clients share a driver while their bytes, handles and teardown stay separate", async () => {
  const { createClient, driver } = createClipboardLatency();
  const left = createClient();
  const right = createClient();
  const leftWrite = left.write(TEXT, bytes(1));
  const rightWrite = right.write(TEXT, bytes(2));
  const [one, two] = driver.pending();
  assert.equal(one.clientId, left.clientId);
  assert.equal(two.clientId, right.clientId);
  assert.notEqual(one.clientId, two.clientId);
  driver.resolve(two.handle);
  driver.resolve(one.handle);
  await Promise.all([leftWrite, rightWrite]);
  assert.deepEqual(await readCurrent(left, driver), bytes(1));

  const leftRead = left.read(TEXT);
  const rightRead = right.read(TEXT);
  const [obsolete, current] = driver.pending();
  left.dispose();
  await assert.rejects(leftRead, hasCode("CLIENT_DISPOSED"));
  assertInert(driver, obsolete.handle);
  assert.deepEqual(driver.pending(), [current]);
  assert.equal(driver.resolve(current.handle), true);
  assert.deepEqual(await rightRead, bytes(2));
});

test("abandoning and failing calls leave the last successful value intact", async () => {
  const { createClient, driver } = createClipboardLatency();
  const client = createClient();
  const seed = client.write(TEXT, bytes(1));
  driver.resolve(driver.pending()[0].handle);
  await seed;

  const write = client.write(TEXT, bytes(2));
  const read = client.read(TEXT);
  const [copy, paste] = driver.pending();
  assert.equal(driver.reject(paste.handle, "FAILED"), true);
  await assert.rejects(read, hasCode("READ_FAILED"));
  assertInert(driver, paste.handle);
  assert.equal(driver.abandon(copy.handle), true);
  await assert.rejects(write, hasCode("ABANDONED"));
  assertInert(driver, copy.handle);
  assert.deepEqual(await readCurrent(client, driver), bytes(1));
});

test("the inventory is bounded across clients and exposes only immutable metadata", async () => {
  for (const maxPending of [0, -1, 1.5, NaN, 65]) {
    assert.throws(() => createClipboardLatency({ maxPending }), RangeError);
  }
  const { createClient, driver } = createClipboardLatency({ maxPending: 1 });
  const a = createClient();
  const b = createClient();
  const pending = a.read(TEXT);
  const snapshot = driver.pending();
  const [{ handle }] = snapshot;
  assert.deepEqual(snapshot, [{ handle, clientId: a.clientId, operation: "read", type: TEXT }]);
  assert.ok(Object.isFrozen(snapshot));
  assert.ok(Object.isFrozen(snapshot[0]));
  assert.throws(() => b.write(TEXT, bytes(1)), hasCode("PENDING_LIMIT"));
  assert.throws(() => a.read(TEXT), hasCode("PENDING_LIMIT"));
  assert.deepEqual(driver.pending(), snapshot);

  assert.equal(driver.abandon(handle), true);
  await assert.rejects(pending, hasCode("ABANDONED"));
  assert.equal(snapshot.length, 1);
  assert.deepEqual(driver.pending(), []);
  const next = b.write(TEXT, bytes(2));
  assert.equal(driver.resolve(driver.pending()[0].handle), true);
  await next;
});

test("an unrelated driver cannot settle an otherwise identical pending call", async () => {
  const a = createClipboardLatency();
  const b = createClipboardLatency();
  const readA = a.createClient().read(TEXT);
  const readB = b.createClient().read(TEXT);
  const [first] = a.driver.pending();
  const [second] = b.driver.pending();
  assertInert(b.driver, first.handle);
  assertInert(a.driver, second.handle);
  assertInert(a.driver, {});
  assert.equal(a.driver.resolve(first.handle, bytes(4)), true);
  assert.equal(b.driver.resolve(second.handle, bytes(5)), true);
  assert.deepEqual(await readA, bytes(4));
  assert.deepEqual(await readB, bytes(5));
});

test("invalid inputs preserve the queue and the clipboard port's configured limits", async () => {
  const itemTypes = [TEXT];
  const { createClient, driver } = createClipboardLatency({ itemTypes, maxBytes: 2 });
  itemTypes[0] = "image/png";
  const client = createClient();
  assert.throws(() => client.read("image/png"), hasCode("FORMAT_UNAVAILABLE"));
  assert.throws(() => client.write(TEXT, [1]), TypeError);
  assert.throws(() => client.write(TEXT, bytes(1, 2, 3)), hasCode("SIZE_LIMIT"));
  assert.deepEqual(driver.pending(), []);

  const write = client.write(TEXT, bytes(1, 2));
  const read = client.read(TEXT);
  const before = driver.pending();
  const [copy, paste] = before;
  assert.throws(() => driver.resolve(copy.handle, bytes(9)), TypeError);
  assert.throws(() => driver.resolve(paste.handle, bytes(1, 2, 3)), hasCode("SIZE_LIMIT"));
  assert.throws(() => driver.resolve(paste.handle, [1]), TypeError);
  assert.throws(() => driver.reject(paste.handle, "unknown"), TypeError);
  assert.deepEqual(driver.pending(), before);
  driver.resolve(copy.handle);
  driver.resolve(paste.handle);
  await write;
  assert.deepEqual(await read, bytes(1, 2));
});

test("writes reject out-of-bounds views before queuing but accept empty views", async () => {
  const { createClient, driver } = createClipboardLatency();
  const client = createClient();
  const { outOfBounds, empty } = viewsAfterShrink();
  assert.throws(() => client.write(TEXT, outOfBounds), TypeError);
  assert.deepEqual(driver.pending(), []);

  const write = client.write(TEXT, empty);
  assert.equal(driver.resolve(driver.pending()[0].handle), true);
  await write;
  assert.deepEqual(await readCurrent(client, driver), bytes());
});

test("out-of-bounds read bytes preserve the pending handle and previous value", async () => {
  const { createClient, driver } = createClipboardLatency();
  const client = createClient();
  const { outOfBounds, empty } = viewsAfterShrink();
  const seed = client.write(TEXT, bytes(9));
  driver.resolve(driver.pending()[0].handle);
  await seed;

  const read = client.read(TEXT);
  const [pending] = driver.pending();
  assert.throws(() => driver.resolve(pending.handle, outOfBounds), TypeError);
  assert.deepEqual(driver.pending(), [pending]);
  assert.equal(driver.resolve(pending.handle), true);
  assert.deepEqual(await read, bytes(9));
  assert.deepEqual(await readCurrent(client, driver), bytes(9));

  const next = client.read(TEXT);
  assert.equal(driver.resolve(driver.pending()[0].handle, empty), true);
  assert.deepEqual(await next, bytes());
});

test("snapshots use the supplied byte range even if iteration would transform it", async () => {
  const { createClient, driver } = createClipboardLatency({ maxBytes: 1 });
  const client = createClient();
  const source = bytes(1, 2, 3).subarray(1, 2);
  source[Symbol.iterator] = function* () {
    yield 7;
    yield 8;
  };
  const write = client.write(TEXT, source);
  driver.resolve(driver.pending()[0].handle);
  await write;
  assert.deepEqual(await readCurrent(client, driver), bytes(2));

  const read = client.read(TEXT);
  source[0] = 4;
  driver.resolve(driver.pending()[0].handle, source);
  source[0] = 5;
  assert.deepEqual(await read, bytes(4));
});

test("write completion order determines what a retried read sees", async () => {
  const { createClient, driver } = createClipboardLatency();
  const client = createClient();
  const first = client.write(TEXT, bytes(1));
  const second = client.write(TEXT, bytes(2));
  const denied = client.read(TEXT);
  const [earlier, later, attempt] = driver.pending();
  assert.equal(driver.resolve(later.handle), true);
  await second;
  assert.equal(driver.reject(attempt.handle), true);
  await assert.rejects(denied, hasCode("DENIED"));
  assert.deepEqual(await readCurrent(client, driver), bytes(2));

  assert.equal(driver.resolve(earlier.handle), true);
  await first;
  assert.deepEqual(await readCurrent(client, driver), bytes(1));
});
