import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  isCounterV1,
  parseCommandV1,
  parseReconnectResumeV1,
  validateCommandV1,
  validateReceiptV1,
  validateReconnectResumeV1,
} from "@guildboard/contracts";
import {
  checkedIncrementUint64,
  formatUint64,
  parseUint64,
} from "../../database/dist/src/counters.js";
import { createTestIdSource } from "../support/ids.mjs";

const ids = createTestIdSource({ seed: "counter-storage-wire" });
const command = {
  version: 1,
  requestId: ids.nextUuid(),
  operationId: ids.nextUuid(),
  boardId: ids.nextUuid(),
  lineageId: ids.nextUuid(),
  baseRevision: "41",
  expectedPolicyGeneration: "7",
  kind: "fixture.change",
  payload: { changePolicy: false },
};
const resumeRequestId = ids.nextUuid();
const registry = Object.freeze({
  "fixture.change": (payload) =>
    isDeepStrictEqual(payload, { changePolicy: false }) ||
    isDeepStrictEqual(payload, { changePolicy: true }),
});
const invalidMessage = { ok: false, code: "INVALID_MESSAGE" };

function readCounter(decimal) {
  const value = parseUint64(decimal);
  assert.equal(value, BigInt(decimal));
  assert.equal(parseUint64(value), value);
  assert.equal(formatUint64(value), decimal);
  return value;
}

// Collect only the two fixture messages. Neither is available if an increment fails.
function collectMessages(input, messages) {
  const parsed = parseCommandV1(JSON.stringify(input), registry);
  assert.deepEqual(parsed, { ok: true, value: input });
  const { operationId, boardId, lineageId, baseRevision, expectedPolicyGeneration, payload } =
    parsed.value;
  const revision = checkedIncrementUint64(readCounter(baseRevision), "revision");
  const currentPolicy = readCounter(expectedPolicyGeneration);
  const policy = payload.changePolicy
    ? checkedIncrementUint64(currentPolicy, "policyGeneration")
    : currentPolicy;
  assert.equal(typeof revision, "bigint");
  assert.equal(typeof policy, "bigint");

  const receipt = {
    version: 1,
    operationId,
    boardId,
    lineageId,
    revision: formatUint64(revision),
    policyGeneration: formatUint64(policy),
    outcome: "accepted",
  };
  const received = JSON.parse(JSON.stringify(receipt));
  assert.equal(validateReceiptV1(received), true);
  messages.push(received);

  const resume = {
    version: 1,
    type: "session.resume",
    requestId: resumeRequestId,
    boardId: received.boardId,
    lastLineageId: received.lineageId,
    lastRevision: received.revision,
  };
  const reconnected = parseReconnectResumeV1(JSON.stringify(resume));
  assert.deepEqual(reconnected, { ok: true, value: resume });
  messages.push(reconnected.value);
}

function checkJourney(input, expectedRevision, expectedPolicy) {
  const messages = [];
  collectMessages(input, messages);
  const [receipt, resume] = messages;
  assert.equal(receipt.revision, expectedRevision);
  assert.equal(receipt.policyGeneration, expectedPolicy);
  assert.equal(resume.lastRevision, expectedRevision);
  assert.equal(resume.lastLineageId, input.lineageId);
  assert.equal(readCounter(receipt.policyGeneration), BigInt(expectedPolicy));
  assert.equal(readCounter(resume.lastRevision), BigInt(expectedRevision));
}

// Supply both ends independently, including adjacent values that would alias as numbers.
const maximum = "18446744073709551615";
for (const [before, after] of [
  ["0", "1"],
  ["9007199254740989", "9007199254740990"],
  ["9007199254740990", "9007199254740991"],
  ["9007199254740991", "9007199254740992"],
  ["9007199254740992", "9007199254740993"],
  ["9007199254740993", "9007199254740994"],
  ["18446744073709551613", "18446744073709551614"],
  ["18446744073709551614", maximum],
]) {
  test(`revision ${before} advances to ${after} with unchanged policy`, () => {
    checkJourney({ ...command, baseRevision: before }, after, "7");
  });

  test(`policy generation ${before} advances to ${after} independently of revision`, () => {
    checkJourney(
      { ...command, expectedPolicyGeneration: before, payload: { changePolicy: true } },
      "42",
      after,
    );
  });
}

test("adjacent policy generations remain distinct on an edit at the same revision", () => {
  for (const generation of ["9007199254740992", "9007199254740993"]) {
    checkJourney({ ...command, expectedPolicyGeneration: generation }, "42", generation);
  }
});

for (const field of ["baseRevision", "expectedPolicyGeneration"]) {
  test(`exhausted ${field} produces neither receipt nor resume cursor`, () => {
    const input = { ...command, [field]: maximum, payload: { changePolicy: true } };
    const messages = [];
    assert.throws(() => collectMessages(input, messages), {
      name: "Uint64Error",
      code: "UINT64_EXHAUSTED",
    });
    assert.deepEqual(messages, []);
  });
}

test("the fixture registry rejects unknown kinds and extra payload fields", () => {
  for (const input of [
    { ...command, kind: "fixture.unknown" },
    { ...command, payload: { ...command.payload, extra: true } },
  ]) {
    assert.deepEqual(parseCommandV1(JSON.stringify(input), registry), invalidMessage);
  }
});

function checkWireRejection(value) {
  const messages = [];
  collectMessages(command, messages);
  const [receipt, resume] = messages;
  const label = typeof value === "bigint" ? `${value}n` : JSON.stringify(value);
  assert.equal(isCounterV1(value), false, label);
  for (const field of ["baseRevision", "expectedPolicyGeneration"]) {
    const input = { ...command, [field]: value };
    assert.equal(validateCommandV1(input, registry), false, `${field} = ${label}`);
    if (typeof value !== "bigint") {
      assert.deepEqual(parseCommandV1(JSON.stringify(input), registry), invalidMessage, field);
    }
  }
  for (const field of ["revision", "policyGeneration"]) {
    assert.equal(validateReceiptV1({ ...receipt, [field]: value }), false, `${field} = ${label}`);
  }
  const cursor = { ...resume, lastRevision: value };
  assert.equal(validateReconnectResumeV1(cursor), false, label);
  if (typeof value !== "bigint") {
    assert.deepEqual(parseReconnectResumeV1(JSON.stringify(cursor)), invalidMessage, label);
  }
}

test("storage accepts internal bigints but every wire counter requires a string", () => {
  for (const decimal of ["0", "9007199254740993", maximum]) {
    checkWireRejection(readCounter(decimal));
  }
});

for (const [code, values] of [
  ["UINT64_TYPE", [0, 1, -1, 1.5, Number.MAX_SAFE_INTEGER, 2 ** 53]],
  ["UINT64_FORMAT", ["", "00", "01", "+1", "-1", "-0", " 1", "1 ", "1\n", "1.0", "1e0", "１"]],
  ["UINT64_OVERFLOW", ["18446744073709551616"]],
  ["UINT64_RANGE", [-1n, 18446744073709551616n]],
]) {
  test(`storage rejects ${code} inputs and no wire counter accepts them`, () => {
    for (const value of values) {
      const error = { name: "Uint64Error", code };
      assert.throws(() => parseUint64(value), error);
      if (typeof value !== "string") {
        assert.throws(() => formatUint64(value), error);
        assert.throws(() => checkedIncrementUint64(value), error);
      }
      checkWireRejection(value);
    }
  });
}
