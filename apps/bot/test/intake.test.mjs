import { test } from "node:test";
import { strict as assert } from "node:assert";
import { generateKeyPairSync, sign } from "node:crypto";
import { intake } from "../dist/index.js";

const pair = generateKeyPairSync("ed25519");
const now = 1800000000;
const config = { publicKey: pair.publicKey, applicationId: "123", now: () => now };
const ping = { id: "123", application_id: "123", version: 1, type: 1 };
function request(body = JSON.stringify(ping), timestamp = String(now)) {
  const raw = Buffer.from(body);
  return {
    method: "POST",
    headers: [
      "X-Signature-Timestamp",
      timestamp,
      "X-Signature-Ed25519",
      sign(null, Buffer.concat([Buffer.from(timestamp), raw]), pair.privateKey).toString("hex"),
    ],
    body: [raw],
  };
}
const status = async (req, cfg = config) => (await intake(req, cfg)).status;

test("verified raw PING and extensible fields", async () => {
  assert.deepEqual(await intake(request(JSON.stringify({ ...ping, extra: { a: 1 } })), config), {
    status: 200,
    body: { type: 1 },
  });
});
test("reject signature, headers, method, size and timestamps", async () => {
  const tampered = request();
  tampered.body = [Buffer.from("{}")];
  assert.equal(await status(tampered), 401);
  const duplicate = request();
  duplicate.headers.push("x-signature-timestamp", String(now));
  assert.equal(await status(duplicate), 401);
  const malformed = request();
  malformed.headers[3] = "x";
  assert.equal(await status(malformed), 401);
  const method = request();
  method.method = "GET";
  assert.equal(await status(method), 405);
  const big = request(" ".repeat(65537));
  assert.equal(await status(big), 413);
  assert.equal(await status(request(JSON.stringify(ping), String(now - 301))), 401);
  assert.equal(await status(request(JSON.stringify(ping), String(now + 31))), 401);
  assert.equal(await status(request(), { ...config, now: () => undefined }), 503);
  assert.equal(await status(request(JSON.stringify(ping), String(now - 300))), 200);
  assert.equal(await status(request(JSON.stringify(ping), String(now + 30))), 200);
});
test("reject malformed JSON, duplicate escaped members, invalid UTF-8 and wrong envelope", async () => {
  for (const body of [
    '{"id":"123","\\u0069d":"123"}',
    "{",
    JSON.stringify({ ...ping, application_id: "124" }),
    JSON.stringify({ ...ping, id: "01" }),
    JSON.stringify({ ...ping, version: "1" }),
  ])
    assert.equal(await status(request(body)), 400);
  const raw = Buffer.from([0xff]);
  const r = request();
  r.body = [raw];
  r.headers[3] = sign(
    null,
    Buffer.concat([Buffer.from(String(now)), raw]),
    pair.privateKey,
  ).toString("hex");
  assert.equal(await status(r), 400);
});
test("all commands and redeliveries fail closed without any write or dispatch", async () => {
  const command = {
    ...ping,
    type: 2,
    context: 0,
    guild_id: "5",
    channel_id: "6",
    member: { user: { id: "7" } },
    authorizing_integration_owners: { 0: "5" },
    data: { id: "8", name: "lock", type: 1 },
  };
  const r = request(JSON.stringify(command));
  assert.equal(await status(r), 503);
  assert.equal(await status(r), 503);
  for (const patch of [
    { context: 1 },
    { guild_id: "0" },
    { user: {} },
    { authorizing_integration_owners: { 0: "5", 1: "7" } },
    { data: { id: "8", name: "lock", type: 2 } },
  ])
    assert.equal(await status(request(JSON.stringify({ ...command, ...patch }))), 400);
});
test("stream and clock failures are safe", async () => {
  const r = request();
  r.body = {
    async *[Symbol.asyncIterator]() {
      throw new Error("secret");
    },
  };
  assert.equal(await status(r), 503);
  assert.equal(
    await status(request(), {
      ...config,
      now: () => {
        throw new Error("secret");
      },
    }),
    503,
  );
});

test("concurrent duplicate commands cannot be admitted", async () => {
  const command = {
    ...ping,
    type: 2,
    context: 0,
    guild_id: "5",
    channel_id: "6",
    member: { user: { id: "7" } },
    authorizing_integration_owners: { 0: "5" },
    data: { id: "8", name: "lock", type: 1 },
  };
  const results = await Promise.all(
    Array.from({ length: 20 }, () => status(request(JSON.stringify(command)))),
  );
  assert.deepEqual(results, Array(20).fill(503));
});
