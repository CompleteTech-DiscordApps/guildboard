import { test } from "node:test";
import { strict as assert } from "node:assert";
import { generateKeyPairSync, sign } from "node:crypto";
import { intake } from "../src/index.ts";

const pair = generateKeyPairSync("ed25519");
const now = 1800000000;
const timestamp = String(now);
const config = { publicKey: pair.publicKey, applicationId: "123", now: () => now };
const raw = Buffer.from(
  '{"id":"123","application_id":"123","version":1,"type":1,"note":"café ☃","extra":{"quo\\te":"line\\nvalue","escaped":"\\u00e9"}}',
  "utf8",
);
const signature = sign(
  null,
  Buffer.concat([Buffer.from(timestamp, "ascii"), raw]),
  pair.privateKey,
).toString("hex");

function request(body) {
  return {
    method: "POST",
    headers: [
      "X-Signature-Timestamp",
      timestamp,
      "X-Signature-Ed25519",
      signature,
    ],
    body,
  };
}

async function* asyncChunks(chunks) {
  yield* chunks;
}

function offsetView(start, end) {
  const backing = Buffer.alloc(raw.length + 4, 0xa5);
  raw.copy(backing, 2);
  return backing.subarray(start + 2, end + 2);
}

test("signed PING is identical across contiguous and chunked sync and async bodies", async () => {
  const expected = { status: 200, body: { type: 1 } };
  assert.deepEqual(await intake(request([raw]), config), expected);
  assert.deepEqual(await intake(request(asyncChunks([raw])), config), expected);

  for (let offset = 1; offset < raw.length; offset++) {
    const chunks = [offsetView(0, offset), offsetView(offset, raw.length)];
    assert.deepEqual(await intake(request(chunks), config), expected, `sync split ${offset}`);
    assert.deepEqual(
      await intake(request(asyncChunks(chunks)), config),
      expected,
      `async split ${offset}`,
    );
  }

  const singleBytes = Array.from({ length: raw.length }, (_, i) => offsetView(i, i + 1));
  assert.deepEqual(await intake(request(singleBytes), config), expected, "sync single bytes");
  assert.deepEqual(
    await intake(request(asyncChunks(singleBytes)), config),
    expected,
    "async single bytes",
  );
});

test("an interrupted body cannot return a successful PING", async () => {
  function* interruptedSync() {
    yield offsetView(0, Math.floor(raw.length / 2));
    throw new Error("stream interrupted");
  }
  async function* interruptedAsync() {
    yield offsetView(0, Math.floor(raw.length / 2));
    throw new Error("stream interrupted");
  }

  assert.deepEqual(await intake(request(interruptedSync()), config), { status: 503 });
  assert.deepEqual(await intake(request(interruptedAsync()), config), { status: 503 });
});
