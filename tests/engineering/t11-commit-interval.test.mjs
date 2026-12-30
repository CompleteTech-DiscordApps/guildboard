import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyntheticT11CommitIntervalObserverV1 } from "../../scripts/engineering/t11-commit-interval.mjs";

const clockId = "test-monotonic-clock";
const attempt = (attemptId = "try-1", operationId = "op-1") => ({
  guildId: "guild-a",
  boardId: "board-a",
  lineageId: "lineage-a",
  operationId,
  attemptId,
});
const event = (type, monotonicMs, ref = attempt(), extra = {}) => ({
  type,
  monotonicMs,
  clockId,
  attempt: ref,
  ...extra,
});
const observer = (maxAttempts) =>
  createSyntheticT11CommitIntervalObserverV1({ clockId, ...(maxAttempts ? { maxAttempts } : {}) });

test("measures ingress to receipt availability, independent of delivery and peer echo", () => {
  const measured = observer();
  assert.equal(measured.observe(event("ingress", 100)), true);
  assert.equal(measured.observe(event("sender_delivery", 103)), true);
  assert.equal(measured.observe(event("peer_echo", 104)), true);
  assert.equal(measured.observe(event("receipt_available", 105)), true);
  assert.deepEqual(measured.snapshot(), {
    scope: "synthetic",
    clock: "monotonic",
    attempts: 1,
    counts: {
      ingress: 1,
      preAdmissionDenied: 0,
      commitTimeout: 0,
      normalReceiptAvailable: 1,
      reconciledReceiptAvailable: 0,
      senderDelivery: 1,
      peerEcho: 1,
    },
    missing: { ingress: 0, completion: 0 },
    conflicting: 0,
    clockDiscontinuity: 0,
    invalidObservations: 0,
    overflowObservations: 0,
    latencyMs: { count: 1, total: 5, min: 5, max: 5 },
    coverageComplete: true,
  });
});

test("matches out-of-order observations on the complete trusted attempt reference", () => {
  const measured = observer();
  assert.equal(measured.observe(event("receipt_available", 31)), true);
  assert.equal(measured.observe(event("ingress", 20)), true);
  assert.equal(measured.snapshot().latencyMs.total, 11);
  assert.equal(measured.snapshot().coverageComplete, true);
});

test("separates retries that share a logical identity", () => {
  const measured = observer();
  const first = attempt("try-1");
  const retry = attempt("try-2");
  measured.observe(event("ingress", 1, first));
  measured.observe(event("commit_timeout", 8, first));
  measured.observe(event("ingress", 10, retry));
  measured.observe(event("receipt_available", 15, retry));
  const result = measured.snapshot();
  assert.equal(result.attempts, 2);
  assert.equal(result.counts.commitTimeout, 1);
  assert.equal(result.counts.normalReceiptAvailable, 1);
  assert.equal(result.missing.completion, 1);
  assert.equal(result.latencyMs.total, 5);
  assert.equal(result.coverageComplete, false);
});

test("keeps pre-admission denial distinct and does not create a latency sample", () => {
  const measured = observer();
  measured.observe(event("ingress", 4));
  measured.observe(event("pre_admission_denial", 7));
  const result = measured.snapshot();
  assert.equal(result.counts.preAdmissionDenied, 1);
  assert.equal(result.latencyMs.count, 0);
  assert.equal(result.missing.completion, 0);
  assert.equal(result.coverageComplete, true);
});

test("counts timeout during commit, then records a later retained receipt as reconciliation", () => {
  const measured = observer();
  measured.observe(event("commit_timeout", 12));
  measured.observe(event("receipt_available", 35));
  measured.observe(event("ingress", 2));
  const result = measured.snapshot();
  assert.equal(result.counts.commitTimeout, 1);
  assert.equal(result.counts.reconciledReceiptAvailable, 1);
  assert.equal(result.counts.normalReceiptAvailable, 0);
  assert.equal(result.latencyMs.total, 33);
  assert.equal(result.coverageComplete, true);
});

test("excludes latency samples when the timeout timestamp predates ingress", () => {
  const measured = observer();
  measured.observe(event("ingress", 20));
  measured.observe(event("commit_timeout", 10));
  measured.observe(event("receipt_available", 30));
  const result = measured.snapshot();
  assert.equal(result.clockDiscontinuity, 1);
  assert.deepEqual(result.latencyMs, { count: 0, total: 0, min: null, max: null });
  assert.equal(result.coverageComplete, false);
});

test("accepts zero duration on the same monotonic clock", () => {
  const measured = observer();
  measured.observe(event("ingress", 10));
  measured.observe(event("receipt_available", 10));
  assert.deepEqual(measured.snapshot().latencyMs, { count: 1, total: 0, min: 0, max: 0 });
});

test("detects a monotonic clock discontinuity without producing a latency sample", () => {
  const measured = observer();
  measured.observe(event("ingress", 20));
  measured.observe(event("receipt_available", 19));
  const result = measured.snapshot();
  assert.equal(result.clockDiscontinuity, 1);
  assert.equal(result.latencyMs.count, 0);
  assert.equal(result.coverageComplete, false);
});

test("counts missing ingress and completion instead of dropping incomplete attempts", () => {
  const measured = observer();
  measured.observe(event("receipt_available", 3, attempt("orphan")));
  measured.observe(event("ingress", 4, attempt("unfinished")));
  const result = measured.snapshot();
  assert.deepEqual(result.missing, { ingress: 1, completion: 1 });
  assert.equal(result.coverageComplete, false);
});

test("counts missing ingress for delivery-only and echo-only attempts", () => {
  const measured = observer();
  measured.observe(event("sender_delivery", 3, attempt("delivery-only")));
  measured.observe(event("peer_echo", 4, attempt("echo-only")));
  const result = measured.snapshot();
  assert.equal(result.attempts, 2);
  assert.equal(result.counts.senderDelivery, 1);
  assert.equal(result.counts.peerEcho, 1);
  assert.equal(result.missing.ingress, 2);
  assert.equal(result.coverageComplete, false);
});

test("conflicting duplicate or contradictory terminal observations make coverage incomplete", () => {
  const duplicate = observer();
  duplicate.observe(event("ingress", 1));
  assert.equal(duplicate.observe(event("ingress", 1)), false);
  duplicate.observe(event("receipt_available", 2));
  assert.equal(duplicate.snapshot().conflicting, 1);

  const contradiction = observer();
  contradiction.observe(event("ingress", 1));
  contradiction.observe(event("pre_admission_denial", 2));
  contradiction.observe(event("receipt_available", 3));
  assert.equal(contradiction.snapshot().conflicting, 1);
  assert.equal(contradiction.snapshot().latencyMs.count, 0);
});

test("bounds state and counts overflow and invalid clock evidence", () => {
  const measured = observer(1);
  measured.observe(event("ingress", 1));
  assert.equal(measured.observe(event("ingress", 1, attempt("second"))), false);
  assert.equal(
    measured.observe({ ...event("receipt_available", 2), clockId: "other-clock" }),
    false,
  );
  const result = measured.snapshot();
  assert.equal(result.overflowObservations, 1);
  assert.equal(result.invalidObservations, 1);
  assert.equal(result.coverageComplete, false);
});

test("snapshots expose bounded aggregates only, with no attempt identifiers", () => {
  const measured = observer();
  const privateAttempt = attempt("private-attempt", "private-operation");
  measured.observe(event("ingress", 1, privateAttempt));
  measured.observe(event("receipt_available", 3, privateAttempt));
  const serialized = JSON.stringify(measured.snapshot());
  assert.doesNotMatch(serialized, /private-attempt|private-operation|guild-a|board-a/);
  assert.equal(Object.isFrozen(measured.snapshot()), true);
  assert.equal(Object.isFrozen(measured.snapshot().counts), true);
});

test("receipt explicitly marked as late reconciliation stays distinguishable", () => {
  const measured = observer();
  measured.observe(event("ingress", 1));
  measured.observe(event("receipt_available", 2, attempt(), { reconciliation: true }));
  assert.equal(measured.snapshot().counts.reconciledReceiptAvailable, 1);
  assert.equal(measured.snapshot().counts.normalReceiptAvailable, 0);
});
