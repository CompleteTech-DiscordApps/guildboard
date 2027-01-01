import assert from 'node:assert/strict';
import test from 'node:test';
import {compareRemappedGraph} from './scene-group-copy-equivalence.mjs';
import {remapClosedSelection} from './scene-clipboard-repeat.mjs';

function seededClosedSelection(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state.toString(36);
  };
  const suffix = `${next()}-${next()}`;
  const box = `source-box-${suffix}`;
  const ellipse = `source-ellipse-${suffix}`;
  const text = `source-text-${suffix}`;
  const outer = `source-group-z-${suffix}`;
  const inner = `source-group-a-${suffix}`;
  return [
    {id: box, type: 'rectangle', name: `Sticky ${seed}`, groupIds: [outer, inner, outer],
      boundElements: [{id: text, type: 'text'}]},
    {id: ellipse, type: 'ellipse', name: `Shape ${seed}`, groupIds: [inner, outer]},
    {id: text, type: 'text', name: `Sticky ${seed}`, groupIds: [inner, outer], containerId: box},
  ];
}

function allocator(prefix) {
  let index = 0;
  return () => `${prefix}-${++index}`;
}

function copyFor(source, prefix) {
  return remapClosedSelection(source, allocator(prefix)).elements;
}

function hasCode(result, code) {
  return result.diagnostics.some(diagnostic => diagnostic.code === code);
}

test('seeded closed selections retain group order, text containers, and reciprocal references', () => {
  for (const seed of [17, 29, 53, 101]) {
    const source = seededClosedSelection(seed);
    const paste = copyFor(source, `renamed-copy-${seed}`);
    assert.deepEqual(compareRemappedGraph(source, paste), {ok: true, diagnostics: []});
  }
});

test('two successive pastes preserve structure and never alias the earlier paste', () => {
  for (const seed of [7, 41, 809]) {
    const source = seededClosedSelection(seed);
    const first = copyFor(source, `first-renamed-${seed}`);
    const second = copyFor(source, `second-renamed-${seed}`);
    assert.equal(compareRemappedGraph(source, first).ok, true);
    assert.deepEqual(compareRemappedGraph(source, second, {previousCopies: [first]}), {
      ok: true,
      diagnostics: [],
    });
  }
});

test('similar element names do not hide group collapse or first-occurrence order changes', () => {
  const source = seededClosedSelection(2026);
  const copy = copyFor(source, 'same-looking-name-copy');
  const collapsed = structuredClone(copy);
  const survivingGroup = collapsed[0].groupIds[0];
  for (const element of collapsed) element.groupIds = element.groupIds.map(() => survivingGroup);
  const reordered = structuredClone(copy);
  [reordered[1].groupIds[0], reordered[1].groupIds[1]] =
    [reordered[1].groupIds[1], reordered[1].groupIds[0]];

  assert.equal(hasCode(compareRemappedGraph(source, collapsed), 'group-membership-mismatch'), true);
  assert.equal(hasCode(compareRemappedGraph(source, collapsed), 'group-count-mismatch'), true);
  assert.equal(hasCode(compareRemappedGraph(source, reordered), 'group-membership-mismatch'), true);
});

test('swapped and dangling targets are reported by position rather than allocator labels', () => {
  const source = seededClosedSelection(31415);
  const copy = copyFor(source, 'similar-source-copy');
  const swapped = structuredClone(copy);
  swapped[0].boundElements[0].id = swapped[1].id;
  swapped[2].containerId = swapped[1].id;
  const dangling = structuredClone(copy);
  dangling[0].boundElements[0].id = 'similar-but-missing-text';
  dangling[2].containerId = 'similar-but-missing-box';

  assert.equal(hasCode(compareRemappedGraph(source, swapped), 'boundElements-target-mismatch'), true);
  assert.equal(hasCode(compareRemappedGraph(source, swapped), 'containerId-target-mismatch'), true);
  assert.equal(hasCode(compareRemappedGraph(source, dangling), 'boundElements-paste-dangling'), true);
  assert.equal(hasCode(compareRemappedGraph(source, dangling), 'containerId-paste-dangling'), true);
});

test('element and group aliases to an earlier paste are rejected even when relationships match', () => {
  const source = seededClosedSelection(88);
  const first = copyFor(source, 'earlier-paste');
  const later = copyFor(source, 'later-paste');
  later[0].id = first[0].id;
  later[1].groupIds[0] = first[1].groupIds[0];
  const result = compareRemappedGraph(source, later, {previousCopies: [first]});

  assert.equal(result.ok, false);
  assert.equal(hasCode(result, 'earlier-paste-element-alias'), true);
  assert.equal(hasCode(result, 'earlier-paste-group-alias'), true);
});

test('diagnostics are structural, bounded, and omit allocator strings', () => {
  const source = seededClosedSelection(909);
  const copy = copyFor(source, 'secret-looking-allocator-label');
  const malformed = Array.from({length: 30}, (_, index) => ({
    id: `dangling-allocator-label-${index}`,
    boundElements: [{id: `missing-allocator-label-${index}`, type: 'text'}],
    containerId: `missing-container-${index}`,
  }));
  const result = compareRemappedGraph(source, malformed);
  const serialized = JSON.stringify(result);

  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.length <= 17);
  assert.equal(serialized.includes('allocator-label'), false);
  assert.equal(compareRemappedGraph(source, copy).ok, true);
});
