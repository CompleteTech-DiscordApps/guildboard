import assert from 'node:assert/strict';
import test from 'node:test';
import { previewStylusToolHandoff } from './scene-stylus-tool-handoff.mjs';

const scope = { guildId: 'guild', boardId: 'board', generation: 1 };
const context = (view = scope, canWrite = true) => ({ type: 'context', ...view, canWrite });
const owner = { ...scope, pointerType: 'pen', pointerId: 'stylus', contactId: 'first' };
const point = (x, pressure) => ({ x, y: -x, ...(pressure === undefined ? {} : { pressure }) });
const begin = (tool = 'pen', sample = point(1), pen = owner) => ({ ...pen, type: 'begin', tool, sample });
const move = (sample, pen = owner) => ({ ...pen, type: 'move', sample });
const mark = (tool, pen = owner) => ({ ...pen, type: 'tool', tool });
const end = (pen = owner) => ({ ...pen, type: 'end' });
const run = (observations, maxEvents) => previewStylusToolHandoff({ observations, maxEvents });

test('one lift yields three separate intervals with samples in source order and no pen bridge', () => {
  const observations = [
    context(), begin('pen', point(8, 0)), move(point(8, 0.25)),
    { ...mark('eraser'), sample: point(5, 1) }, move(point(3)),
    mark('pen'), move(point(-7, 0.125)), { ...end(), sample: point(-9, 0) },
  ];
  const original = structuredClone(observations);
  const result = run(observations);
  assert.deepEqual(result.cancellations, []);
  assert.equal(result.exhausted, false);
  assert.deepEqual(result.tentative, [{
    ...scope, pointerId: 'stylus', contactId: 'first', startIndex: 1, endIndex: 7,
    segments: [
      { tool: 'pen', startIndex: 1, samples: [
        { index: 1, x: 8, y: -8, pressure: 0 }, { index: 2, x: 8, y: -8, pressure: 0.25 },
      ] },
      { tool: 'eraser', startIndex: 3, samples: [
        { index: 3, x: 5, y: -5, pressure: 1 }, { index: 4, x: 3, y: -3 },
      ] },
      { tool: 'pen', startIndex: 5, samples: [
        { index: 6, x: -7, y: 7, pressure: 0.125 }, { index: 7, x: -9, y: 9, pressure: 0 },
      ] },
    ],
  }]);
  const edges = result.tentative[0].segments.filter(s => s.tool === 'pen')
    .flatMap(({ samples }) => samples.slice(1).map((to, i) => [samples[i].index, to.index]));
  assert.deepEqual(edges, [[1, 2], [6, 7]]);
  assert.deepEqual(result.trace.map(row => row.index), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(result.trace.map(row => row.activeStart), [null, 1, 1, 1, 1, 1, 1, null]);
  assert.deepEqual(result.trace.map(row => row.activeTool),
    [null, 'pen', 'pen', 'eraser', 'eraser', 'pen', 'pen', null]);
  assert.deepEqual(observations, original);
  result.tentative[0].segments[0].samples[0].x = 100;
  assert.deepEqual(observations, original);
});

test('a tool interval with no samples still breaks continuity, repeated marks do not', () => {
  const result = run([context(), begin(), mark('pen'), move(point(2)), mark('eraser'),
    mark('pen'), move(point(40)), end()]);
  assert.deepEqual(result.tentative[0].segments.map(({ tool, startIndex, samples }) =>
    [tool, startIndex, samples.map(s => s.index)]), [['pen', 1, [1, 3]], ['pen', 5, [6]]]);
  assert.equal(result.trace[4].outcome, 'switched');
});

test('an eraser-only contact stays tentative and a duplicate end adds nothing', () => {
  const result = run([context(), begin('eraser', point(2, 0)), move(point(4, 1)), end(),
    { ...end(), sample: point(9) }]);
  assert.deepEqual(result.tentative, [{
    ...scope, pointerId: 'stylus', contactId: 'first', startIndex: 1, endIndex: 3,
    segments: [{ tool: 'eraser', startIndex: 1, samples: [
      { index: 1, ...point(2, 0) }, { index: 2, ...point(4, 1) },
    ] }],
  }]);
  assert.equal(result.trace[4].outcome, 'no-contact');
  assert.deepEqual(result.cancellations, []);
});

test('touch and non-owner observations cannot change, append to or finish the pen draft', () => {
  const touch = { ...owner, pointerType: 'touch', pointerId: 'finger', contactId: 'touch' };
  const other = { ...owner, pointerId: 'other' };
  const result = run([context(), begin(), begin('eraser', point(3), touch), move(point(4), touch),
    mark('eraser', other), move(point(5), other), { ...other, type: 'capture-lost' }, end(other),
    end(touch), move(point(6)), end()]);
  assert.deepEqual(result.cancellations, []);
  assert.equal(result.tentative.length, 1);
  assert.deepEqual(result.tentative[0].segments, [{
    tool: 'pen', startIndex: 1, samples: [{ index: 1, ...point(1) }, { index: 9, ...point(6) }],
  }]);
  assert.equal(result.tentative[0].endIndex, 10);
});

test('late samples and releases for a reused pointer cannot finish its next contact', () => {
  const next = { ...owner, contactId: 'next' };
  const result = run([context(), begin(), end(), begin('eraser', point(4), next),
    move(point(5)), mark('pen'), end(), move(point(6), next), end(next), end(next)]);
  assert.deepEqual(result.tentative.map(c => [c.contactId, c.endIndex, c.segments.map(s =>
    [s.tool, s.samples.map(p => p.index)])]), [
    ['first', 2, [['pen', [1]]]], ['next', 8, [['eraser', [3, 7]]]],
  ]);
  assert.deepEqual(result.cancellations, []);
});

test('replaying a previously lifted contact cannot start another draft or interrupt the owner', () => {
  const next = { ...owner, contactId: 'next' };
  const result = run([context(), begin(), end(), begin(), end(),
    begin('pen', point(5), next), begin(), end(), end(next)]);
  assert.deepEqual(result.tentative.map(c => [c.startIndex, c.endIndex]), [[1, 2], [5, 8]]);
  assert.deepEqual(result.cancellations, []);
  assert.equal(result.trace[3].outcome, 'replayed-start');
  assert.equal(result.trace[6].outcome, 'replayed-start');
});

for (const reason of ['capture-lost', 'cancel', 'hover']) {
  test(reason + ' discards every interval and requires a new begin', () => {
    const next = { ...owner, contactId: 'next' };
    const result = run([context(), begin(), mark('eraser'), move(point(2)), { ...owner, type: reason },
      mark('pen'), move(point(3)), end(), begin('pen', point(4), next), end(), end(next)]);
    assert.deepEqual(result.cancellations, [{
      ...scope, pointerId: 'stylus', contactId: 'first', startIndex: 1, endIndex: 4, reason,
    }]);
    assert.deepEqual(result.tentative.map(c => [c.startIndex, c.endIndex]), [[8, 10]]);
  });
}

test('ambiguous ownership cancels without adopting the conflicting observation', () => {
  const other = { ...owner, pointerId: 'other', contactId: 'conflict' };
  for (const conflict of [
    begin(), begin('eraser', point(9), other), { ...mark('eraser'), pointerId: null },
    { ...move(point(2)), contactId: undefined }, { ...move(point(2)), contactId: 'unknown' },
    { ...move(point(2)), pointerType: 'touch' },
  ]) {
    const next = { ...owner, contactId: 'fresh' };
    const result = run([context(), begin(), conflict, move(point(3)), end(other), end(),
      begin('pen', point(5), next), end(next)]);
    assert.deepEqual(result.cancellations.map(c => c.reason), ['ambiguous-contact']);
    assert.deepEqual(result.tentative.map(c => c.startIndex), [6]);
  }
});

test('repeated context preserves the draft and stale writable context cannot re-enable it', () => {
  const denied = { ...scope, generation: 2 };
  const result = run([context(), begin(), context(), end(), context(denied, false), context(),
    begin('pen', point(2), { ...owner, contactId: 'next' }), { ...begin(), ...denied },
    { ...end(), ...denied }]);
  assert.deepEqual(result.tentative.map(c => [c.startIndex, c.endIndex]), [[1, 3]]);
  assert.deepEqual(result.cancellations, []);
  assert.equal(result.trace[5].outcome, 'stale');
  assert.throws(() => run([context(), context(scope, false)]), TypeError);
});

test('only a writable context enables a begin and regrant never resumes a revoked draft', () => {
  const denied = { ...scope, generation: 2 };
  const restored = { ...owner, generation: 3 };
  const result = run([begin(), context(), begin(), mark('eraser'), move(point(2)), context(denied, false),
    { ...begin(), ...denied, canWrite: true }, { ...end(), ...denied }, context({ ...scope, generation: 3 }),
    move(point(4), restored), end(restored), begin('pen', point(5), restored), end(restored)]);
  assert.deepEqual(result.cancellations.map(c => [c.endIndex, c.reason]), [[5, 'write-lost']]);
  assert.deepEqual(result.tentative.map(c => [c.generation, c.startIndex, c.endIndex]), [[3, 11, 12]]);
  assert.equal(result.trace[6].outcome, 'ineligible');
});

test('board switch fences stale events even on return and rejects cross-guild samples', () => {
  const away = { ...scope, boardId: 'other', generation: 2 };
  const back = { ...scope, generation: 3 };
  const pen = { ...owner, ...back };
  const result = run([context(), begin(), context(away), move(point(9)), end(), context(back),
    begin('pen', point(5), pen), mark('eraser'), move(point(6)), end(),
    move(point(7), { ...pen, guildId: 'foreign' }), end({ ...pen, boardId: 'foreign' }),
    move(point(8), pen), end(pen)]);
  assert.deepEqual(result.cancellations.map(c => [c.boardId, c.reason]), [['board', 'context-changed']]);
  assert.deepEqual(result.tentative, [{
    ...back, pointerId: 'stylus', contactId: 'first', startIndex: 6, endIndex: 13,
    segments: [{ tool: 'pen', startIndex: 6, samples: [
      { index: 6, ...point(5) }, { index: 12, ...point(8) },
    ] }],
  }]);
  for (const i of [3, 4, 7, 8, 9, 10, 11]) assert.equal(result.trace[i].outcome, 'stale');
});

test('exhaustion never reads beyond the bound or promotes a partial contact', () => {
  const next = { ...owner, contactId: 'next' };
  const events = [context(), begin(), end(), begin('pen', point(3), next), mark('eraser', next),
    move(point(4), next), end(next)];
  const exact = run(events, 7);
  assert.equal(exact.exhausted, false);
  assert.equal(exact.tentative.length, 2);
  Object.defineProperty(events, 6, { get() { assert.fail('read past the event budget'); } });
  const result = run(events, 6);
  assert.equal(result.exhausted, true);
  assert.deepEqual(result.trace, exact.trace.slice(0, 6));
  assert.deepEqual(result.tentative, exact.tentative.slice(0, 1));
  assert.deepEqual(result.cancellations, [{
    ...scope, pointerId: 'stylus', contactId: 'next', startIndex: 3, endIndex: null, reason: 'exhausted',
  }]);
});

test('a missing lift is distinct from exhaustion and never completes a draft', () => {
  const result = run([context(), begin()], 2);
  assert.equal(result.exhausted, false);
  assert.deepEqual(result.tentative, []);
  assert.equal(result.cancellations[0].reason, 'missing-end');
});

test('invalid marks and samples discard the contact without inventing a segment', () => {
  for (const bad of [mark('unknown'), { ...move(point(2)), tool: 'eraser' },
    move({ x: NaN, y: 1 }), move(point(1_000_001)),
    move(point(1, Infinity)), move(point(1, -0.1)), move(point(1, 1.1)), move(null),
    { ...end(), sample: point(1, '0') }]) {
    const result = run([context(), begin(), bad, move(point(3)), end()]);
    assert.deepEqual(result.tentative, []);
    assert.equal(result.cancellations.length, 1);
    assert.equal(result.cancellations[0].endIndex, 2);
  }
});

test('bounds apply to ignored events too, and malformed contexts cannot grant writes', () => {
  for (const limit of [0, -1, 1.5, Infinity, 4097]) assert.throws(() => run([], limit), RangeError);
  assert.throws(() => run(null), TypeError);
  assert.throws(() => run([{ type: 'unknown' }]), TypeError);
  assert.throws(() => run([context(scope, 'yes')]), TypeError);
  const result = run(Array(4097).fill(end()));
  assert.equal(result.trace.length, 4096);
  assert.equal(result.exhausted, true);
  assert.deepEqual(result.tentative, []);
});
