import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScenePasteRelativeOrder } from './scene-paste-relative-order.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({
  id: id(tail), index, isDeleted: false, type: 'rectangle', text: `private-${tail}`, ...fields,
});
const compare = (source, baseline, observed, mapping, diagnosticLimit) =>
  compareScenePasteRelativeOrder({
    sourceSubset: source,
    destinationBaseline: baseline,
    observedDestination: observed,
    idMapping: mapping,
    ...(diagnosticLimit === undefined ? {} : { diagnosticLimit }),
  });
const pairs = (from, to) => from.map((tail, position) => [id(tail), id(to[position])]);

test('keeps destination survivors ordered and compares copies independently across interleaving', () => {
  const source = [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')];
  const baseline = [element('8', 'a0'), element('9', 'a2')];
  const observed = [element('8', 'a0'), element('4', 'a1'), element('9', 'a2'), element('5', 'a3'), element('6', 'a4')];
  const result = compare(source, baseline, observed, pairs(['1', '2', '3'], ['4', '5', '6']));

  assert.equal(result.agreement, true);
  assert.equal(result.destinationOrder.changed, false);
  assert.equal(result.mappedCopyOrder.changed, false);
  assert.deepEqual(result.interleaving.map(({ between }) => between), [
    { previousId: id('8'), nextId: id('9') },
    { previousId: id('9'), nextId: null },
    { previousId: id('9'), nextId: null },
  ]);
  assert.equal(JSON.stringify(result).includes('private-'), false);
});

test('detects reversed copies without assuming a destination placement policy', () => {
  const source = [element('1', 'a0'), element('2', 'a1')];
  const observed = [element('4', 'a0'), element('3', 'a1')];
  const result = compare(source, [], observed, pairs(['1', '2'], ['3', '4']));
  assert.equal(result.agreement, false);
  assert.equal(result.destinationOrder.changed, false);
  assert.equal(result.mappedCopyOrder.changed, true);
  assert.deepEqual(result.mappedCopyOrder.positions, [
    { id: id('3'), sourcePosition: 0, observedPosition: 1 },
    { id: id('4'), sourcePosition: 1, observedPosition: 0 },
  ]);
});

test('reports a disturbed unrelated destination layer', () => {
  const baseline = [element('8', 'a0'), element('9', 'a1'), element('a', 'a2')];
  const observed = [element('8', 'a0'), element('a', 'a1'), element('9', 'a2'), element('4', 'a3')];
  const result = compare([element('1', 'a0')], baseline, observed, [[id('1'), id('4')]]);
  assert.equal(result.destinationOrder.changed, true);
  assert.deepEqual(result.destinationOrder.positions, [
    { id: id('9'), baselinePosition: 1, observedPosition: 2 },
    { id: id('a'), baselinePosition: 2, observedPosition: 1 },
  ]);
});

test('separates absent, deleted, duplicate, reused and unexpected identities', () => {
  const source = [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')];
  const baseline = [element('8', 'a0'), element('9', 'a1'), element('a', 'a2')];
  const observed = [
    element('8', 'a0'),
    element('9', 'a1', { isDeleted: true }),
    element('4', 'a2'),
    element('4', 'a3'),
    element('b', 'a4'),
    element('c', 'a5', { isDeleted: true }),
  ];
  const result = compare(source, baseline, observed, [
    [id('1'), id('8')], [id('2'), id('c')], [id('3'), id('d')],
  ]);
  assert.equal(result.agreement, false);
  assert.deepEqual(result.reusedIdentities, [{ sourceId: id('1'), pastedId: id('8') }]);
  assert.deepEqual(result.deletedCopies, [{ sourceId: id('2'), pastedId: id('c') }]);
  assert.deepEqual(result.absentCopies, [{ sourceId: id('3'), pastedId: id('d') }]);
  assert.deepEqual(result.deletedBaseline, [{ id: id('9'), baselineIndex: 'a1' }]);
  assert.deepEqual(result.absentBaseline, [{ id: id('a'), baselineIndex: 'a2' }]);
  assert.deepEqual(result.duplicateIds.observed, [id('4')]);
  assert.deepEqual(result.unexpectedIdentities, [
    { id: id('4'), observedIndex: 'a2' }, { id: id('b'), observedIndex: 'a4' },
  ]);
});

test('treats each repeated paste as a fresh explicit mapping with new IDs', () => {
  const source = [element('1', 'a0'), element('2', 'a1')];
  const first = [element('3', 'a0'), element('4', 'a1')];
  const secondBaseline = first;
  const secondObserved = [...first, element('5', 'a2'), element('6', 'a3')];
  const result = compare(source, secondBaseline, secondObserved, pairs(['1', '2'], ['5', '6']));
  assert.equal(result.agreement, true);
  assert.deepEqual(result.reusedIdentities, []);
});

test('rejects pasted IDs that reuse any selected source identity', () => {
  const oneSource = [element('1', 'a0')];
  const selfMapped = compare(oneSource, [], [element('1', 'a0')], [[id('1'), id('1')]]);
  assert.equal(selfMapped.agreement, false);
  assert.deepEqual(selfMapped.reusedIdentities, [{ sourceId: id('1'), pastedId: id('1') }]);

  const twoSources = [element('1', 'a0'), element('2', 'a1')];
  const crossMapped = compare(twoSources, [], [element('2', 'a0'), element('3', 'a1')], [
    [id('1'), id('2')], [id('2'), id('3')],
  ]);
  assert.equal(crossMapped.agreement, false);
  assert.deepEqual(crossMapped.reusedIdentities, [{ sourceId: id('1'), pastedId: id('2') }]);
});

test('reports a baseline tombstone revived by the observed scene', () => {
  const source = [element('2', 'a0')];
  const baseline = [element('1', 'a0', { isDeleted: true })];
  const observed = [element('1', 'a0'), element('3', 'a1')];
  const result = compare(source, baseline, observed, [[id('2'), id('3')]]);

  assert.equal(result.agreement, false);
  assert.deepEqual(result.unexpectedIdentities, [{ id: id('1'), observedIndex: 'a0' }]);

  const mappedRevival = compare(source, baseline, [element('1', 'a0')], [[id('2'), id('1')]]);
  assert.equal(mappedRevival.agreement, false);
  assert.deepEqual(mappedRevival.unexpectedIdentities, [{ id: id('1'), observedIndex: 'a0' }]);
  assert.deepEqual(mappedRevival.reusedIdentities, [{ sourceId: id('2'), pastedId: id('1') }]);
});

test('rejects mappings from deleted source elements', () => {
  const deletedSource = element('1', 'a0', { isDeleted: true });
  const liveSource = element('2', 'a1');
  const result = compare([deletedSource, liveSource], [], [element('4', 'a0')], [
    [id('1'), id('3')], [id('2'), id('4')],
  ]);

  assert.equal(result.agreement, false);
  assert.deepEqual(result.deletedMappingSources, [{ sourceId: id('1'), position: 0 }]);
  assert.deepEqual(result.absentCopies, []);
});

test('marks ambiguous and out-of-selection mapping pairs before claiming agreement', () => {
  const source = [element('1', 'a0'), element('2', 'a1')];
  const observed = [element('3', 'a0'), element('4', 'a1')];
  const result = compare(source, [], observed, [
    [id('1'), id('3')], [id('1'), id('4')], [id('2'), id('4')], [id('9'), id('5')],
  ]);
  assert.equal(result.agreement, false);
  assert.equal(result.ambiguousMappings.length, 3);
  assert.deepEqual(result.invalidMappingSources, [{ sourceId: id('9'), position: 3 }]);
});

test('empty selections agree only when no unexpected destination identity appears', () => {
  assert.equal(compare([], [element('8', 'a0')], [element('8', 'a0')], []).agreement, true);
  const unexpected = compare([], [], [element('8', 'a0')], []);
  assert.equal(unexpected.agreement, false);
  assert.deepEqual(unexpected.unexpectedIdentities, [{ id: id('8'), observedIndex: 'a0' }]);
});

test('bounds positional diagnostics and validates its inputs', () => {
  const baseline = [element('8', 'a0'), element('9', 'a1'), element('a', 'a2')];
  const observed = [element('a', 'a0'), element('9', 'a1'), element('8', 'a2')];
  const result = compare([], baseline, observed, [], 1);
  assert.equal(result.diagnosticsTruncated, true);
  assert.equal(result.destinationOrder.positions.length, 1);
  assert.throws(() => compare([], [], [], {}, 1), TypeError);
  const sparsePair = new Array(2);
  sparsePair[0] = id('1');
  assert.throws(() => compare([element('1', 'a0')], [], [], [sparsePair]), TypeError);
  assert.throws(() => compare([], [], [], new Array(1)), TypeError);
  assert.throws(() => compare([], [], [], [], -1), TypeError);
  assert.throws(() => compare([element('1', 'a0', { isDeleted: undefined })], [], [], []), TypeError);
});
