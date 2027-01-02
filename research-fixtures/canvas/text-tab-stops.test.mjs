import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutTabStops } from './text-tab-stops.mjs';

test('uses supplied fractional run advances and advances a tab beyond an exact stop', () => {
  const result = layoutTabStops('abc\tdef', [8.25, 2.5], 4, 10.5);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines[0], {
    sourceStart: 0,
    sourceEnd: 7,
    runs: [
      { type: 'text', text: 'abc', sourceStart: 0, sourceEnd: 3, width: 8.25, start: 10.5, end: 18.75 },
      { type: 'tab', sourceStart: 3, sourceEnd: 4, start: 18.75, end: 22.5 },
      { type: 'text', text: 'def', sourceStart: 4, sourceEnd: 7, width: 2.5, start: 22.5, end: 25 },
    ],
    width: 14.5,
  });
});

test('computes adjacent tab stops from the line offset with a fractional origin', () => {
  const result = layoutTabStops('\t\tA', [1], 4, 0.1);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines[0].runs.map(({ type, start, end }) => ({ type, start, end })), [
    { type: 'tab', start: 0.1, end: 4.1 },
    { type: 'tab', start: 4.1, end: 8.1 },
    { type: 'text', start: 8.1, end: 9.1 },
  ]);
  assert.equal(result.lines[0].width, 9);
});

test('adjacent and trailing tabs each advance and empty lines survive LF and CRLF', () => {
  const result = layoutTabStops('\t\r\n\tA\t\n', [1], 5);
  assert.equal(result.ok, true);
  assert.equal(result.lines.length, 3);
  assert.deepEqual(result.lines.map(({ sourceStart, sourceEnd, width }) => ({ sourceStart, sourceEnd, width })), [
    { sourceStart: 0, sourceEnd: 3, width: 5 },
    { sourceStart: 3, sourceEnd: 7, width: 10 },
    { sourceStart: 7, sourceEnd: 7, width: 0 },
  ]);
  assert.deepEqual(result.lines[0].runs.map(({ sourceStart, start, end }) => ({ sourceStart, start, end })), [
    { sourceStart: 0, start: 0, end: 5 },
  ]);
  assert.deepEqual(result.lines[1].runs.map(({ type, sourceStart, start, end }) => ({ type, sourceStart, start, end })), [
    { type: 'tab', sourceStart: 3, start: 0, end: 5 },
    { type: 'text', sourceStart: 4, start: 5, end: 6 },
    { type: 'tab', sourceStart: 5, start: 6, end: 10 },
  ]);
});

test('preserves UTF-16 source offsets for mixed scripts with injected widths', () => {
  const text = '漢字\t🙂e\u0301';
  const result = layoutTabStops(text, [6.75, 3.125], 8);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines[0].runs.map(({ text: run, sourceStart, sourceEnd, start, end }) =>
    ({ text: run, sourceStart, sourceEnd, start, end })), [
    { text: '漢字', sourceStart: 0, sourceEnd: 2, start: 0, end: 6.75 },
    { text: undefined, sourceStart: 2, sourceEnd: 3, start: 6.75, end: 8 },
    { text: '🙂e\u0301', sourceStart: 3, sourceEnd: 7, start: 8, end: 11.125 },
  ]);
});

test('matches a simple reference across deterministic varied lines', () => {
  const samples = ['a\tb\tccc', '\txy', 'one\r\ntwo', 'x\t\tq', ''];
  for (const text of samples) {
    const visibleRuns = text.split(/[\t\r\n]+/u).filter(Boolean);
    const advances = visibleRuns.map((run, index) => (run.length + index / 4) * 1.375);
    const interval = 3.5;
    const origin = -2.25;
    const actual = layoutTabStops(text, advances, interval, origin);
    assert.equal(actual.ok, true, text);
    const expected = [];
    let sourceStart = 0;
    let advanceIndex = 0;
    let cursor = 0;
    while (cursor < text.length) {
      let end = cursor;
      while (end < text.length && text[end] !== '\r' && text[end] !== '\n') end += 1;
      const content = text.slice(cursor, end);
      const newlineEnd = text[end] === '\r' && text[end + 1] === '\n' ? end + 2
        : text[end] === '\r' || text[end] === '\n' ? end + 1 : end;
      let x = origin;
      const runs = [];
      for (const token of content.split(/(\t)/u).filter((part) => part !== '')) {
        const start = x;
        if (token === '\t') x = origin + (Math.floor((x - origin) / interval) + 1) * interval;
        else x += advances[advanceIndex++];
        runs.push({ start, end: x });
      }
      expected.push({ sourceStart, sourceEnd: newlineEnd, width: x - origin, runs });
      sourceStart = newlineEnd;
      cursor = newlineEnd;
    }
    if (text.length === 0 || /(?:\r\n|\r|\n)$/u.test(text)) {
      expected.push({ sourceStart: text.length, sourceEnd: text.length, width: 0, runs: [] });
    }
    assert.equal(actual.lines.length, expected.length, text);
    actual.lines.forEach((line, index) => {
      assert.equal(line.width, expected[index].width, text);
      assert.equal(line.sourceStart, expected[index].sourceStart, text);
      assert.equal(line.sourceEnd, expected[index].sourceEnd, text);
      assert.deepEqual(line.runs.map(({ start, end }) => ({ start, end })), expected[index].runs, text);
    });
  }
});

test('rejects malformed inputs and missing, invalid, or extra advances without partial layouts', () => {
  for (const [text, advances, interval, origin, error] of [
    [3, [], 4, 0, 'INVALID_TEXT'],
    ['a', 2, 4, 0, 'INVALID_ADVANCES'],
    ['a', [1], 0, 0, 'INVALID_TAB_INTERVAL'],
    ['a', [1], 4, Infinity, 'INVALID_ORIGIN'],
    ['a', [], 4, 0, 'MISSING_ADVANCE'],
    ['a', [-1], 4, 0, 'INVALID_ADVANCE'],
    ['a', [NaN], 4, 0, 'INVALID_ADVANCE'],
    ['', [1], 4, 0, 'EXTRA_ADVANCES'],
  ]) {
    assert.deepEqual(layoutTabStops(text, advances, interval, origin), { ok: false, error });
  }
});

test('rejects coordinate overflow and excessive tokens before returning a layout', () => {
  assert.deepEqual(layoutTabStops('x', [Number.MAX_VALUE], 4, Number.MAX_VALUE), { ok: false, error: 'OVERFLOW' });
  assert.deepEqual(layoutTabStops('\t', [], Number.MAX_VALUE, Number.MAX_VALUE), { ok: false, error: 'OVERFLOW' });
  const tooManyTabs = '\t'.repeat(10_001);
  assert.deepEqual(layoutTabStops(tooManyTabs, [], 4), { ok: false, error: 'TOO_MANY_RUNS' });
});
