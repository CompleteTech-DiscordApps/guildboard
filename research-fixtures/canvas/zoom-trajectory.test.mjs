import assert from 'node:assert/strict';
import test from 'node:test';
import { createZoomTrajectory } from './zoom-trajectory.mjs';

const viewport = { left: 120, top: 70, width: 800, height: 600 };
const state = { zoom: 1, scrollX: -30, scrollY: 45 };
const anchor = { x: 523, y: 311 };
const base = {
  viewport,
  state,
  anchor,
  destinationZoom: 3,
  minZoom: 0.25,
  maxZoom: 8,
  startTime: 100,
  duration: 400,
};

function make(overrides = {}) {
  const result = createZoomTrajectory({ ...base, ...overrides });
  assert.equal(result.supported, true, result.reason);
  return result.trajectory;
}

function scenePoint(v, s, a) {
  return {
    x: (a.x - v.left) / s.zoom - s.scrollX,
    y: (a.y - v.top) / s.zoom - s.scrollY,
  };
}

function close(actual, expected, epsilon = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
}

function sameState(actual, expected) {
  close(actual.zoom, expected.zoom);
  close(actual.scrollX, expected.scrollX);
  close(actual.scrollY, expected.scrollY);
}

test('equivalent frame cadences reach the same zoom and keep the anchored scene point fixed', () => {
  const first = make();
  const second = make();
  const fixed = scenePoint(viewport, state, anchor);
  let a;
  for (const time of [100, 150, 200, 250, 300, 350, 400, 450, 500]) {
    a = first.sample(time);
    assert.equal(a.supported, true);
    const point = scenePoint(viewport, a.state, anchor);
    close(point.x, fixed.x);
    close(point.y, fixed.y);
  }
  let b;
  for (const time of [100, 225, 500]) b = second.sample(time);
  assert.equal(a.done, true);
  assert.equal(b.done, true);
  sameState(a.state, b.state);
  close(a.state.zoom, 3);
});

test('offset viewport coordinates participate in anchor preservation', () => {
  const offset = { left: -280, top: 145, width: 640, height: 480 };
  const point = { x: 15, y: 25 };
  const pin = { x: -77, y: 399 };
  const trajectory = make({ viewport: offset, state: { zoom: 2, scrollX: 140, scrollY: -90 },
    anchor: pin, destinationZoom: 0.5 });
  const original = scenePoint(offset, { zoom: 2, scrollX: 140, scrollY: -90 }, pin);
  for (const time of [100, 200, 300, 500]) {
    const result = trajectory.sample(time);
    const current = scenePoint(offset, result.state, pin);
    close(current.x, original.x);
    close(current.y, original.y);
  }
  assert.ok(point.x < offset.width && point.y < offset.height);
});

test('destination zoom is clamped to supplied bounds', () => {
  const low = make({ destinationZoom: 0.001, minZoom: 0.5, maxZoom: 4 }).sample(500);
  const high = make({ destinationZoom: 40, minZoom: 0.5, maxZoom: 4 }).sample(500);
  assert.equal(low.state.zoom, 0.5);
  assert.equal(high.state.zoom, 4);
});

test('long frame gaps finish at the bounded destination', () => {
  const trajectory = make();
  const result = trajectory.sample(1_000_000);
  assert.equal(result.supported, true);
  assert.equal(result.done, true);
  close(result.state.zoom, 3);
});

test('retargeting starts at the current sampled state and preserves the anchor', () => {
  const trajectory = make();
  const before = trajectory.sample(260);
  const fixed = scenePoint(viewport, before.state, anchor);
  const retargeted = trajectory.retarget(0.5, 260, { duration: 300 });
  assert.equal(retargeted.supported, true);
  assert.equal(retargeted.done, false);
  sameState(retargeted.state, before.state);
  const middle = trajectory.sample(410);
  const point = scenePoint(viewport, middle.state, anchor);
  close(point.x, fixed.x);
  close(point.y, fixed.y);
  const finish = trajectory.sample(560);
  assert.equal(finish.done, true);
  close(finish.state.zoom, 0.5);
});

test('retargeting on the original final tick starts from its final state', () => {
  const trajectory = make();
  const final = trajectory.sample(500);
  assert.equal(final.done, true);
  const retargeted = trajectory.retarget(2, 500, { duration: 200 });
  assert.equal(retargeted.supported, true);
  assert.equal(retargeted.done, false);
  sameState(retargeted.state, final.state);
  const halfway = trajectory.sample(600);
  assert.ok(halfway.state.zoom < 3 && halfway.state.zoom > 2);
  const finish = trajectory.sample(700);
  assert.equal(finish.done, true);
  close(finish.state.zoom, 2);
});

test('reduced motion applies the destination immediately', () => {
  const trajectory = make({ reducedMotion: true });
  const result = trajectory.sample(100);
  assert.equal(result.supported, true);
  assert.equal(result.done, true);
  close(result.state.zoom, 3);
});

test('time reversal is rejected transactionally', () => {
  const trajectory = make();
  const accepted = trajectory.sample(250);
  const backwards = trajectory.sample(249);
  assert.equal(backwards.supported, false);
  const resumed = trajectory.sample(300);
  assert.equal(resumed.supported, true);
  sameState(resumed.state, make().sample(300).state);
  assert.equal(accepted.supported, true);
});

test('invalid retarget is rejected without changing the active trajectory', () => {
  const trajectory = make();
  trajectory.sample(200);
  const rejected = trajectory.retarget(Number.NaN, 200, { duration: 100 });
  assert.equal(rejected.supported, false);
  const resumed = trajectory.sample(300);
  sameState(resumed.state, make().sample(300).state);
});

test('retarget duration overflow is rejected without changing the active trajectory', () => {
  const trajectory = make();
  const rejected = trajectory.retarget(0.5, Number.MAX_VALUE, { duration: Number.MAX_VALUE });
  assert.equal(rejected.supported, false);
  sameState(trajectory.sample(300).state, make().sample(300).state);
});

test('invalid inputs and overflow are reported without partial state', () => {
  for (const overrides of [
    { destinationZoom: Infinity },
    { minZoom: 0, maxZoom: 4 },
    { minZoom: 4, maxZoom: 2 },
    { startTime: NaN },
    { duration: -1 },
    { viewport: { ...viewport, left: Infinity } },
    { anchor: { x: NaN, y: 0 } },
    { viewport: { ...viewport, left: -Number.MAX_VALUE }, anchor: { x: Number.MAX_VALUE, y: 0 } },
    { startTime: Number.MAX_VALUE, duration: Number.MAX_VALUE },
  ]) {
    assert.equal(createZoomTrajectory({ ...base, ...overrides }).supported, false);
  }
  const trajectory = make();
  const before = trajectory.sample(200);
  const invalidTime = trajectory.sample(Infinity);
  assert.equal(invalidTime.supported, false);
  sameState(trajectory.sample(300).state, make().sample(300).state);
  assert.equal(before.supported, true);
});
