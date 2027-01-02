import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticEditAttemptsV1 } from "../../scripts/engineering/t11-synthetic-edit-attempts.mjs";

const windowMs = 30_000;
const row = (overrides = {}) => ({
  guildId: "guild-a",
  operationId: "operation-a",
  journeyId: "journey-a",
  attempt: 1,
  atUtc: "2026-12-30T23:59:40.000Z",
  digest: "sha256:abc",
  preconditions: "revision:12",
  outcome: "admitted",
  ...overrides,
});

test("counts raw attempts, retries, overload and journeys independently across midnight", () => {
  const result = evaluateSyntheticEditAttemptsV1([
    row({ outcome: "overload" }),
    row({ attempt: 2, atUtc: "2026-12-31T00:00:01.000Z", outcome: "admitted", journeyId: "journey-b" }),
    row({ attempt: 2, atUtc: "2026-12-31T00:00:02.000Z", outcome: "overload", journeyId: "journey-b" }),
    row({ attempt: 3, atUtc: "2026-12-31T00:00:04.000Z", outcome: "receipt", journeyId: "journey-b" }),
  ], windowMs);
  assert.equal(result.attempts, 3);
  assert.equal(result.retries, 2);
  assert.equal(result.overload, 2);
  assert.equal(result.distinctJourneys, 2);
  assert.equal(result.distinctOperations, 1);
  assert.equal(result.operations[0].firstAttemptUtc, "2026-12-30T23:59:40.000Z");
  assert.equal(result.operations[0].deadlineUtc, "2026-12-31T00:00:10.000Z");
  assert.deepEqual(result.operations[0].receipts, [
    { atUtc: "2026-12-31T00:00:04.000Z", late: false },
  ]);
});

test("same digest under distinct IDs and equal operation IDs in distinct guilds stay separate", () => {
  const result = evaluateSyntheticEditAttemptsV1([
    row({ operationId: "op-1", digest: "same" }),
    row({ operationId: "op-2", digest: "same", journeyId: "journey-b" }),
    row({ guildId: "guild-b", operationId: "op-1", digest: "same", journeyId: "journey-c" }),
  ], windowMs);
  assert.equal(result.distinctOperations, 3);
  assert.equal(result.distinctJourneys, 3);
  assert.deepEqual(result.operations.map(({ guildId, operationId }) => [guildId, operationId]), [
    ["guild-a", "op-1"],
    ["guild-a", "op-2"],
    ["guild-b", "op-1"],
  ]);
});

test("marks changed retry identity and absent first attempt instead of assigning a deadline", () => {
  const result = evaluateSyntheticEditAttemptsV1([
    row({ outcome: "overload" }),
    row({ attempt: 2, digest: "sha256:changed", preconditions: "revision:13", outcome: "admitted" }),
    row({ operationId: "missing-first", attempt: 2, atUtc: "2026-12-31T00:00:01.000Z", outcome: "admitted" }),
    row({ operationId: "missing-first", attempt: 3, atUtc: "2026-12-31T00:00:02.000Z", outcome: "receipt" }),
  ], windowMs);
  assert.equal(result.inconsistentIdentityReuse, 1);
  assert.equal(result.missingFirstAttempt, 1);
  assert.equal(result.operations.find(({ operationId }) => operationId === "operation-a").identityConflict, true);
  const missing = result.operations.find(({ operationId }) => operationId === "missing-first");
  assert.equal(missing.hasFirstAttempt, false);
  assert.equal(missing.deadlineUtc, undefined);
  assert.equal(missing.receipts[0].late, true);
});

test("flags a receipt after the original submission deadline", () => {
  const result = evaluateSyntheticEditAttemptsV1([
    row({ outcome: "overload" }),
    row({ attempt: 2, atUtc: "2026-12-31T00:00:11.000Z", outcome: "receipt" }),
  ], windowMs);
  assert.equal(result.operations[0].receipts[0].late, true);
});

test("rejects malformed, accessor backed, proxied and overbound input without partial output", () => {
  const getter = row();
  Object.defineProperty(getter, "digest", { get() { assert.fail("digest getter invoked"); } });
  const proxy = new Proxy(row(), {});
  for (const observations of [
    [row({ attempt: 0 })],
    [row({ outcome: "unknown" })],
    [row({ atUtc: "2026-02-30T00:00:00Z" })],
    [getter],
    [proxy],
    new Array(1),
  ]) assert.equal(evaluateSyntheticEditAttemptsV1(observations, windowMs), undefined);
  assert.equal(evaluateSyntheticEditAttemptsV1([], 0), undefined);
  assert.equal(evaluateSyntheticEditAttemptsV1([], 7 * 24 * 60 * 60 * 1_000 + 1), undefined);
});
