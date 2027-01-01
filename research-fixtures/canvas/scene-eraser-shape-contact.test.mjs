import assert from 'node:assert/strict';
import test from 'node:test';
import { observeEraserShapeContacts } from './scene-eraser-shape-contact.mjs';

const point = (x, y) => ({ x, y });
const rectangle = {
  type: 'rectangle', x: -8, y: -6, width: 16, height: 12, strokeWidth: 2,
};
const diamond = { ...rectangle, type: 'diamond' };
const square = { ...rectangle, x: 0, y: 0, width: 20, height: 20 };

function sweep(shapes, samples, radius = 1) {
  const result = observeEraserShapeContacts(shapes, samples, radius);
  assert.equal(result.supported, true, result.reason);
  return result.contacts;
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} differs from ${expected}`);
}

function place(x, y, angle) {
  return point(23 + x * Math.cos(angle) - y * Math.sin(angle),
    -17 + x * Math.sin(angle) + y * Math.cos(angle));
}

test('only an explicit fill contacts a sweep clear of the outline', () => {
  for (const shape of [rectangle, diamond]) {
    const path = [point(-1, 0), point(1, 0)];
    const shapes = [shape, { ...shape, filled: false }, { ...shape, filled: true }];
    assert.deepEqual(sweep(shapes, path), [{
      shapeIndex: 2, edges: [], interior: true,
      enter: { position: 0, x: -1, y: 0 }, exit: { position: 1, x: 1, y: 0 },
    }]);
  }
});

test('one fast sweep finds both walls, in travel order, between distant samples', () => {
  const path = [point(-1000, 0), point(1000, 0)];
  for (const sample of path) assert.deepEqual(sweep([rectangle], [sample]), []);
  const hits = sweep([rectangle, { ...rectangle, filled: true }], path);
  assert.deepEqual(hits.map(hit => [hit.shapeIndex, hit.edges, hit.interior]), [
    [0, [3], false], [1, [1, 3], true], [0, [1], false],
  ]);
  for (const [i, [start, end]] of [[-10, -6], [-10, 10], [6, 10]].entries()) {
    near(hits[i].enter.x, start);
    near(hits[i].exit.x, end);
    near(hits[i].enter.position, (start + 1000) / 2000);
    near(hits[i].exit.position, (end + 1000) / 2000);
  }
});

test('rotation about the translated center preserves finite edge contacts', () => {
  // At local y = -3 the 6:8 diamond sides cross x = ±4. A reach
  // of 1.5 along their normals spans 2.5 horizontally on either side.
  for (const [shape, angle, expected] of [
    [rectangle, -0.73, [[3, -9.5, -6.5], [1, 6.5, 9.5]]],
    [diamond, 0.41, [[3, -6.5, -1.5], [0, 1.5, 6.5]]],
  ]) {
    const rotated = { ...shape, x: 15, y: -23, rotationRadians: angle };
    const path = [place(-20, -3, angle), place(20, -3, angle)];
    const hits = sweep([rotated], path, 0.5);
    assert.equal(hits.length, 2);
    for (const [i, [edge, start, end]] of expected.entries()) {
      assert.deepEqual(hits[i].edges, [edge]);
      for (const [preview, x] of [[hits[i].enter, start], [hits[i].exit, end]]) {
        const scene = place(x, -3, angle);
        near(preview.x, scene.x);
        near(preview.y, scene.y);
        near(preview.position, (x + 20) / 40);
      }
    }
  }
});

test('parallel tangency includes half the stroke width and excludes a small gap', () => {
  for (const angle of [0, Math.PI / 2, 0.37]) {
    const shape = { ...rectangle, x: 15, y: -23, rotationRadians: angle, strokeWidth: 4 };
    const trace = y => [place(-4, y, angle), place(4, y, angle)];
    const hits = sweep([shape], trace(-9));
    assert.deepEqual(hits.map(hit => hit.edges), [[0]]);
    near(hits[0].enter.position, 0);
    near(hits[0].exit.position, 1);
    assert.deepEqual(sweep([shape], trace(-9.000001)), []);
    assert.deepEqual(sweep([{ ...shape, strokeWidth: 3.9 }], trace(-9)), []);
    assert.deepEqual(sweep([shape], trace(-9), 0.99), []);
  }
});

test('finite edges have round ends and one corner graze counts once', () => {
  // The nearest corner is (8, 6). Both coordinates are in the expanded
  // box at (12, 10), but the corner is farther than the combined radius 5.
  assert.deepEqual(sweep([rectangle], [point(12, 10)], 4), []);
  assert.deepEqual(sweep([rectangle], [point(19, 6), point(25, 6)], 4), []);
  const graze = [point(7, 13), point(15, 7)];
  const hits = sweep([rectangle], graze, 4);
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0].edges, [1, 2]);
  for (const end of [hits[0].enter, hits[0].exit]) {
    near(end.position, 0.5);
    near(end.x, 11);
    near(end.y, 10);
  }
  assert.deepEqual(sweep([rectangle], graze, 3.999999), []);
});

test('a stationary eraser works at a vertex, in a hollow center and on a fill', () => {
  const tip = point(10, 0);
  const single = sweep([diamond], [tip]);
  assert.deepEqual(single, [{
    shapeIndex: 0, edges: [0, 1], interior: false,
    enter: { position: 0, ...tip }, exit: { position: 0, ...tip },
  }]);
  assert.deepEqual(sweep([diamond], [tip, tip, tip]), single);
  assert.deepEqual(sweep([diamond], [point(0, 0)]), []);
  assert.equal(sweep([{ ...diamond, filled: true }], [point(0, 0)])[0].interior, true);
  assert.deepEqual(sweep([{ ...diamond, filled: true }], [point(7, 5)]), []);
});

test('repeated samples and shared endpoints preserve one visit until contact breaks', () => {
  const path = [point(-15, 0), point(-8, 0), point(-8, 3), point(0, 3), point(-8, 3)];
  const hits = sweep([rectangle], path);
  assert.deepEqual(sweep([rectangle], path.flatMap(p => [p, p])), hits);
  assert.deepEqual(hits.map(hit => hit.edges), [[3], [3]]);
  near(hits[0].enter.position, 5 / 7);
  near(hits[0].exit.position, 2.25);
  near(hits[1].enter.position, 3.75);
  near(hits[1].exit.position, 4);
});

test('a step shorter than the tolerance preserves contact at both samples', () => {
  const path = [0, -2 + Number.EPSILON, -2, -1].map(x => point(x, 10));
  const step = path.slice(1, 3);
  for (const samples of [path, path.toReversed(), step, step.toReversed()]) {
    assert.deepEqual(sweep([square], samples), [{
      shapeIndex: 0, edges: [3], interior: false,
      enter: { position: 0, ...samples[0] },
      exit: { position: samples.length - 1, ...samples.at(-1) },
    }]);
  }
});

test('stopping on a filled diamond edge never counts as entering the interior', () => {
  const shape = { ...diamond, x: 0, y: 0, width: 60, height: 60, filled: true };
  // On the upper right edge x - y = 30. Only x - y < 30 is inside.
  const outside = point(58, 27);
  const edge = point(36, 6);
  for (const [path, interior] of [
    [[outside, edge], false],
    [[edge, point(54, 24)], false],
    [[edge], false],
    [[outside, point(36, 6 + 1e-8)], true],
  ]) {
    for (const samples of [path, path.toReversed()]) {
      const hits = sweep([shape], samples);
      assert.deepEqual(hits.map(hit => [hit.edges, hit.interior]), [[[0], interior]]);
    }
  }
});

test('a shallow crossing stays connected from the boundary to a strictly inside endpoint', () => {
  for (const source of [rectangle, diamond]) {
    for (const angle of [0, 0.41, -0.73]) {
      const shape = {
        ...source, x: -7, y: -47, width: 60, height: 60, rotationRadians: angle,
        strokeWidth: 0, filled: true,
      };
      // The final clearance exceeds roundoff even when half of it does not.
      const onEdge = x => source.type === 'diamond' ? x - 30 : -30;
      const edge = place(27, onEdge(27), angle);
      const inside = place(6, onEdge(6) + 2e-13, angle);
      for (const samples of [[edge, inside], [inside, edge]]) {
        const hits = sweep([shape], samples, 0);
        assert.deepEqual(hits.map(hit => [hit.enter.position, hit.exit.position,
          hit.edges, hit.interior]), [[0, 1, [0], true]]);
      }
    }
  }
});

test('a long sweep preserves the final sample even when a crossing rounds to its endpoint', () => {
  const shape = { ...square, filled: true };
  const far = point(-1_000_000, 10);
  // The tolerance on this sweep is about 1.78e-9.
  for (const [x, interior] of [[0, false], [1.8e-9, true]]) {
    const end = point(x, 10);
    const forward = sweep([shape], [far, end]);
    const reverse = sweep([shape], [end, far]);
    for (const hits of [forward, reverse]) {
      assert.deepEqual(hits.map(hit => hit.interior), [interior]);
    }
    assert.deepEqual(forward[0].exit, { position: 1, ...end });
    assert.deepEqual(reverse[0].enter, { position: 0, ...end });
  }
});

test('coincident entries use input order with or without a sample at the crossing', () => {
  const shapes = [square, { ...square, height: 40 }];
  const start = point(-4, 4);
  const end = point(4, 10);
  for (const [from, to, entry] of [
    [start, end, point(-2, 5.5)], [end, start, point(2, 8.5)],
  ]) {
    for (const path of [[from, to], [from, entry, to]]) {
      const hits = sweep(shapes, path);
      assert.deepEqual(hits.map(hit => hit.shapeIndex), [0, 1]);
      assert.deepEqual(hits[0].enter, hits[1].enter);
      assert.notEqual(hits[0].enter, hits[1].enter);
      near(hits[0].enter.position, path.length === 2 ? 0.25 : 1);
      near(hits[0].enter.x, entry.x);
      near(hits[0].enter.y, entry.y);
    }
  }
});

test('entries separated by more than roundoff stay in travel order', () => {
  const shapes = [{ ...square, x: 2e-13 }, { ...square, height: 40 }];
  const path = [point(-4, 4), point(4, 10)];
  for (const [samples, order] of [[path, [1, 0]], [path.toReversed(), [0, 1]]]) {
    const hits = sweep(shapes, samples);
    assert.deepEqual(hits.map(hit => hit.shapeIndex), order);
    assert.ok(hits[0].enter.position < hits[1].enter.position);
  }
  // Adding the segment index can round the distinct fractions to one number.
  const lead = Array.from({ length: 512 }, (_, i) => point(-5, i % 2));
  const hits = sweep(shapes, [...lead, ...path]);
  assert.deepEqual(hits.map(hit => hit.shapeIndex), [1, 0]);
  assert.ok(hits[0].enter.x < hits[1].enter.x);
});

test('nearby point contacts cannot chain into a tie beyond the first entry tolerance', () => {
  // Each step along the sweep is 2.5e-14. The tolerance is about 3.6e-14.
  const shapes = [4e-14, 2e-14, 0].map(x => ({ ...square, x, strokeWidth: 0 }));
  const hits = sweep(shapes, [point(-4, 4), point(4, 10)], 0);
  assert.deepEqual(hits.map(hit => hit.shapeIndex), [1, 2, 0]);
  assert.deepEqual(hits[0].enter, hits[1].enter);
  assert.ok(hits[1].enter.position < hits[2].enter.position);
  for (const hit of hits) {
    assert.deepEqual(hit.enter, hit.exit);
    assert.notEqual(hit.enter, hit.exit);
  }
});

test('reversal reverses visits and swaps entry and exit points', () => {
  const shapes = [diamond, { ...rectangle, x: 15, filled: true }];
  const path = [point(-20, -3), point(11, -3), point(40, 1)];
  const forward = sweep(shapes, path, 0.5);
  const reverse = sweep(shapes, path.toReversed(), 0.5);
  assert.deepEqual(forward.map(hit => hit.shapeIndex), [0, 0, 1]);
  assert.equal(reverse.length, forward.length);
  for (const [i, hit] of forward.entries()) {
    const back = reverse.at(-1 - i);
    assert.equal(back.shapeIndex, hit.shapeIndex);
    assert.deepEqual(back.edges, hit.edges);
    for (const [a, b] of [[hit.enter, back.exit], [hit.exit, back.enter]]) {
      near(a.position + b.position, 2);
      near(a.x, b.x);
      near(a.y, b.y);
    }
  }
});

test('zero-width outlines reduce to finite segments or points without phantom fill', () => {
  const line = { ...rectangle, x: 0, width: 0, filled: true };
  const dot = { ...diamond, x: 0, y: 0, width: 0, height: 0, filled: true };
  const hits = sweep([dot, line], [point(-6, 0), point(6, 0)]);
  assert.deepEqual(hits.map(hit => [hit.shapeIndex, hit.edges, hit.interior]), [
    [0, [0, 1, 2, 3], false], [1, [1, 3], false],
  ]);
  for (const hit of hits) {
    near(hit.enter.x, -2);
    near(hit.exit.x, 2);
  }
  assert.deepEqual(sweep([line, dot], [point(0, 9)]), []);
});

test('a zero-radius trace still crosses an ideal zero-thickness edge', () => {
  const shape = { ...rectangle, strokeWidth: 0 };
  const hits = sweep([shape], [point(-12, 0), point(12, 0)], 0);
  assert.deepEqual(hits.map(hit => [hit.enter.x, hit.exit.x]), [[-8, -8], [8, 8]]);
  const along = sweep([shape], [point(-10, -6), point(10, -6)], 0);
  assert.deepEqual(along.map(hit => hit.edges), [[0, 1, 3]]);
  near(along[0].enter.x, -8);
  near(along[0].exit.x, 8);
});

test('frozen sources stay unchanged and previews have independent nested data', () => {
  const path = Object.freeze([Object.freeze(point(-8, 0))]);
  const shapes = Object.freeze([Object.freeze({ ...rectangle })]);
  const before = structuredClone({ shapes, path });
  const first = sweep(shapes, path);
  const second = sweep(shapes, path);
  const saved = structuredClone(first);
  first[0].enter.x = 42;
  assert.equal(first[0].exit.x, -8);
  first[0].exit.y = 18;
  first[0].edges.push(0);
  first.pop();
  assert.deepEqual(second, saved);
  assert.deepEqual(sweep(shapes, path), saved);
  assert.deepEqual({ shapes, path }, before);
});

test('malformed observations are refused without partial contacts', () => {
  const path = [point(-8, 0)];
  const shapes = [rectangle];
  const refused = (scene, samples, radius, reason) => {
    assert.deepEqual(observeEraserShapeContacts(scene, samples, radius), { supported: false, reason });
  };
  for (const bad of [null, [], Array(2), [null], [point(0, NaN)], [point('1', 0)],
    [...path, point(Infinity, 0)], [point(0, -1_000_001)]]) {
    refused(shapes, bad, 1, 'invalid-samples');
  }
  for (const bad of [-1, '1', Infinity, NaN, 1_000_001]) {
    refused(shapes, path, bad, 'invalid-radius');
  }
  for (const invalid of [{ type: 'ellipse' }, { type: 'freedraw' }, { height: -1 },
    { width: Infinity }, { x: NaN }, { y: 1_000_001 }, { strokeWidth: -1 },
    { strokeWidth: 101 }, { strokeWidth: undefined }, { rotationRadians: null },
    { rotationRadians: 1e20 }, { filled: 'false' }, { filled: 1 }, { boundTextId: 'note' }]) {
    refused([rectangle, { ...diamond, ...invalid }], path, 1, 'invalid-shape');
  }
  refused(null, path, 1, 'invalid-shapes');
  refused(Array(1), path, 1, 'invalid-shape');
  assert.deepEqual(sweep([], path), []);
});

test('input and edge comparison limits apply before deduplication and scanning', () => {
  const samples = Array(2048).fill(point(-8, 0));
  const shapes = Array(256).fill(rectangle);
  assert.equal(sweep([rectangle], samples).length, 1);
  assert.equal(sweep(shapes, samples.slice(0, 65)).length, 256);
  for (const [scene, path, reason] of [
    [[rectangle], [...samples, samples[0]], 'sample-limit'],
    [[...shapes, rectangle], [samples[0]], 'shape-limit'],
    [shapes, samples.slice(0, 66), 'comparison-limit'],
  ]) {
    assert.deepEqual(observeEraserShapeContacts(scene, path, 1), { supported: false, reason });
  }
});

test('stationary, parallel and corner tangencies survive a full turn in one-degree steps', () => {
  for (let degrees = 0; degrees < 360; degrees++) {
    const angle = degrees * Math.PI / 180;
    const shape = { ...rectangle, x: 15, y: -23, rotationRadians: angle };
    const corner = place(11, 10, angle);
    const start = place(7, 13, angle);
    const end = place(15, 7, angle);
    const along = [place(-20, -11, angle), place(20, -11, angle)];
    const parallel = sweep([shape], along, 4);
    assert.equal(parallel.length, 1);
    near(parallel[0].enter.position, 0.3);
    near(parallel[0].exit.position, 0.7);
    for (const [path, position] of [
      [[place(0, 11, angle)], 0], [[corner], 0],
      [[start, corner], 1], [[corner, start], 0], [[start, end], 0.5],
    ]) {
      const hits = sweep([shape], path, 4);
      assert.equal(hits.length, 1);
      assert.equal(hits[0].enter.position, hits[0].exit.position);
      near(hits[0].enter.position, position);
      near(hits[0].exit.position, position);
    }
  }
});

test('contact intervals agree with local point distances along an oblique sweep', () => {
  // Use symmetry in the first quadrant. The closest diamond side joins
  // (8, 0) to (0, 6), with squared length 100.
  function touches(shape, x, y) {
    x = Math.abs(x);
    y = Math.abs(y);
    let distance;
    let inside;
    if (shape.type === 'rectangle') {
      inside = x < 8 && y < 6;
      distance = inside ? Math.min(8 - x, 6 - y) : Math.hypot(Math.max(0, x - 8), Math.max(0, y - 6));
    } else {
      inside = x / 8 + y / 6 < 1;
      const t = Math.max(0, Math.min(1, ((8 - x) * 8 + y * 6) / 100));
      distance = Math.hypot(x - (8 - 8 * t), y - 6 * t);
    }
    return (shape.filled && inside) || distance <= 1.75;
  }

  for (const source of [rectangle, diamond]) {
    for (const filled of [false, true]) {
      const angle = 1.17;
      const shape = { ...source, filled, x: 15, y: -23, rotationRadians: angle };
      const path = [place(-14, -7, angle), place(11, 8, angle)];
      const hits = sweep([shape], path, 0.75);
      for (let i = 0; i <= 512; i++) {
        const t = i / 512;
        const observed = hits.some(hit => hit.enter.position <= t && t <= hit.exit.position);
        assert.equal(observed, touches(shape, -14 + 25 * t, -7 + 15 * t));
      }
    }
  }
});

test('only an own fill flag enables the interior and attached objects are outside this fixture', () => {
  const inherited = Object.assign(Object.create({ filled: true }), rectangle);
  assert.deepEqual(sweep([inherited], [point(0, 0)]), []);
  for (const binding of [{ boundElements: [{ type: 'arrow' }] }, { startBinding: {} },
    { endBinding: {} }, { containerId: 'note' }]) {
    assert.deepEqual(observeEraserShapeContacts([{ ...rectangle, ...binding }], [point(-8, 0)], 1),
      { supported: false, reason: 'invalid-shape' });
  }
});
