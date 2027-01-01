import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_PEN_SAMPLES, projectPenTiltTrace } from './scene-pen-tilt-projection.mjs';

const pi = Math.PI;
const degrees = pi / 180;

function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${expected}, got ${actual}`);
}

function checkDirection(reading, x, y, z) {
  const vector = reading.direction;
  near(Math.hypot(vector.x, vector.y, vector.z), 1);
  near(vector.x, x);
  near(vector.y, y);
  near(vector.z, z);
}

test('the four signed tilt axes point right, down, left and up on the surface', () => {
  for (const [x, y, azimuth] of [[1, 0, 0], [0, 1, pi / 2], [-1, 0, pi], [0, -1, 3 * pi / 2]]) {
    const [row] = projectPenTiltTrace([{ tiltX: x * 45, tiltY: y * 45 }]);
    checkDirection(row.tilt, x / Math.SQRT2, y / Math.SQRT2, 1 / Math.SQRT2);
    near(row.tilt.altitudeAngle, pi / 4);
    near(row.tilt.azimuthAngle, azimuth);
    assert.equal(row.tilt.turn, null);
    assert.equal(row.angles, null);
    assert.equal(row.comparison, null);
    assert.deepEqual(row.issues, []);
  }
});

test('equal slopes visit all four quadrants with clockwise quarter turns', () => {
  const signs = [[1, 1], [-1, 1], [-1, -1], [1, -1], [1, 1]];
  const rows = projectPenTiltTrace(signs.map(([x, y]) => ({ tiltX: x * 45, tiltY: y * 45 })));
  for (const [index, [x, y]] of signs.entries()) {
    const { tilt } = rows[index];
    checkDirection(tilt, x / Math.sqrt(3), y / Math.sqrt(3), 1 / Math.sqrt(3));
    near(tilt.azimuthAngle, (1 + 2 * (index % 4)) * pi / 4);
    if (index > 0) near(tilt.turn, pi / 2);
  }
});

test('both descriptions of a 3, -4, 12 vector give the same unit direction', () => {
  const [row] = projectPenTiltTrace([{
    pressure: 0,
    tiltX: Math.atan(3 / 12) / degrees,
    tiltY: -Math.atan(4 / 12) / degrees,
    altitudeAngle: Math.asin(12 / 13),
    azimuthAngle: 2 * pi - Math.atan(4 / 3),
  }]);
  for (const reading of [row.tilt, row.angles]) checkDirection(reading, 3 / 13, -4 / 13, 12 / 13);
  near(row.comparison.altitudeDelta, 0);
  near(row.comparison.azimuthDelta, 0);
  near(row.comparison.separation, 0);
  assert.equal(row.pressure, 0);
  assert.deepEqual(row.issues, []);
});

test('projections recover a grid of signed vectors at different elevations', () => {
  for (const x of [-4, -1, 0, 1, 4]) {
    for (const y of [-4, -1, 0, 1, 4]) {
      for (const z of [0.25, 1, 8]) {
        const length = Math.hypot(x, y, z);
        const [row] = projectPenTiltTrace([{
          tiltX: Math.atan2(x, z) / degrees,
          tiltY: Math.atan2(y, z) / degrees,
          altitudeAngle: Math.asin(z / length),
          azimuthAngle: (Math.atan2(y, x) + 2 * pi) % (2 * pi),
        }]);
        checkDirection(row.tilt, x / length, y / length, z / length);
        checkDirection(row.angles, x / length, y / length, z / length);
        near(row.comparison.separation, 0);
      }
    }
  }
});

test('turns and discrepancies take the short arc through zero in either direction', () => {
  const rows = projectPenTiltTrace([-1, 1, -1].map(sign => ({
    tiltX: 45, tiltY: sign, altitudeAngle: pi / 4,
    azimuthAngle: (sign === 1 ? 359 : 1) * degrees,
  })));
  for (const [index, sign] of [[1, 1], [2, -1]]) {
    near(rows[index].tilt.turn, sign * 2 * degrees);
    near(rows[index].angles.turn, -sign * 2 * degrees);
    near(rows[index].comparison.azimuthDelta, -sign * 2 * degrees);
  }
});

test('upright and missing readings break both turn sequences, even with a reported azimuth', () => {
  const leaning = { tiltX: 0, tiltY: 45, altitudeAngle: pi / 4, azimuthAngle: pi / 2 };
  const upright = { tiltX: 0, tiltY: 0, altitudeAngle: pi / 2, azimuthAngle: 3 * pi / 2 };
  const rows = projectPenTiltTrace([leaning, upright, leaning, { pressure: 0.5 }, leaning]);
  for (const source of ['tilt', 'angles']) {
    checkDirection(rows[1][source], 0, 0, 1);
    assert.equal(rows[1][source].azimuthAngle, null);
    assert.equal(rows[3][source], null);
    for (const i of [0, 1, 2, 4]) assert.equal(rows[i][source].turn, null);
  }
  assert.deepEqual(rows[1].comparison, { altitudeDelta: 0, azimuthDelta: null, separation: 0 });
  assert.equal(rows[3].comparison, null);
});

test('one missing representation does not interrupt the other or splice their turns', () => {
  const tilt = { tiltX: 45, tiltY: 0 };
  const angles = { altitudeAngle: pi / 4, azimuthAngle: pi / 2 };
  const [, second, third, fourth] = projectPenTiltTrace([tilt, { ...tilt, ...angles }, angles, tilt]);
  near(second.tilt.turn, 0);
  assert.equal(second.angles.turn, null);
  near(third.angles.turn, 0);
  assert.equal(fourth.tilt.turn, null);
});

test('ambiguous tilt breaks tilt turns while angle turns continue across adjacent samples', () => {
  const [, gap, next, last] = projectPenTiltTrace([
    { tiltX: 90, tiltY: 0, altitudeAngle: 0, azimuthAngle: 0 },
    { tiltX: 90, tiltY: 90, altitudeAngle: 0, azimuthAngle: pi / 4 },
    { tiltX: 0, tiltY: 90, altitudeAngle: 0, azimuthAngle: pi / 2 },
    { tiltX: -90, tiltY: 0, altitudeAngle: 0, azimuthAngle: pi },
  ]);
  assert.deepEqual(gap.issues, ['ambiguous-tilt']);
  assert.equal(gap.tilt, null);
  assert.equal(next.tilt.turn, null);
  near(last.tilt.turn, pi / 2);
  near(gap.angles.turn, pi / 4);
  near(next.angles.turn, pi / 4);
});

test('angles alone describe vertical, horizontal and nearly vertical pens', () => {
  const rows = projectPenTiltTrace([
    { altitudeAngle: pi / 2 },
    { altitudeAngle: 0, azimuthAngle: 2 * pi },
    { altitudeAngle: pi / 2 - 1e-8, azimuthAngle: pi },
  ]);
  for (const row of rows) {
    assert.equal(row.tilt, null);
    assert.equal(row.comparison, null);
    assert.deepEqual(row.issues, []);
  }
  checkDirection(rows[0].angles, 0, 0, 1);
  assert.equal(rows[0].angles.azimuthAngle, null);
  checkDirection(rows[1].angles, 1, 0, 0);
  assert.equal(rows[1].angles.azimuthAngle, 0);
  assert.equal(rows[1].angles.turn, null);
  checkDirection(rows[2].angles, -1e-8, 0, 1);
  near(rows[2].angles.turn, pi);
});

test('unequal near-horizontal slopes keep their ratio and a positive height', () => {
  // The two complements are exactly representable in degrees. Their cotangents
  // approach a 2:1 ratio and the height approaches 2 * epsilon / sqrt(5).
  const epsilon = 2 ** -30;
  const [{ tilt }] = projectPenTiltTrace([{ tiltX: 90 - epsilon, tiltY: -90 + 2 * epsilon }]);
  checkDirection(tilt, 2 / Math.sqrt(5), -1 / Math.sqrt(5), 2 * epsilon * degrees / Math.sqrt(5));
  near(tilt.altitudeAngle, 2 * epsilon * degrees / Math.sqrt(5), 1e-22);
  assert.ok(tilt.direction.z > 0);
});

test('one saturated axis has a limiting direction but two cannot determine a ratio', () => {
  const [left, down, ambiguous] = projectPenTiltTrace([
    { tiltX: -90, tiltY: 10, altitudeAngle: 0, azimuthAngle: 0 },
    { tiltX: 0, tiltY: 90 },
    { tiltX: 90, tiltY: -90, altitudeAngle: 0, azimuthAngle: 7 * pi / 4 },
  ]);
  checkDirection(left.tilt, -1, 0, 0);
  near(left.comparison.separation, pi);
  checkDirection(down.tilt, 0, 1, 0);
  assert.equal(ambiguous.tilt, null);
  assert.deepEqual(ambiguous.issues, ['ambiguous-tilt']);
  assert.equal(ambiguous.comparison, null);
  checkDirection(ambiguous.angles, Math.SQRT1_2, -Math.SQRT1_2, 0);
  assert.equal(ambiguous.angles.turn, null);
});

test('inconsistent descriptions retain both vectors and report angle minus tilt', () => {
  const [opposed, vertical] = projectPenTiltTrace([
    { tiltX: 45, tiltY: 0, altitudeAngle: pi / 6, azimuthAngle: pi },
    { tiltX: 0, tiltY: 0, altitudeAngle: pi / 3, azimuthAngle: pi / 4 },
  ]);
  checkDirection(opposed.tilt, Math.SQRT1_2, 0, Math.SQRT1_2);
  checkDirection(opposed.angles, -Math.sqrt(3) / 2, 0, 0.5);
  near(opposed.comparison.altitudeDelta, -pi / 12);
  near(opposed.comparison.azimuthDelta, pi);
  near(opposed.comparison.separation, 7 * pi / 12);
  assert.deepEqual(opposed.issues, []);
  assert.equal(vertical.comparison.azimuthDelta, null);
  near(vertical.comparison.separation, pi / 6);
});

test('separation preserves small discrepancies near alignment and opposition', () => {
  for (const angle of [1e-10, pi - 1e-10]) {
    const [row] = projectPenTiltTrace([{
      tiltX: 90, tiltY: 0, altitudeAngle: 0, azimuthAngle: angle,
    }]);
    near(row.comparison.separation, angle, 1e-15);
  }
});

test('a pressure-only trace distinguishes release from absence without supplying a direction', () => {
  const samples = Object.freeze([{}, { pressure: 0 }, { pressure: 0.25 }, { pressure: 1 }].map(Object.freeze));
  const rows = projectPenTiltTrace(samples);
  assert.deepEqual(rows.map(row => row.pressure), [null, 0, 0.25, 1]);
  for (const row of rows) {
    assert.equal(row.tilt, null);
    assert.equal(row.angles, null);
    assert.equal(row.comparison, null);
    assert.deepEqual(row.issues, []);
  }
});

test('invalid, incomplete and nonnumeric readings are marked without losing independent data', () => {
  const valid = { pressure: 0, tiltX: 30, tiltY: -30, altitudeAngle: 0, azimuthAngle: 0 };
  for (const [field, source, bad] of [
    ['pressure', 'pressure', [-0.1, 1.01]],
    ['tiltX', 'tilt', [-91, 90.01, undefined]],
    ['tiltY', 'tilt', [-90.01, 91, undefined]],
    ['altitudeAngle', 'angles', [-0.1, pi / 2 + 0.01, undefined]],
    ['azimuthAngle', 'angles', [-0.1, 2 * pi + 0.01, undefined]],
  ]) {
    for (const value of [...bad, NaN, Infinity, -Infinity, '0', false, null]) {
      const [, row, next] = projectPenTiltTrace([valid, { ...valid, [field]: value }, valid]);
      assert.deepEqual(row.issues, [`invalid-${source}`], field);
      assert.equal(row[source], null);
      if (source === 'pressure') near(row.comparison.azimuthDelta, pi / 4);
      else {
        assert.equal(row.comparison, null);
        assert.equal(row.pressure, 0);
        assert.equal(next[source].turn, null);
      }
      const other = source === 'tilt' ? 'angles' : 'tilt';
      near(row[other].turn, 0);
      near(next[other].turn, 0);
    }
  }
});

test('each trace has independent results and malformed records cannot become silent gaps', () => {
  const sample = Object.freeze({ tiltX: -45, tiltY: 0 });
  const rows = projectPenTiltTrace([sample, sample]);
  rows[0].tilt.direction.x = 0;
  near(rows[1].tilt.direction.x, -Math.SQRT1_2);
  assert.equal(projectPenTiltTrace([sample])[0].tilt.turn, null);
  for (const trace of [null, {}, [null], [1], [[]], new Array(1)]) {
    assert.throws(() => projectPenTiltTrace(trace), TypeError);
  }
});

test('the fixed trace limit is checked before reading any samples', () => {
  assert.deepEqual(projectPenTiltTrace([]), []);
  assert.equal(MAX_PEN_SAMPLES, 4096);
  const trace = Array(MAX_PEN_SAMPLES).fill({ pressure: 0 });
  assert.equal(projectPenTiltTrace(trace).length, MAX_PEN_SAMPLES);
  trace.push({});
  Object.defineProperty(trace, 0, { get() { assert.fail('read oversized trace'); } });
  assert.throws(() => projectPenTiltTrace(trace), RangeError);
});
