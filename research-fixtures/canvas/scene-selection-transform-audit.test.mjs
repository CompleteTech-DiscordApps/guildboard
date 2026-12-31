import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureSceneSelectionTransformSnapshot,
  compareSceneSelectionTransformSnapshots,
} from './scene-selection-transform-audit.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({
  id: id(tail), type: 'rectangle', isDeleted: false,
  x: 0, y: 0, width: 10, height: 8, angle: 0, points: [],
  strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid',
  strokeWidth: 1, strokeStyle: 'solid', roughness: 1, opacity: 100, roundness: null,
  groupIds: [], index,
  ...fields,
});

test('accepts compound target movement and an explicit companion without flagging it as unrelated', () => {
  const before = [
    element('1', 'a0', { groupIds: [id('8')] }),
    element('2', 'a1', { type: 'text', text: 'note', containerId: id('1'), groupIds: [id('8')] }),
    element('3', 'a2', { x: 40 }),
  ];
  const after = before.map((item) => item.id === id('1') || item.id === id('2')
    ? { ...item, x: item.x + 12, y: item.y - 4 }
    : item);
  const beforeSnapshot = captureSceneSelectionTransformSnapshot(before, [id('1')], [id('2')]);
  const afterSnapshot = captureSceneSelectionTransformSnapshot(after, [id('1')], [id('2')]);

  assert.deepEqual(compareSceneSelectionTransformSnapshots(beforeSnapshot, afterSnapshot), {
    missingTargets: [], duplicateIds: { before: [], after: [] },
    changedGeometry: [], changedStyle: [], changedGroupMembership: [], changedRelativeOrder: null,
  });
  assert.deepEqual(beforeSnapshot.selectedIds, [id('1')]);
  assert.deepEqual(beforeSnapshot.companionIds, [id('2')]);
});

test('reports deleted selected and companion members as missing targets', () => {
  const before = [element('1', 'a0'), element('2', 'a1')];
  const after = [element('2', 'a1', { isDeleted: true })];
  const report = compareSceneSelectionTransformSnapshots(
    captureSceneSelectionTransformSnapshot(before, [id('1')], [id('2')]),
    captureSceneSelectionTransformSnapshot(after, [id('1')], [id('2')]),
  );
  assert.deepEqual(report.missingTargets, [id('1'), id('2')]);
});

test('reports geometry, style and group changes on an unrelated sibling', () => {
  const before = [element('1', 'a0'), element('2', 'a1', { groupIds: [id('7')] })];
  const after = [element('1', 'a0'), element('2', 'a1', {
    x: 3, strokeColor: '#ff0000', groupIds: [id('9')],
  })];
  const report = compareSceneSelectionTransformSnapshots(
    captureSceneSelectionTransformSnapshot(before, [id('1')]),
    captureSceneSelectionTransformSnapshot(after, [id('1')]),
  );
  assert.equal(report.changedGeometry[0].id, id('2'));
  assert.equal(report.changedGeometry[0].fields.x.after, 3);
  assert.equal(report.changedStyle[0].fields.strokeColor.after, '#ff0000');
  assert.deepEqual(report.changedGroupMembership, [{ id: id('2'), before: [id('7')], after: [id('9')] }]);
});

test('reports relative order changes by display index and ignores scene array reshuffling', () => {
  const before = [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')];
  const reshuffled = [before[2], before[0], before[1]].map((item) => ({ ...item }));
  const unchanged = compareSceneSelectionTransformSnapshots(
    captureSceneSelectionTransformSnapshot(before, [id('1')]),
    captureSceneSelectionTransformSnapshot(reshuffled, [id('1')]),
  );
  assert.equal(unchanged.changedRelativeOrder, null);

  const reordered = [element('1', 'a0'), element('2', 'a2'), element('3', 'a1')];
  const changed = compareSceneSelectionTransformSnapshots(
    captureSceneSelectionTransformSnapshot(before, [id('1')]),
    captureSceneSelectionTransformSnapshot(reordered, [id('1')]),
  );
  assert.deepEqual(changed.changedRelativeOrder, {
    before: [id('2'), id('3')], after: [id('3'), id('2')],
  });
});

test('reports duplicate IDs in either captured scene', () => {
  const before = [element('1', 'a0'), element('2', 'a1'), element('2', 'a2')];
  const after = [element('1', 'a0'), element('2', 'a1')];
  const report = compareSceneSelectionTransformSnapshots(
    captureSceneSelectionTransformSnapshot(before, [id('1')]),
    captureSceneSelectionTransformSnapshot(after, [id('1')]),
  );
  assert.deepEqual(report.duplicateIds, { before: [id('2')], after: [] });
});

test('captures defensive copies of reused mutable scene and ID arrays', () => {
  const scene = [element('1', 'a0', { points: [{ x: 1, y: 2 }] }), element('2', 'a1')];
  const selectedIds = [id('1')];
  const companionIds = [id('2')];
  const before = captureSceneSelectionTransformSnapshot(scene, selectedIds, companionIds);
  scene[0].points[0].x = 99;
  scene.push(element('3', 'a2'));
  selectedIds[0] = id('3');
  companionIds.length = 0;

  assert.deepEqual(before.selectedIds, [id('1')]);
  assert.deepEqual(before.companionIds, [id('2')]);
  assert.equal(before.scene[0].points[0].x, 1);
  assert.equal(before.scene.length, 2);
});
