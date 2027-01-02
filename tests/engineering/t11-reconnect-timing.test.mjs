import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyntheticReconnectTrialV1 } from "../../scripts/engineering/t11-reconnect-timing.mjs";

const send = (trial, type, connectionId, atMs) =>
  trial.observe({ type, ...(connectionId === undefined ? {} : { connectionId }), atMs });

test("preserves the first disconnect across retries and separates reconnect phases", () => {
  const trial = createSyntheticReconnectTrialV1(1_000);
  assert.equal(send(trial, "disconnect", "old", 100), true);
  assert.equal(send(trial, "attempt", "first", 110), true);
  assert.equal(send(trial, "socket_open", "first", 140), true);
  assert.equal(send(trial, "disconnect", "first", 150), true);
  assert.equal(send(trial, "attempt", "second", 170), true);
  assert.equal(send(trial, "socket_open", "second", 210), true);
  assert.equal(send(trial, "authorized", "second", 260), true);
  assert.equal(send(trial, "state_current", "second", 330), true);

  assert.deepEqual(trial.snapshot(), {
    version: 1,
    scope: "synthetic_standalone_reconnect",
    observationHorizonMs: 1_000,
    status: "completed",
    startAtMs: 100,
    latestAtMs: 330,
    connectionId: "second",
    socketOpenedAtMs: 210,
    authorizedAtMs: 260,
    stateCurrentAtMs: 330,
    socketOpenLatencyMs: 110,
    authorizationLatencyMs: 160,
    latencyMs: 230,
    sampleCount: 1,
    editSamples: 0,
    peerSamples: 0,
  });
});

test("waits for delayed current state after successful authorization", () => {
  const trial = createSyntheticReconnectTrialV1(500);
  send(trial, "disconnect", "c0", 1_000);
  send(trial, "attempt", "c1", 1_010);
  send(trial, "socket_open", "c1", 1_020);
  send(trial, "authorized", "c1", 1_030);
  assert.equal(trial.snapshot().status, "in_progress");
  assert.equal(trial.snapshot().latencyMs, undefined);
  assert.equal(send(trial, "state_current", "c1", 1_090), true);
  assert.equal(trial.snapshot().latencyMs, 90);
});

test("exposes an incomplete horizon without manufacturing a latency sample", () => {
  const trial = createSyntheticReconnectTrialV1(50);
  send(trial, "disconnect", "c0", 20);
  send(trial, "attempt", "c1", 25);
  send(trial, "socket_open", "c1", 40);
  assert.equal(send(trial, "observe_until", undefined, 70), true);
  assert.equal(trial.snapshot().status, "incomplete");
  assert.equal(trial.snapshot().sampleCount, 0);
  assert.equal(trial.snapshot().latencyMs, undefined);
});

test("ignores events from a superseded connection", () => {
  const trial = createSyntheticReconnectTrialV1(500);
  send(trial, "disconnect", "c0", 0);
  send(trial, "attempt", "c1", 10);
  send(trial, "socket_open", "c1", 20);
  send(trial, "attempt", "c2", 30);
  assert.equal(send(trial, "authorized", "c1", 40), false);
  assert.equal(send(trial, "state_current", "c1", 50), false);
  send(trial, "socket_open", "c2", 60);
  send(trial, "authorized", "c2", 70);
  send(trial, "state_current", "c2", 80);
  assert.equal(trial.snapshot().latencyMs, 80);
  assert.equal(trial.snapshot().latestAtMs, 80);
});

test("repeated disconnect notifications retain the original start", () => {
  const trial = createSyntheticReconnectTrialV1(500);
  send(trial, "disconnect", "c0", 100);
  send(trial, "disconnect", "c0", 110);
  send(trial, "attempt", "c1", 120);
  send(trial, "socket_open", "c1", 130);
  send(trial, "authorized", "c1", 140);
  send(trial, "state_current", "c1", 160);
  assert.equal(trial.snapshot().startAtMs, 100);
  assert.equal(trial.snapshot().latencyMs, 60);
});

test("invalid clock order is visible and has no latency sample", () => {
  const trial = createSyntheticReconnectTrialV1(500);
  send(trial, "disconnect", "c0", 100);
  send(trial, "attempt", "c1", 120);
  send(trial, "socket_open", "c1", 110);
  assert.equal(trial.snapshot().status, "invalid_clock");
  assert.equal(trial.snapshot().sampleCount, 0);
  assert.equal(trial.snapshot().latencyMs, undefined);
});

test("explicit denial ends the trial without a latency sample", () => {
  const trial = createSyntheticReconnectTrialV1(500);
  send(trial, "disconnect", "c0", 100);
  send(trial, "attempt", "c1", 110);
  send(trial, "socket_open", "c1", 120);
  send(trial, "denied", "c1", 130);
  assert.equal(trial.snapshot().status, "denied");
  assert.equal(trial.snapshot().sampleCount, 0);
  assert.equal(trial.snapshot().latencyMs, undefined);
  assert.equal(trial.snapshot().editSamples, 0);
  assert.equal(trial.snapshot().peerSamples, 0);
});

test("rejects invalid horizons and does not expose mutable snapshots", () => {
  for (const horizon of [-1, 1.5, Infinity, NaN, "100"]) {
    assert.equal(createSyntheticReconnectTrialV1(horizon), undefined);
  }
  const trial = createSyntheticReconnectTrialV1(100);
  const snapshot = trial.snapshot();
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(snapshot.editSamples, 0);
  assert.equal(snapshot.peerSamples, 0);
});
