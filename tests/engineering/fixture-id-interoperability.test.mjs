import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createTestCounter, createTestIdSource } from "../support/index.mjs";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-fixture-ids-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const compiler = existsSync("node_modules/typescript/lib/tsc.js")
  ? "node_modules/typescript/lib/tsc.js"
  : "../../node_modules/typescript/lib/tsc.js";
const build = spawnSync(
  process.execPath,
  [
    compiler,
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--strict",
    "--skipLibCheck",
    "--outDir",
    output,
    "packages/contracts/src/index.ts",
    "packages/contracts/src/modes.ts",
  ],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const contractsUrl = pathToFileURL(path.join(output, "index.js"));
const modesUrl = pathToFileURL(path.join(output, "modes.js"));
const { isDiscordId, validateReceiptV1, validateReconnectResumeV1 } = await import(contractsUrl);
const { validateDrawRequestV1 } = await import(modesUrl);

function records(seed, namespace) {
  const source = createTestIdSource({ seed, namespace });
  const receipts = source.scope("receipt");
  const resumes = source.scope("resume");
  const discord = source.scope("discord");
  const counters = source.createCounter({ initial: 0n, max: 18446744073709551615n });
  const receipt = {
    version: 1,
    operationId: receipts.nextUuid(),
    boardId: receipts.nextUuid(),
    lineageId: receipts.nextUuid(),
    revision: counters.next(),
    policyGeneration: counters.next(),
    outcome: "accepted",
  };
  const resume = {
    version: 1,
    type: "session.resume",
    requestId: resumes.nextUuid(),
    boardId: resumes.nextUuid(),
    lastLineageId: resumes.nextUuid(),
    lastRevision: counters.next(),
  };
  const drawRequest = {
    guildId: discord.nextDecimalId(),
    boardId: discord.nextUuid(),
    lineageId: discord.nextUuid(),
    modeEpoch: counters.next(),
    requestId: discord.nextUuid(),
    userId: discord.nextDecimalId(),
  };
  return { receipt, resume, drawRequest };
}

test("scoped seeded IDs populate complete consumer records and preserve exact JSON identities", () => {
  const first = records("fixture-seed", "interoperability");
  const repeated = records("fixture-seed", "interoperability");
  assert.deepEqual(first.receipt, repeated.receipt);
  assert.deepEqual(first.resume, repeated.resume);
  assert.deepEqual(first.drawRequest, repeated.drawRequest);

  assert(validateReceiptV1(first.receipt));
  assert(validateReconnectResumeV1(first.resume));
  assert(validateDrawRequestV1(first.drawRequest));
  assert(isDiscordId(first.drawRequest.guildId));
  assert(isDiscordId(first.drawRequest.userId));
  assert(BigInt(first.drawRequest.guildId) > BigInt(Number.MAX_SAFE_INTEGER));
  assert(BigInt(first.drawRequest.userId) > BigInt(Number.MAX_SAFE_INTEGER));

  for (const [record, validate] of [
    [first.receipt, validateReceiptV1],
    [first.resume, validateReconnectResumeV1],
    [first.drawRequest, validateDrawRequestV1],
  ]) {
    const parsed = JSON.parse(JSON.stringify(record));
    assert(validate(parsed));
    assert.deepEqual(parsed, record);
  }
});

test("counter endpoints remain decimal strings and incompatible number fields are rejected", () => {
  const counter = createTestCounter({ initial: 0n, max: 18446744073709551615n });
  assert.equal(counter.next(), "0");
  assert.equal(counter.next(), "1");
  const endpoint = createTestCounter({
    initial: 18446744073709551615n,
    max: 18446744073709551615n,
  });
  assert.equal(endpoint.next(), "18446744073709551615");
  assert.equal(endpoint.isExhausted(), true);
  assert.throws(() => endpoint.next(), { name: "RangeError" });

  const { receipt, resume, drawRequest } = records("counter-endpoint", "consumer-records");
  assert(!validateReceiptV1({ ...receipt, revision: Number(receipt.revision) }));
  assert(!validateReconnectResumeV1({ ...resume, lastRevision: Number(resume.lastRevision) }));
  assert(!validateDrawRequestV1({ ...drawRequest, userId: Number(drawRequest.userId) }));
  assert(!isDiscordId(Number(drawRequest.guildId)));
});

test("seeds and namespaces isolate fixtures while stable inputs repeat exactly", () => {
  const baseline = records("same-seed", "left");
  assert.deepEqual(records("same-seed", "left"), baseline);
  assert.notDeepEqual(records("same-seed", "right").receipt, baseline.receipt);
  assert.notDeepEqual(records("other-seed", "left").resume, baseline.resume);
  assert.notEqual(
    createTestIdSource({ seed: "same-seed", namespace: "left" }).nextUuid(),
    createTestIdSource({ seed: "same-seed", namespace: "right" }).nextUuid(),
  );
});
