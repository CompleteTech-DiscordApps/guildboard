import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticRestartAttemptV1 as evaluate } from "../../scripts/engineering/t11-synthetic-restart.mjs";

const deploymentId = "deployment-a";
const attemptId = "attempt-a";
const event = (kind, monotonicMs, deployment = deploymentId, attempt = attemptId) => ({
  deploymentId: deployment,
  attemptId: attempt,
  kind,
  monotonicMs,
});
const good = (peerAt = 59_999) => [
  event("process_fault", 1_000),
  event("listener_ready", 2_000),
  event("authorized_read", 3_000),
  event("confirmed_write", 4_000),
  event("peer_converged", peerAt),
];
const run = (milestones, acknowledgedLoss = false) =>
  evaluate({ deploymentId, attemptId, acknowledgedLoss }, milestones);

test("measures through the latest required success, independent of listener readiness", () => {
  assert.deepEqual(run(good()), {
    scope: "synthetic",
    deploymentId,
    attemptId,
    complete: true,
    elapsedMs: 58_999,
    targetMs: 60_000,
    targetStatus: "illustrative",
    acknowledgedLoss: false,
    passed: true,
    reason: "passed",
  });
  const slowPeer = good(61_001);
  assert.equal(run(slowPeer).elapsedMs, 60_001);
  assert.equal(run(slowPeer).reason, "target_exceeded");
});

test("requires peer confirmation and keeps acknowledged loss a failure even when fast", () => {
  assert.equal(run(good().slice(0, -1)).complete, false);
  assert.equal(run(good().slice(0, -1)).reason, "missing_required_success");
  const lost = run(good(10_000), true);
  assert.equal(lost.elapsedMs, 9_000);
  assert.equal(lost.acknowledgedLoss, true);
  assert.equal(lost.passed, false);
  assert.equal(lost.reason, "acknowledged_loss");
});

test("listener readiness before authorization never counts as an authorized read", () => {
  const milestones = [
    event("process_fault", 1),
    event("listener_ready", 2),
    event("confirmed_write", 3),
    event("peer_converged", 4),
  ];
  assert.equal(run(milestones), undefined);
  const authorizedLater = [
    event("process_fault", 1),
    event("listener_ready", 2),
    event("authorized_read", 5),
    event("confirmed_write", 6),
    event("peer_converged", 7),
  ];
  assert.equal(run(authorizedLater).elapsedMs, 6);
});

test("refuses milestones from another deployment or attempt", () => {
  for (const foreign of [
    event("peer_converged", 10, "deployment-b"),
    event("peer_converged", 10, deploymentId, "attempt-b"),
  ])
    assert.equal(
      evaluate({ deploymentId, attemptId, acknowledgedLoss: false }, [
        event("process_fault", 0),
        event("authorized_read", 1),
        event("confirmed_write", 2),
        foreign,
      ]),
      undefined,
    );
});

test("rejects reversed timestamps, duplicate faults and duplicate milestones", () => {
  assert.equal(
    run([
      event("process_fault", 10),
      event("authorized_read", 9),
      event("confirmed_write", 11),
      event("peer_converged", 12),
    ]),
    undefined,
  );
  assert.equal(run([...good(), event("process_fault", 60_000)]), undefined);
  assert.equal(run([...good(), event("peer_converged", 60_000)]), undefined);
});

test("accepts exactly 60 seconds and fails one millisecond beyond", () => {
  assert.equal(
    run([
      event("process_fault", 5),
      event("authorized_read", 6),
      event("confirmed_write", 7),
      event("peer_converged", 60_005),
    ]).passed,
    true,
  );
  assert.equal(
    run([
      event("process_fault", 5),
      event("authorized_read", 6),
      event("confirmed_write", 7),
      event("peer_converged", 60_006),
    ]).passed,
    false,
  );
});

test("keeps repeated faults in distinct recovery attempts", () => {
  const first = [
    event("process_fault", 0, deploymentId, "attempt-1"),
    event("authorized_read", 1, deploymentId, "attempt-1"),
    event("confirmed_write", 2, deploymentId, "attempt-1"),
    event("peer_converged", 3, deploymentId, "attempt-1"),
  ];
  const second = [
    event("process_fault", 10, deploymentId, "attempt-2"),
    event("authorized_read", 11, deploymentId, "attempt-2"),
    event("confirmed_write", 12, deploymentId, "attempt-2"),
    event("peer_converged", 13, deploymentId, "attempt-2"),
  ];
  assert.equal(
    evaluate({ deploymentId, attemptId: "attempt-1", acknowledgedLoss: false }, first).elapsedMs,
    3,
  );
  assert.equal(
    evaluate({ deploymentId, attemptId: "attempt-2", acknowledgedLoss: false }, second).elapsedMs,
    3,
  );
  assert.equal(
    evaluate({ deploymentId, attemptId: "attempt-2", acknowledgedLoss: false }, [
      ...first,
      ...second,
    ]),
    undefined,
  );
});

test("rejects malformed and accessor-backed inputs without invoking getters", () => {
  let invoked = false;
  const record = { deploymentId, attemptId, kind: "process_fault", monotonicMs: 0 };
  Object.defineProperty(record, "monotonicMs", {
    get() {
      invoked = true;
      return 0;
    },
  });
  assert.equal(run([record]), undefined);
  assert.equal(invoked, false);
  assert.equal(run(null), undefined);
  assert.equal(
    evaluate({ deploymentId, attemptId, acknowledgedLoss: false }, new Proxy([], {})),
    undefined,
  );
});
