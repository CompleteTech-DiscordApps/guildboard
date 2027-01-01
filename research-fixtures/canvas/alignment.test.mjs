import assert from 'node:assert/strict';
import test from 'node:test';
import {previewAlignment} from './alignment.mjs';

const item = (id, x, y, width, height, fields = {}) => ({
  id, type: 'rectangle', x, y, width, height, angle: 0, isDeleted: false,
  groupIds: [], boundTextId: null, containerId: null, ...fields,
});

function byId(preview) {
  return Object.fromEntries(preview.translations.map(({id, dx, dy}) => [id, {dx, dy}]));
}

test('aligns uneven dimensions against the first unit visible start, center and end', () => {
  const scene = [item('anchor', 10, 20, 40, 20), item('wide', 100, 5, 80, 60)];
  assert.deepEqual(byId(previewAlignment(scene, [['anchor'], ['wide']], 'x', 'start')),
    {anchor: {dx: 0, dy: 0}, wide: {dx: -90, dy: 0}});
  assert.deepEqual(byId(previewAlignment(scene, [['anchor'], ['wide']], 'x', 'center')),
    {anchor: {dx: 0, dy: 0}, wide: {dx: -110, dy: 0}});
  assert.deepEqual(byId(previewAlignment(scene, [['anchor'], ['wide']], 'y', 'end')),
    {anchor: {dx: 0, dy: 0}, wide: {dx: 0, dy: -25}});
});

test('uses rotated visible extents and keeps every member of a unit moving together', () => {
  const scene = [
    item('anchor', 10, 10, 20, 10, {angle: Math.PI / 2, groupIds: ['g']}),
    item('peer', 30, 40, 10, 10, {groupIds: ['g']}),
    item('other', 100, 10, 20, 20),
  ];
  const result = previewAlignment(scene, [['anchor', 'peer'], ['other']], 'x', 'start');
  assert.deepEqual(byId(result), {
    anchor: {dx: 0, dy: 0}, peer: {dx: 0, dy: 0}, other: {dx: -85, dy: 0},
  });
});

test('uses ellipse and diamond geometry for both axes and edges', () => {
  const angle = Math.PI / 4;
  for (const [type, extent] of [
    ['ellipse', Math.hypot(100 * Math.cos(angle), 40 * Math.sin(angle))],
    ['diamond', Math.max(100 * Math.cos(angle), 40 * Math.sin(angle))],
  ]) {
    const scene = [item('anchor', 0, 0, 0, 0), item('shape', 100, 200, 100, 40, {type, angle})];
    const extentY = type === 'ellipse' ? Math.hypot(100 * Math.sin(angle), 40 * Math.cos(angle))
      : Math.max(100 * Math.sin(angle), 40 * Math.cos(angle));
    for (const [axis, alignment, expected] of [
      ['x', 'start', -(150 - extent / 2)], ['x', 'end', -(150 + extent / 2)],
      ['y', 'start', -(220 - extentY / 2)], ['y', 'end', -(220 + extentY / 2)],
    ]) {
      const translation = byId(previewAlignment(scene, [['anchor'], ['shape']], axis, alignment)).shape;
      assert.ok(Math.abs(translation[axis === 'x' ? 'dx' : 'dy'] - expected) < 1e-10);
    }
  }
});

test('rejects point-based and unknown selected geometry', () => {
  for (const type of ['line', 'arrow', 'freedraw', 'unknown']) {
    const scene = [item('a', 0, 0, 1, 1), item('b', 10, 0, 10, 10, {type, points: [[0, 0], [10, 10]]})];
    assert.throws(() => previewAlignment(scene, [['a'], ['b']], 'x', 'start'), /unsupported element geometry/);
    assert.throws(() => previewAlignment(scene, [['b'], ['a']], 'y', 'end'), /unsupported element geometry/);
  }
});

test('rejects duplicate identities regardless of tombstone status or order', () => {
  const live = item('a', 0, 0, 1, 1);
  const deleted = {...live, isDeleted: true};
  const other = item('b', 2, 0, 1, 1);
  for (const pair of [[live, deleted], [deleted, live], [deleted, {...deleted}], [live, {...live}]]) {
    assert.throws(() => previewAlignment([...pair, other], [['a'], ['b']], 'x', 'start'), /identities must be present and unique/);
  }
});

test('bound labels travel with their container as a complete unit', () => {
  const box = item('box', 20, 20, 50, 30, {boundTextId: 'label'});
  const label = item('label', 30, 28, 30, 12, {type: 'text', containerId: 'box'});
  const other = item('other', 120, 20, 10, 10);
  const result = previewAlignment([box, label, other], [['box', 'label'], ['other']], 'x', 'end');
  assert.equal(byId(result).box.dx, byId(result).label.dx);
  assert.equal(byId(result).other.dx, -60);
});

test('same reference repeated alignment is idempotent and opposite directions work', () => {
  const scene = [item('anchor', 10, 10, 40, 20), item('left', -100, 10, 20, 20), item('right', 130, 10, 20, 20)];
  const units = [['anchor'], ['left'], ['right']];
  const start = previewAlignment(scene, units, 'x', 'start');
  const aligned = scene.map(element => ({...element, x: element.x + byId(start)[element.id].dx}));
  assert.deepEqual(previewAlignment(aligned, units, 'x', 'start').translations,
    scene.map(element => ({id: element.id, dx: 0, dy: 0})));
  const end = byId(previewAlignment(scene, units, 'x', 'end'));
  assert.ok(end.left.dx > 0);
  assert.ok(end.right.dx < 0);
});

test('translations preserve relative offsets within groups and leave input unchanged', () => {
  const scene = [item('a', 1, 2, 10, 10, {groupIds: ['g']}), item('b', 30, 4, 10, 10, {groupIds: ['g']}), item('c', 100, 2, 20, 20)];
  const before = structuredClone(scene);
  const result = byId(previewAlignment(scene, [['a', 'b'], ['c']], 'y', 'center'));
  assert.equal(result.a.dy, result.b.dy);
  assert.equal((scene[1].x + result.b.dx) - (scene[0].x + result.a.dx), 29);
  assert.deepEqual(scene, before);
});

test('rejects invalid axes, anchors and selection containers', () => {
  const scene = [item('a', 0, 0, 1, 1), item('b', 2, 0, 1, 1)];
  assert.throws(() => previewAlignment(scene, [['a'], ['b']], 'z', 'start'), TypeError);
  assert.throws(() => previewAlignment(scene, [['a'], ['b']], 'x', 'middle'), TypeError);
  assert.throws(() => previewAlignment(scene, [['a']], 'x', 'start'), TypeError);
  assert.throws(() => previewAlignment(scene, [['a'], ['missing']], 'x', 'start'), TypeError);
  assert.throws(() => previewAlignment(scene, [['a', 'a'], ['b']], 'x', 'start'), TypeError);
  assert.throws(() => previewAlignment(scene, [['a'], ['a', 'b']], 'x', 'start'), TypeError);
});

test('rejects partial group and bound-text dependency units', () => {
  const grouped = [item('a', 0, 0, 1, 1, {groupIds: ['g']}), item('b', 2, 0, 1, 1, {groupIds: ['g']}), item('c', 4, 0, 1, 1)];
  assert.throws(() => previewAlignment(grouped, [['a'], ['c']], 'x', 'start'), /partial group/);
  assert.throws(() => previewAlignment(grouped, [['a'], ['b'], ['c']], 'x', 'start'), /one selection unit/);

  const bound = [item('box', 0, 0, 10, 10, {boundTextId: 'text'}), item('text', 1, 1, 4, 4, {type: 'text', containerId: 'box'}), item('other', 20, 0, 1, 1)];
  assert.throws(() => previewAlignment(bound, [['box'], ['other']], 'x', 'start'), /one complete selection unit/);
});

test('rejects incomplete, overlapping and malformed identities before returning a preview', () => {
  const scene = [item('a', 0, 0, 1, 1), item('b', 2, 0, 1, 1)];
  assert.throws(() => previewAlignment([item('', 0, 0, 1, 1), scene[1]], [['',], ['b']], 'x', 'start'), TypeError);
  assert.throws(() => previewAlignment([scene[0], {...scene[1], id: 'a'}], [['a'], ['b']], 'x', 'start'), TypeError);
  assert.throws(() => previewAlignment([scene[0], {...scene[1], x: Number.NaN}], [['a'], ['b']], 'x', 'start'), /finite/);
});

test('a single invalid member in a large selection rejects the entire preview', () => {
  const scene = Array.from({length: 1200}, (_, index) => item(`i${index}`, index * 2, 0, 1, 1));
  scene[937] = item('i937', Number.MAX_SAFE_INTEGER, 0, 10, 1);
  const units = scene.map(element => [element.id]);
  assert.throws(() => previewAlignment(scene, units, 'x', 'center'), /coordinate|extent|translation/);
});

test('rejects translated positions and dimensions outside the element contract limits', () => {
  const xScene = [item('anchor', 1_000_000, 0, 100, 10), item('moving', 0, 0, 10, 10)];
  assert.throws(() => previewAlignment(xScene, [['anchor'], ['moving']], 'x', 'end'), /contract coordinate limit/);

  const yScene = [item('anchor', 0, 1_000_000, 10, 100), item('moving', 0, 0, 10, 10)];
  assert.throws(() => previewAlignment(yScene, [['anchor'], ['moving']], 'y', 'end'), /contract coordinate limit/);

  for (const dimensions of [{width: 1_000_001}, {height: 1_000_001}]) {
    const scene = [item('anchor', 0, 0, 10, 10), item('moving', 20, 0, 10, 10, dimensions)];
    assert.throws(() => previewAlignment(scene, [['anchor'], ['moving']], 'x', 'start'), /contract coordinate limit/);
  }
});
