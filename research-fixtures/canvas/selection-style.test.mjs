import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectSelectionStyle, previewSelectionStyle } from './selection-style.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, fields = {}) => ({
  id: id(tail), type: 'rectangle', isDeleted: false,
  strokeColor: '#000000', backgroundColor: 'transparent', opacity: 100, strokeWidth: 1,
  ...fields,
});

const samples = [
  element('1', { text: 'keep text', x: 5, width: 25, groupIds: [id('9')], boundTextId: id('2') }),
  element('2', { type: 'text', text: 'note text', x: 6, width: 20, groupIds: [id('9')], containerId: id('1'), boundTextId: null }),
  element('3', { type: 'ellipse', strokeColor: '#ffffff', opacity: 0, strokeWidth: 2 }),
];

test('inspector distinguishes empty, shared, transparent, zero and mixed values', () => {
  assert.deepEqual(inspectSelectionStyle(samples, [], 'opacity'), { status: 'empty', value: null });
  assert.deepEqual(inspectSelectionStyle(samples, [id('1'), id('2')], 'backgroundColor'), { status: 'shared', value: 'transparent' });
  assert.deepEqual(inspectSelectionStyle(samples, [id('3')], 'opacity'), { status: 'shared', value: 0 });
  assert.deepEqual(inspectSelectionStyle(samples, [id('1'), id('3')], 'strokeColor'), { status: 'mixed', value: null });
});

test('preview deduplicates IDs, reports only actual changes and preserves unrelated fields', () => {
  const before = structuredClone(samples);
  const result = previewSelectionStyle(samples, [id('1'), id('1'), id('2')], 'strokeWidth', 2);
  assert.deepEqual(result.changedIds, [id('1'), id('2')]);
  assert.equal(result.scene[0].strokeWidth, 2);
  assert.equal(result.scene[1].strokeWidth, 2);
  assert.equal(result.scene[0].text, before[0].text);
  assert.equal(result.scene[0].x, before[0].x);
  assert.deepEqual(result.scene[0].groupIds, before[0].groupIds);
  assert.equal(result.scene[0].boundTextId, before[0].boundTextId);
  assert.deepEqual(samples, before);
});

test('no-op preview reports no IDs and keeps input elements intact', () => {
  const result = previewSelectionStyle(samples, [id('1'), id('1')], 'backgroundColor', 'transparent');
  assert.deepEqual(result.changedIds, []);
  assert.notStrictEqual(result.scene, samples);
  assert.strictEqual(result.scene[0], samples[0]);
  assert.deepEqual(samples[0].backgroundColor, 'transparent');
});

test('invalid colors, unsupported fields and boundary widths reject atomically', () => {
  assert.throws(() => previewSelectionStyle(samples, [id('1'), id('2')], 'strokeColor', 'red'), TypeError);
  assert.throws(() => previewSelectionStyle(samples, [id('1')], 'fontFamily', 'sans'), TypeError);
  assert.throws(() => previewSelectionStyle(samples, [id('1')], 'strokeWidth', 0), TypeError);
  assert.throws(() => previewSelectionStyle(samples, [id('1')], 'strokeWidth', 100.1), TypeError);
  assert.equal(previewSelectionStyle(samples, [id('1')], 'strokeWidth', 0.1).scene[0].strokeWidth, 0.1);
  assert.equal(previewSelectionStyle(samples, [id('1')], 'strokeWidth', 100).scene[0].strokeWidth, 100);
});

test('missing and deleted selection members reject without a partial edit', () => {
  const deleted = [samples[0], element('2', { isDeleted: true })];
  assert.throws(() => previewSelectionStyle(samples, [id('1'), id('4')], 'opacity', 20), RangeError);
  assert.throws(() => previewSelectionStyle(deleted, [id('1'), id('2')], 'opacity', 20), RangeError);
  assert.equal(samples[0].opacity, 100);
});

test('invalid scene style and malformed IDs reject before preview', () => {
  assert.throws(() => previewSelectionStyle([element('1', { backgroundColor: '#ABCDEF' })], [id('1')], 'opacity', 0), TypeError);
  assert.throws(() => inspectSelectionStyle(samples, [id('1'), null], 'opacity'), TypeError);
  assert.throws(() => previewSelectionStyle([samples[0], samples[0]], [id('1')], 'opacity', 0), TypeError);
});
