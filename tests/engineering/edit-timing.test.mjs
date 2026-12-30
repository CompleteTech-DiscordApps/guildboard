import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticEditTimingV1 } from "../../scripts/engineering/t11-synthetic-edit-timing.mjs";

const base = (overrides = {}) => createSyntheticEditTimingV1({
  startedAt: 100,
  timeoutMs: 1000,
  operationId: "logical-edit-1",
  roster: { complete: true, peers: [
    { id: "later", joinOrder: 9, synchronized: true, authorized: true },
    { id: "first", joinOrder: 2, synchronized: true, authorized: true },
  ] },
  ...overrides,
});
const receipt = (at, operationId = "logical-edit-1") => ({ operationId, at });
const echo = (at, peerId = "first", operationId = "logical-edit-1") => ({ operationId, peerId, at });

test("selects the first eligible peer by room join order despite roster input order", () => {
  const timing = base();
  assert.equal(timing.selectedPeerId, "first");
  assert.equal(timing.cohort, "collaborative");
});

test("keeps the selected peer and original deadline through retries and departure", () => {
  const timing = base();
  assert.equal(timing.deadline, 1100);
  assert.equal(timing.retry({ operationId: "logical-edit-1", at: 500 }), true);
  assert.equal(timing.peerDeparted("first"), true);
  assert.equal(timing.retry({ operationId: "logical-edit-1", at: 900 }), true);
  timing.receiveReceipt(receipt(800));
  timing.receivePeerEcho(echo(1000));
  const result = timing.finalize({ at: 1100, complete: true });
  assert.equal(result.outcome, "success");
  assert.equal(result.peerDeparted, true);
  assert.equal(result.deadline, 1100);
});

test("does not substitute a faster replacement peer after departure", () => {
  const timing = base();
  timing.peerDeparted("first");
  timing.receiveReceipt(receipt(200));
  assert.equal(timing.receivePeerEcho(echo(201, "later")), false);
  assert.equal(timing.finalize({ at: 1100, complete: true }).outcome, "bad");
});

test("accepts receipt and correlated peer echo in either arrival order", () => {
  for (const reverse of [false, true]) {
    const timing = base();
    if (reverse) {
      timing.receivePeerEcho(echo(450));
      timing.receiveReceipt(receipt(300));
    } else {
      timing.receiveReceipt(receipt(300));
      timing.receivePeerEcho(echo(450));
    }
    const result = timing.finalize({ at: 1100, complete: true });
    assert.equal(result.outcome, "success");
    assert.equal(result.latencyMs, 350);
  }
});

test("includes events at the exact original deadline and excludes late success", () => {
  const exact = base();
  exact.receiveReceipt(receipt(1100));
  exact.receivePeerEcho(echo(1100));
  assert.equal(exact.finalize({ at: 1100, complete: true }).outcome, "success");

  const late = base();
  late.receiveReceipt(receipt(1101));
  late.receivePeerEcho(echo(1101));
  assert.equal(late.finalize({ at: 1101, complete: true }).outcome, "bad");
});

test("establishes solo only from complete eligibility evidence", () => {
  const solo = base({ roster: { complete: true, peers: [
    { id: "viewer", joinOrder: 1, synchronized: true, authorized: false },
    { id: "unsynced", joinOrder: 2, synchronized: false, authorized: true },
  ] } });
  assert.equal(solo.cohort, "solo");
  solo.receiveReceipt(receipt(300));
  assert.equal(solo.finalize({ at: 1100, complete: true }).outcome, "success");

  const unknown = base({ roster: { complete: false, peers: [] } });
  assert.equal(unknown.cohort, "unknown");
  assert.equal(unknown.finalize({ at: 1100, complete: true }).outcome, "unknown");
});

test("keeps incomplete observation unknown and emits no peer identity in metric data", () => {
  const timing = base();
  timing.receiveReceipt(receipt(200));
  timing.receivePeerEcho(echo(250));
  const result = timing.finalize({ at: 1100, complete: false });
  assert.equal(result.outcome, "unknown");
  assert.deepEqual(result.metrics[0].dimensions, { outcome: "unknown", cohort: "collaborative" });
  assert.equal(JSON.stringify(result.metrics).includes("first"), false);
  assert.equal(timing.finalize({ at: 1200, complete: true }), undefined);
});

test("rejects mismatched identities, invalid monotonic times and premature finalization", () => {
  const timing = base();
  assert.equal(timing.receiveReceipt(receipt(150, "other")), false);
  assert.equal(timing.receivePeerEcho(echo(150, "first", "other")), false);
  assert.equal(timing.receiveReceipt(receipt(99)), false);
  assert.equal(timing.finalize({ at: 1099, complete: true }), undefined);
  assert.equal(createSyntheticEditTimingV1({}), undefined);
});
