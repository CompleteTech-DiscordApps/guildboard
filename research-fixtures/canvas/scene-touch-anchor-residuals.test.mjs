import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_TOUCH_SAMPLES, observeTouchAnchorResiduals } from './scene-touch-anchor-residuals.mjs';

const point = (x, y) => ({ x, y });
const finger = (id, x, y, generation = 0) => ({ id, x, y, generation });
const frame = (pointers, zoom = 1, scrollX = 0, scrollY = 0, editorOffset = point(0, 0)) =>
  ({ pointers, viewport: { zoom, scrollX, scrollY }, editorOffset });
const pair = (left, right) => [finger('a', left, 0), finger('b', right, 0)];
const start = frame(pair(-10, 10));

test('reordering a pair preserves both scene anchors through offset, pan and zoom changes', () => {
  const initial = frame([finger(0, 50, 30), finger(8, 70, 40)], 0.5, -10, 4, point(40, 20));
  const moved = frame([finger(8, 119.5, 56), finger(0, 59.5, 26)], 1.5, 5, -6, point(7, 11));
  const [base, row] = observeTouchAnchorResiduals([initial, moved]);
  assert.equal(base.status, 'baseline');
  assert.deepEqual(base.contacts.map(c => c.scene), [point(30, 16), point(70, 36)]);
  assert.equal(row.status, 'measured');
  assert.equal(row.baselineIndex, 0);
  assert.deepEqual(row.contacts.map(c => c.id), [0, 8]);
  assert.deepEqual(row.contacts.map(c => c.projected), [point(59.5, 26), point(119.5, 56)]);
  assert.deepEqual(row.contacts.map(c => c.distancePx), [0, 0]);
  assert.deepEqual(row.translation, point(0, 0));
  assert.equal(row.spanErrorPx, 0);
  assert.equal(row.angleErrorRad, 0);
  const ordered = { ...moved, pointers: moved.pointers.toReversed() };
  assert.deepEqual(observeTouchAnchorResiduals([initial, ordered])[1], row);
});

test('a centered pinch exposes opposite errors until zoom catches up', () => {
  const wider = pair(-20, 20);
  const [, missed, overshot, matched] = observeTouchAnchorResiduals([
    start, frame(wider), frame(wider, 3), frame(wider, 2),
  ]);
  assert.deepEqual(missed.translation, point(0, 0));
  assert.deepEqual(missed.contacts.map(c => c.residual), [point(-10, 0), point(10, 0)]);
  assert.deepEqual(missed.contacts.map(c => c.distancePx), [10, 10]);
  assert.equal(missed.observedSpanPx, 40);
  assert.equal(missed.projectedSpanPx, 20);
  assert.equal(missed.spanErrorPx, 20);
  assert.equal(missed.angleErrorRad, 0);
  assert.equal(overshot.spanErrorPx, -20);
  assert.deepEqual(overshot.contacts.map(c => c.residual), [point(10, 0), point(-10, 0)]);
  assert.equal(matched.baselineIndex, 0);
  assert.equal(matched.spanErrorPx, 0);
  assert.deepEqual(matched.contacts.map(c => c.distancePx), [0, 0]);
});

test('simultaneous pan and pinch separate common translation from span error', () => {
  const [, row] = observeTouchAnchorResiduals([
    start, frame([finger('b', 34, 1), finger('a', -16, 1)], 2, 3, -2),
  ]);
  assert.deepEqual(row.contacts.map(c => c.projected), [point(-14, -4), point(26, -4)]);
  assert.deepEqual(row.contacts.map(c => c.residual), [point(-2, 5), point(8, 5)]);
  assert.deepEqual(row.translation, point(3, 5));
  assert.equal(row.spanErrorPx, 10);
  assert.equal(row.angleErrorRad, 0);
});

test('a single viewport reading serves both fingers and both projection axes', () => {
  let reads = 0;
  const viewport = { scrollX: 0, scrollY: 0, get zoom() { return ++reads; } };
  const [base, next] = observeTouchAnchorResiduals([
    { ...start, viewport }, { ...frame(pair(-20, 20)), viewport },
  ]);
  assert.equal(reads, 2);
  assert.deepEqual(base.contacts.map(c => c.scene), [point(-10, 0), point(10, 0)]);
  assert.deepEqual(next.contacts.map(c => c.distancePx), [0, 0]);
});

test('an oblique pair can have translation, stretch and turn in the same frame', () => {
  const [, row] = observeTouchAnchorResiduals([
    frame([finger(1, 5, 5), finger('1', 8, 9)]),
    frame([finger('1', 18, 39), finger(1, 30, 30)], 2, 2, 1, point(10, 20)),
  ]);
  assert.deepEqual(row.contacts.map(c => c.projected), [point(24, 32), point(30, 40)]);
  assert.deepEqual(row.contacts.map(c => c.residual), [point(6, -2), point(-12, -1)]);
  assert.deepEqual(row.translation, point(-3, -1.5));
  assert.equal(row.spanErrorPx, 5);
  assert.equal(row.angleErrorRad, Math.PI / 2);
});

test('pure rotation keeps span and center but moves both fingers, including a half turn', () => {
  const vertical = y => frame([finger('b', 0, y), finger('a', 0, -y)]);
  const [, clockwise, counter, half] = observeTouchAnchorResiduals([
    start, vertical(10), vertical(-10), frame(pair(10, -10)),
  ]);
  assert.deepEqual(clockwise.translation, point(0, 0));
  assert.equal(clockwise.spanErrorPx, 0);
  assert.deepEqual(clockwise.contacts.map(c => c.residual), [point(10, -10), point(-10, 10)]);
  assert.equal(clockwise.contacts[0].distancePx, Math.hypot(10, 10));
  assert.equal(clockwise.angleErrorRad, Math.PI / 2);
  assert.equal(counter.angleErrorRad, -Math.PI / 2);
  assert.equal(half.angleErrorRad, Math.PI);
});

test('the signed turn takes the short path across the angle boundary at different scales', () => {
  for (const scale of [1e-180, 1, 1e180]) {
    const ray = y => frame([finger(1, 0, 0), finger(2, -4 * scale, y * scale)]);
    const [, row] = observeTouchAnchorResiduals([ray(3), ray(-3)]);
    assert.ok(Math.abs(row.angleErrorRad - 2 * Math.atan2(3, 4)) < 1e-14);
  }
});

test('a new id or a new lifetime of the same id replaces both anchors', () => {
  const changed = frame([finger('a', 0, 0), finger('c', 2, 0)]);
  const reused = frame([finger('c', 60, 0, 1), finger('a', 40, 0)], 2, 5);
  const later = frame([finger('a', 15, 0), finger('c', 25, 0, 1)]);
  const rows = observeTouchAnchorResiduals([start, changed, reused, later]);
  assert.deepEqual(rows.map(r => r.status), ['baseline', 'baseline', 'baseline', 'measured']);
  assert.deepEqual(rows.map(r => r.baselineIndex), [0, 1, 2, 2]);
  assert.deepEqual(rows[2].contacts.map(c => c.scene), [point(25, 0), point(15, 0)]);
  assert.deepEqual(rows[3].contacts.map(c => c.distancePx), [0, 0]);
});

test('cancellation or losing the pair breaks continuity even when both ids return', () => {
  for (const gap of [{ type: 'cancel' }, frame([]), frame([finger('a', 1, 2)]),
    frame([...pair(-10, 10), finger('c', 0, 4)])]) {
    const [, interrupted, fresh, row] = observeTouchAnchorResiduals([
      start, gap, frame(pair(7, 9)), frame(pair(10, 12)),
    ]);
    assert.equal(interrupted.status, gap.type === 'cancel' ? 'cancelled' : 'unmeasurable');
    assert.equal(fresh.status, 'baseline');
    assert.equal(row.baselineIndex, 2);
    assert.deepEqual(row.translation, point(3, 0));
    assert.equal(row.spanErrorPx, 0);
  }
});

test('coincident fingers and invalid transforms cannot establish or move a baseline', () => {
  for (const bad of [
    frame(pair(4, 4)), frame(pair(1, 2), 0), frame(pair(1, 2), -1),
    frame(pair(1, 2), '1'), frame(pair(1, 2), Infinity), frame(pair(1, 2), NaN),
    frame(pair(1, 2), 1, Infinity), frame(pair(1, 2), 1, 0, null),
    { ...start, viewport: null }, { ...start, editorOffset: point(1, NaN) },
    { ...start, editorOffset: undefined }, frame(pair(NaN, 1)),
  ]) {
    const [first, base, invalid, last] = observeTouchAnchorResiduals([
      bad, start, bad, frame(pair(-15, 15)),
    ]);
    assert.equal(first.status, 'unmeasurable');
    assert.equal(base.status, 'baseline');
    assert.equal(invalid.status, 'unmeasurable');
    assert.ok(invalid.reason);
    assert.equal('translation' in invalid, false);
    assert.equal(last.baselineIndex, 1);
    assert.equal(last.spanErrorPx, 10);
  }
});

test('a replacement still breaks continuity when its first transform is invalid', () => {
  const [, bad, fresh] = observeTouchAnchorResiduals([
    start, frame([finger('a', 0, 1), finger('c', 3, 1)], 0), frame(pair(1, 2)),
  ]);
  assert.equal(bad.status, 'unmeasurable');
  assert.equal(fresh.status, 'baseline');
  assert.equal(fresh.baselineIndex, 2);
});

test('unrepresentable scene, projection or span never yields a numeric measurement', () => {
  const huge = Number.MAX_VALUE;
  const rows = observeTouchAnchorResiduals([
    frame(pair(1, 2), Number.MIN_VALUE), start, frame(pair(1, 2), huge),
    frame(pair(1, 2), 1, huge), frame(pair(-huge, huge)),
  ]);
  assert.deepEqual(rows.map(r => r.status), [
    'unmeasurable', 'baseline', 'unmeasurable', 'unmeasurable', 'unmeasurable',
  ]);
});

test('malformed or ambiguous identities cannot keep an old pair alive', () => {
  for (const bad of [
    null, { type: 'unknown' }, frame(null), frame(new Array(2)),
    frame([finger('a', 1, 0), finger('a', 2, 0, 1)]),
    ...[{}, '', 'x'.repeat(129), 0.5, Infinity].map(id =>
      frame([finger(id, 1, 0), finger('b', 2, 0)])),
    frame([finger('a', 1, 0, -1), finger('b', 2, 0)]),
  ]) {
    const [, rejected, fresh] = observeTouchAnchorResiduals([start, bad, start]);
    assert.equal(rejected.status, 'unmeasurable');
    assert.equal(fresh.baselineIndex, 2);
  }
});

test('results are detached from frozen observations and discard unrelated event data', () => {
  const a = Object.freeze({ id: 1, x: -1, y: 0, get target() { assert.fail('read target'); } });
  const b = Object.freeze({ id: 2, x: 1, y: 0, pressure: 0.7 });
  const sample = Object.freeze({
    pointers: Object.freeze([a, b]),
    viewport: Object.freeze({ zoom: 1, scrollX: 0, scrollY: 0 }),
    editorOffset: Object.freeze(point(0, 0)),
    get event() { assert.fail('read event'); },
  });
  const [base, next] = observeTouchAnchorResiduals(Object.freeze([sample, sample]));
  assert.deepEqual(base.contacts[0], {
    id: 1, generation: 0, scene: point(-1, 0), projected: point(-1, 0),
    residual: point(0, 0), distancePx: 0,
  });
  assert.equal('event' in next, false);
  assert.equal('pressure' in next.contacts[1], false);
  base.contacts[0].scene.x = 42;
  assert.equal(next.contacts[0].scene.x, -1);
  assert.equal(a.x, -1);
});

test('bounds work before reading oversized traces or pointer lists', () => {
  assert.throws(() => observeTouchAnchorResiduals(null), TypeError);
  assert.deepEqual(observeTouchAnchorResiduals([]), []);
  const full = Array(MAX_TOUCH_SAMPLES).fill({ type: 'cancel' });
  assert.equal(observeTouchAnchorResiduals(full).length, MAX_TOUCH_SAMPLES);
  const large = new Array(MAX_TOUCH_SAMPLES + 1);
  Object.defineProperty(large, 0, { get() { assert.fail('read oversized input'); } });
  assert.throws(() => observeTouchAnchorResiduals(large), RangeError);
  assert.equal(observeTouchAnchorResiduals([frame(large)])[0].status, 'unmeasurable');
});
