import assert from 'node:assert/strict';
import {test} from 'node:test';
import {proposeEdgePan} from './edge-pan.mjs';

const base = {
  pointer: {x: 5, y: 50},
  bounds: {x: 0, y: 0, width: 100, height: 100},
  viewport: {scrollX: 0, scrollY: 0},
  zoom: 1,
  previousTime: 100,
  time: 200,
  limits: {activationDistancePx: 20, maxSpeedPxPerSecond: 60, maxElapsedMs: 100},
};

test('proposes horizontal edge motion and keeps the stationary pointer mapped to the panned scene', () => {
  const result = proposeEdgePan(base);
  assert.equal(result.xPressure, 0.75);
  assert.deepEqual(result.delta, {x: 4.5, y: 0});
  assert.deepEqual(result.scenePointer, {x: 0.5, y: 50});
});

test('handles diagonal edge pressure on both axes', () => {
  const result = proposeEdgePan({...base, pointer: {x: 5, y: 5}});
  assert.deepEqual(result.delta, {x: 4.5, y: 4.5});
  assert.deepEqual(result.scenePointer, {x: 0.5, y: 0.5});
});

test('uses apparent client speed and converts the proposed scroll to scene units at each zoom', () => {
  const atOne = proposeEdgePan(base);
  const atHalf = proposeEdgePan({...base, zoom: 0.5});
  const atTwo = proposeEdgePan({...base, zoom: 2});
  assert.equal(atHalf.delta.x, atOne.delta.x * 2);
  assert.equal(atTwo.delta.x, atOne.delta.x / 2);
  assert.equal(atHalf.scenePointer.x, atOne.scenePointer.x * 2);
});

test('resolves overlapping activation zones symmetrically and returns zero at their center', () => {
  const limits = {...base.limits, activationDistancePx: 80};
  const left = proposeEdgePan({...base, limits, pointer: {x: 10, y: 50}});
  const center = proposeEdgePan({...base, limits, pointer: {x: 50, y: 50}});
  const right = proposeEdgePan({...base, limits, pointer: {x: 90, y: 50}});
  assert.equal(left.xPressure, 0.875);
  assert.equal(center.xPressure, 0);
  assert.equal(right.xPressure, -0.875);
  assert.equal(left.delta.x, -right.delta.x);
});

test('caps a long suspended interval at the explicit elapsed-time limit', () => {
  const result = proposeEdgePan({...base, time: 60_100});
  assert.equal(result.elapsedMs, 60_000);
  assert.equal(result.appliedElapsedMs, 100);
  assert.deepEqual(result.delta, {x: 4.5, y: 0});
});

test('irregular samples accumulate bounded deltas without depending on frame boundaries', () => {
  let scrollX = 0;
  for (const [previousTime, time] of [[100, 117], [117, 181], [181, 200]]) {
    const result = proposeEdgePan({...base, previousTime, time, viewport: {scrollX, scrollY: 0}});
    scrollX += result.delta.x;
  }
  assert.ok(Math.abs(scrollX - 4.5) <= 1e-12);
});

test('equal-duration traces at 10, 60, 120 and irregular sample rates agree within 1e-9 scene px', () => {
  const traces = [10, 60, 120, null].map((rate) => {
    const intervals = rate === null
      ? [37, 13, 81, 29, 140, 200, 500]
      : Array.from({length: rate}, () => 1000 / rate);
    let time = 0;
    let scrollX = 0;
    for (const interval of intervals) {
      const nextTime = time + interval;
      const result = proposeEdgePan({...base, previousTime: time, time: nextTime,
        viewport: {scrollX, scrollY: 0}, limits: {...base.limits, maxElapsedMs: 1000}});
      scrollX += result.delta.x;
      time = nextTime;
    }
    return {time, scrollX};
  });
  const reference = traces[0];
  for (const trace of traces) {
    assert.ok(Math.abs(trace.time - reference.time) <= 1e-9);
    assert.ok(Math.abs(trace.scrollX - reference.scrollX) <= 1e-9,
      `trace drift ${Math.abs(trace.scrollX - reference.scrollX)} exceeded 1e-9 scene px`);
  }
});

test('returning to the center proposes no further motion after edge motion', () => {
  const edge = proposeEdgePan(base);
  const center = proposeEdgePan({...base, pointer: {x: 50, y: 50},
    viewport: {scrollX: edge.delta.x, scrollY: edge.delta.y}});
  assert.deepEqual(center.delta, {x: 0, y: 0});
  assert.deepEqual(center.scenePointer, {x: 50 - edge.delta.x, y: 50});
});

test('stops on cancellation, hidden viewport, and lost capture', () => {
  for (const stopped of [{cancelled: true}, {visible: false}, {captured: false}]) {
    assert.equal(proposeEdgePan({...base, ...stopped}), null);
  }
});

test('stops for invalid or non-monotonic time and malformed geometry or limits', () => {
  for (const invalid of [
    {time: base.previousTime}, {time: base.previousTime - 1}, {time: NaN}, {previousTime: Infinity},
    {pointer: {x: NaN, y: 2}}, {bounds: {...base.bounds, width: 0}}, {zoom: 0},
    {limits: {...base.limits, activationDistancePx: 0}},
    {limits: {...base.limits, maxSpeedPxPerSecond: Infinity}},
    {limits: {...base.limits, maxElapsedMs: 0}},
  ]) assert.equal(proposeEdgePan({...base, ...invalid}), null);
});
