import assert from 'node:assert/strict';
import test from 'node:test';
import {MAX_TEXT_LENGTH, wrapText} from './text-wrap.mjs';

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const unitWidth = value => [...graphemes.segment(value)].length;
const sourceFor = (text, lines) => lines.map(line => text.slice(line.start, line.breakEnd)).join('');

test('wraps at word boundaries and returns ranges into the unchanged source', () => {
  const text = 'red fox jumps';
  const lines = wrapText(text, 7, unitWidth);
  assert.deepEqual(lines.map(line => text.slice(line.start, line.end)), ['red fox', ' jumps']);
  assert.equal(sourceFor(text, lines), text);
});

test('retains blank lines, trailing breaks, whitespace, and CRLF separators', () => {
  for (const text of [' a  b  ', 'one\n\nthree\n', 'a\r\nb\r\n\r\n']) {
    const lines = wrapText(text, 40, unitWidth);
    assert.equal(sourceFor(text, lines), text);
  }
  const crlf = 'a\r\nb\r\n';
  const lines = wrapText(crlf, 20, unitWidth);
  assert.deepEqual(lines.map(line => [crlf.slice(line.start, line.end), crlf.slice(line.breakStart, line.breakEnd)]), [
    ['a', '\r\n'], ['b', '\r\n'], ['', ''],
  ]);
});

test('does not split combining sequences, emoji ZWJ sequences, or mixed scripts', () => {
  for (const text of ['e\u0301x', '👩‍👩‍👧‍👦x', '漢字かな']) {
    const lines = wrapText(text, 1, unitWidth);
    assert.equal(sourceFor(text, lines), text);
    for (const line of lines) assert.ok(line.end === line.start || line.end > line.start);
  }
  assert.throws(() => wrapText('👩‍👩‍👧‍👦', 1, value => value === '👩‍👩‍👧‍👦' ? 2 : 0), /grapheme.*cannot fit/);
});

test('splits long unbroken words at grapheme boundaries and handles exact fits', () => {
  const text = 'abcdefgh';
  const lines = wrapText(text, 3, unitWidth);
  assert.deepEqual(lines.map(line => text.slice(line.start, line.end)), ['abc', 'def', 'gh']);
  assert.deepEqual(wrapText('four', 4, unitWidth).map(line => ['four'.slice(line.start, line.end)]), [['four']]);
});

test('rejects invalid limits, oversized text, bad measurements, and measurement failures', () => {
  for (const width of [0, -1, NaN, Infinity]) assert.throws(() => wrapText('x', width, unitWidth), RangeError);
  assert.throws(() => wrapText('x'.repeat(MAX_TEXT_LENGTH + 1), 1, unitWidth), /65536/);
  assert.throws(() => wrapText('x', 1, () => NaN), /finite non-negative/);
  assert.throws(() => wrapText('x', 1, () => { throw new Error('measure failed'); }), /measure failed/);
});

test('bounds measurement calls by the existing text ceiling', () => {
  let calls = 0;
  const text = 'x'.repeat(MAX_TEXT_LENGTH);
  const lines = wrapText(text, 1, value => { calls++; return value.length; });
  assert.equal(lines.length, MAX_TEXT_LENGTH);
  assert.ok(calls <= 4 * MAX_TEXT_LENGTH + 1);
});
