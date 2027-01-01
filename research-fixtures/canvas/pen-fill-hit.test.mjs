import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPenOutline } from './pen-outline.mjs';
import { hitTestPenFill, hitTestPenOutline } from './pen-fill-hit.mjs';

const point = (x, y) => ({ x, y });
const sample = (x, y, radius) => ({ x, y, radius });
const options = Object.freeze({
  zoom: 1, offset: Object.freeze(point(0, 0)), fillRule: 'nonzero', tolerancePx: 0,
});
const square = Object.freeze([
  point(0, 0), point(10, 0), point(10, 10), point(0, 10),
].map(Object.freeze));

function expectKind(result, kind) {
  assert.deepEqual(result, { hit: kind !== 'miss', kind });
}

test('the implicit closing edge, vertices and horizontal edges take precedence over tolerance', () => {
  const pick = (x, y, tolerancePx = 0) =>
    hitTestPenOutline(square, point(x, y), { ...options, tolerancePx });
  expectKind(pick(0, 4), 'boundary');
  expectKind(pick(10, 10, 2), 'boundary');
  expectKind(pick(4, 0, 2), 'boundary');
  expectKind(pick(0.25, 4, 1), 'interior');
  expectKind(pick(-0.25, 4), 'miss');
  expectKind(pick(-0.25, 4, 0.25), 'tolerance-only');
  expectKind(pick(-0.25, 4, 0.249), 'miss');
  // Both incident lines are closer than the corner itself.
  expectKind(pick(13, 14, 4.99), 'miss');
  expectKind(pick(13, 14, 5), 'tolerance-only');
  expectKind(pick(-64, 5, 64), 'tolerance-only');
});

test('a ray counts shared vertices once and tangencies cancel in either direction', () => {
  const diamond = [point(-5, 0), point(0, -5), point(5, 0), point(0, 5)];
  for (const vertices of [diamond, diamond.toReversed(), [...diamond, diamond[0]]]) {
    for (const fillRule of ['evenodd', 'nonzero']) {
      const pick = (x, y) => hitTestPenOutline(vertices, point(x, y), { ...options, fillRule });
      expectKind(pick(0, 0), 'interior');
      expectKind(pick(-6, 0), 'miss');
      expectKind(pick(-1, -5), 'miss');
      expectKind(pick(-1, 5), 'miss');
      expectKind(pick(-2, 3), 'boundary');
      expectKind(pick(5, 0), 'boundary');
      expectKind(pick(4, 4), 'miss');
    }
  }
});

test('tolerance uses perpendicular distance along a slope and includes equality', () => {
  const triangle = [point(0, 0), point(6, 8), point(6, 0)];
  // From the midpoint (3, 4) move five units along the outward normal (-4, 3).
  const pick = tolerancePx =>
    hitTestPenOutline(triangle, point(-1, 7), { ...options, tolerancePx });
  expectKind(pick(5), 'tolerance-only');
  expectKind(pick(4.999), 'miss');
});

test('a very small triangle keeps distinct sides at zero tolerance', () => {
  // At this scale a floating-point cross product underflows to zero.
  const width = 2 ** -600;
  const vertices = [point(0, 0), point(width, 0), point(0, width)];
  const pick = y => hitTestPenOutline(vertices, point(width / 2, y), options);
  expectKind(pick(width / 4), 'interior');
  expectKind(pick(width / 2), 'boundary');
  expectKind(pick(3 * width / 4), 'miss');
  expectKind(pick(-Number.MIN_VALUE), 'miss');
  expectKind(hitTestPenOutline(vertices, point(width / 2, -Number.MIN_VALUE),
    { ...options, tolerancePx: Number.MIN_VALUE }), 'tolerance-only');
});

test('coincident loops accumulate signed winding and a retraced loop cancels', () => {
  for (const loop of [square, square.toReversed()]) {
    const twice = [...loop, ...loop];
    const center = point(5, 5);
    expectKind(hitTestPenOutline(twice, center, options), 'interior');
    expectKind(hitTestPenOutline(twice, center, { ...options, fillRule: 'evenodd' }), 'miss');
    expectKind(hitTestPenOutline([...loop, ...loop.toReversed()], center, options), 'miss');
  }
});

test('a crossing in a generated stroke has different fills in the overlap alone', () => {
  const crossing = [sample(-5, -5, 1), sample(5, 5, 1), sample(-5, 5, 1), sample(5, -5, 1)];
  const evenodd = { ...options, fillRule: 'evenodd' };
  expectKind(hitTestPenFill(crossing, point(0, 0), options), 'interior');
  expectKind(hitTestPenFill(crossing, point(0, 0), evenodd), 'miss');
  expectKind(hitTestPenFill(crossing, point(3, -3), evenodd), 'interior');
  expectKind(hitTestPenFill(crossing, point(0, 0), { ...evenodd, tolerancePx: 1.1 }), 'tolerance-only');
});

test('thin and wide portions of the same short stroke follow the tapered edges', () => {
  const stroke = [sample(0, 0, 1), sample(8, 0, 5)];
  const pick = (x, y) => hitTestPenFill(stroke, point(x, y), options);
  expectKind(pick(1, 3), 'miss');
  expectKind(pick(7, 3), 'interior');
  expectKind(pick(4, 3), 'boundary');
  expectKind(pick(4, -3.01), 'miss');
  expectKind(pick(-0.5, 0), 'interior');
  expectKind(pick(12.5, 0), 'interior');
  expectKind(pick(13, 0), 'boundary');
  expectKind(pick(13.01, 0), 'miss');
});

test('a dot and a round cap stop at their polygon chords', () => {
  const dot = sample(10, 0, 10);
  const angle = Math.PI / 16;
  const radial = r => point(10 + r * Math.cos(angle), r * Math.sin(angle));
  // The chord is 10 * cos(pi / 16) from the center, between 9.8 and 9.9.
  for (const samples of [[dot], [sample(-10, 0, 10), dot]]) {
    expectKind(hitTestPenFill(samples, point(10, 0), options), 'interior');
    expectKind(hitTestPenFill(samples, radial(9.8), options), 'interior');
    expectKind(hitTestPenFill(samples, radial(9.9), options), 'miss');
    expectKind(hitTestPenFill(samples, radial(9.9), { ...options, tolerancePx: 0.1 }), 'tolerance-only');
  }
});

test('the outside miter and the cut across a sharp turn use the preview joins', () => {
  const start = [sample(0, 0, 2), sample(10, 0, 2)];
  const turn = [...start, sample(10, 10, 2)];
  expectKind(hitTestPenFill(turn, point(11.75, -1.75), options), 'interior');
  expectKind(hitTestPenFill(turn, point(12, -2), options), 'boundary');
  expectKind(hitTestPenFill(turn, point(7.9, 2.1), options), 'miss');
  const sharp = [...start, sample(4, 8, 2)];
  // The outside bevel runs from (10, -2) to (11.6, 1.2).
  expectKind(hitTestPenFill(sharp, point(10.9, 0), options), 'interior');
  expectKind(hitTestPenFill(sharp, point(11.1, 0), options), 'miss');
});

test('zero radii can leave a point or a doubled segment with no interior', () => {
  const a = sample(2, 3, 0);
  const b = sample(7, 3, 0);
  for (const samples of [[a], [a, b]]) {
    expectKind(hitTestPenFill(samples, point(2, 3), options), 'boundary');
    expectKind(hitTestPenFill(samples, point(2, 3.5), options), 'miss');
    expectKind(hitTestPenFill(samples, point(2, 3.5), { ...options, tolerancePx: 0.5 }), 'tolerance-only');
  }
  expectKind(hitTestPenFill([a, b], point(4, 3), options), 'boundary');
  expectKind(hitTestPenFill([a, b], point(8, 3), options), 'miss');
  expectKind(hitTestPenFill([a, sample(7, 3, 2)], point(4, 3), options), 'interior');
});

test('offset is applied after zoom and the tolerance stays in CSS pixels', () => {
  const stroke = [sample(-4, 2, 1), sample(8, 2, 1)];
  for (const zoom of [0.125, 0.5, 1, 1.25, 4, 16]) {
    const view = { ...options, zoom, offset: point(-23.5, 41.25), tolerancePx: 1.5 };
    const pick = gap => hitTestPenFill(stroke, point(-23.5 + 2 * zoom, 41.25 + 3 * zoom + gap), view);
    expectKind(pick(-zoom), 'interior');
    expectKind(pick(0), 'boundary');
    expectKind(pick(1.5), 'tolerance-only');
    expectKind(pick(1.501), 'miss');
  }
});

test('frozen samples, outline and query are reusable without changing the preview', () => {
  const samples = Object.freeze([
    sample(1, 2, 1), sample(1, 2, 4), sample(7, -1, 2), sample(12, 5, 1),
  ].map(Object.freeze));
  const outline = Object.freeze(buildPenOutline(samples).map(Object.freeze));
  const view = Object.freeze({ ...options, zoom: 1.7, offset: Object.freeze(point(31, -48)) });
  const before = structuredClone({ samples, outline, view });
  for (const { x, y } of outline) {
    const client = Object.freeze(point(31 + x * 1.7, -48 + y * 1.7));
    expectKind(hitTestPenOutline(outline, client, view), 'boundary');
    expectKind(hitTestPenFill(samples, client, view), 'boundary');
  }
  expectKind(hitTestPenFill(samples, point(-2, 2), options), 'interior');
  assert.deepEqual({ samples, outline, view }, before);
});

test('invalid or missing query fields are refused before visiting geometry', () => {
  const unread = new Array(3);
  Object.defineProperty(unread, 0, { get() { assert.fail('geometry read before query validation'); } });
  for (const query of [hitTestPenOutline, hitTestPenFill]) {
    assert.throws(() => query(unread, point(0, 0)), /options/);
    for (const client of [undefined, null, {}, { x: 1 }, point('1', 0), point(0, Infinity)]) {
      assert.throws(() => query(unread, client, options), /clientPoint/);
    }
    for (const [name, values] of Object.entries({
      offset: [undefined, null, { y: 1 }, point(NaN, 0), point(0, -Infinity)],
      zoom: [undefined, null, 0, -1, '1', Infinity, NaN],
      fillRule: [undefined, null, 'even-odd', 'NONZERO', 1],
      tolerancePx: [undefined, null, '0', -1, 64.01, NaN, Infinity],
    })) {
      const incomplete = { ...options };
      delete incomplete[name];
      assert.throws(() => query(unread, point(0, 0), incomplete), new RegExp(name));
      for (const value of values) {
        const invalid = { ...options, [name]: value };
        assert.throws(() => query(unread, point(0, 0), invalid), new RegExp(name));
      }
    }
  }
});

test('short, sparse and invalid geometry cannot return an early hit', () => {
  const client = point(0, 0);
  const pick = vertices => hitTestPenOutline(vertices, client, options);
  for (const vertices of [null, {}, [], square.slice(0, 2), [...square, null],
    [...square, { x: 2 }], [...square, point(0, NaN)], [...square, point(Infinity, 2)],
    [...square, , square[0]]]) {
    assert.throws(() => pick(vertices), /outline/);
  }
  assert.throws(() => hitTestPenOutline(square, client, { ...options, zoom: Number.MAX_VALUE }),
    RangeError);
  const first = sample(0, 0, 2);
  for (const samples of [null, [], [first, , first], [first, point(1, 2)], [first, sample(0, 1, NaN)],
    [first, sample(1, Infinity, 1)], [first, sample(1, 1, -1)], [first, sample(1, 1, 10_001)],
    [first, sample(1_000_001, 1, 1)]]) {
    assert.throws(() => hitTestPenFill(samples, client, options), /sample/);
  }
});

test('missing fields and array holes cannot be supplied by a prototype', () => {
  const inherited = Object.create(point(1, 2));
  const stroke = [sample(1, 2, 2), Object.assign(Object.create({ radius: 1 }), point(3, 4))];
  const sparse = Object.setPrototypeOf(new Array(4), square);
  assert.throws(() => hitTestPenOutline([...square, inherited], point(0, 0), options), /outline/);
  assert.throws(() => hitTestPenOutline(sparse, point(0, 0), options), /outline/);
  assert.throws(() => hitTestPenFill(stroke, point(0, 0), options), /sample/);
  assert.throws(() => hitTestPenFill(stroke, inherited, options), /clientPoint/);
  assert.throws(() => hitTestPenOutline(square, point(0, 0), Object.create(options)), /options/);
});

test('input limits apply before indexing and admit a full preview of sharp turns', () => {
  const turns = Array.from({ length: 2048 }, (_, i) => sample(i % 2, 0, 0.25));
  expectKind(hitTestPenFill(turns, point(0.5, 1), options), 'miss');
  for (const [query, count] of [[hitTestPenFill, 2049], [hitTestPenOutline, 8209]]) {
    const oversized = new Array(count);
    Object.defineProperty(oversized, 0, { get() { assert.fail('oversized input read'); } });
    assert.throws(() => query(oversized, point(0, 0), options), RangeError);
  }
});
