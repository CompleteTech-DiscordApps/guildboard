import assert from 'node:assert/strict';
import test from 'node:test';
import {createPenNavigationTrace} from './pen-navigation.mjs';

const event = (type, id, kind, extra = {}) => ({type, id, kind, ...extra});

test('keeps a palm landing before a pen stroke incidental and starts the pen cleanly', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 4, 'touch', {pressure: 0.5}));
  trace.consume(event('pointerdown', 8, 'pen', {pressure: 0}));
  trace.consume(event('pointermove', 4, 'touch', {pressure: 0.7}));
  trace.consume(event('pointermove', 8, 'pen', {pressure: 0.4}));
  trace.consume(event('pointerup', 4, 'touch'));
  trace.consume(event('pointerup', 8, 'pen'));
  const result = trace.read();
  assert.equal(result.strokes.length, 1);
  assert.deepEqual(result.strokes[0].samples.map(({pressure}) => pressure), [0, 0.4, null]);
  assert.equal(result.contacts.filter(({kind}) => kind === 'touch').every(({role}) => role === 'incidental'), true);
});

test('keeps a palm landing during a stroke separate from the active pen', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 1, 'pen', {pressure: 0.2}));
  trace.consume(event('pointerdown', 2, 'touch', {pressure: 0.6}));
  trace.consume(event('pointermove', 2, 'touch', {pressure: 0.8}));
  trace.consume(event('pointermove', 1, 'pen', {pressure: 0.9}));
  trace.consume(event('pointerup', 2, 'touch'));
  trace.consume(event('pointerup', 1, 'pen'));
  const result = trace.read();
  assert.deepEqual(result.strokes[0].samples.map(({id}) => id), [1, 1, 1]);
  assert.equal(result.strokes[0].status, 'completed');
});

test('does not mix a second pen into the active stroke', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 1, 'pen'));
  trace.consume(event('pointerdown', 2, 'pen'));
  trace.consume(event('pointermove', 2, 'pen', {pressure: 0.5}));
  trace.consume(event('pointermove', 1, 'pen', {pressure: 0.7}));
  trace.consume(event('pointerup', 2, 'pen'));
  trace.consume(event('pointerup', 1, 'pen'));
  assert.deepEqual(trace.read().strokes[0].samples.map(({id}) => id), [1, 1, 1]);
  assert.equal(trace.read().contacts.find(({id}) => id === 2).role, 'incidental');
});

test('allows a released pointer identifier to be reused for a new stroke', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 3, 'pen'));
  trace.consume(event('pointerup', 3, 'pen'));
  trace.consume(event('pointerdown', 3, 'pen', {pressure: 0.25}));
  trace.consume(event('pointerup', 3, 'pen'));
  assert.deepEqual(trace.read().strokes.map(({id, status}) => [id, status]), [[3, 'completed'], [3, 'completed']]);
});

test('cancels on lost capture and ignores delayed samples until a fresh start', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 5, 'pen', {pressure: 0.3}));
  trace.consume(event('gotpointercapture', 5, 'pen'));
  trace.consume(event('lostpointercapture', 5, 'pen'));
  trace.consume(event('pointermove', 5, 'pen', {pressure: 0.9}));
  trace.consume(event('pointerup', 5, 'pen'));
  trace.consume(event('pointerdown', 5, 'pen', {pressure: 0.1}));
  trace.consume(event('pointerup', 5, 'pen'));
  const result = trace.read();
  assert.deepEqual(result.strokes.map(({status, samples}) => [status, samples.length]), [['cancelled', 1], ['completed', 2]]);
});

test('requires a fresh start after focus loss and ignores delayed release', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 9, 'pen'));
  trace.consume({type: 'blur'});
  trace.consume(event('pointerup', 9, 'pen'));
  trace.consume({type: 'focus'});
  trace.consume(event('pointermove', 9, 'pen', {pressure: 0.8}));
  assert.deepEqual(trace.read().strokes.map(({status, samples}) => [status, samples.length]), [['cancelled', 1]]);
  trace.consume(event('pointerdown', 9, 'pen'));
  trace.consume(event('pointerup', 9, 'pen'));
  assert.equal(trace.read().strokes[1].status, 'completed');
});

test('pointercancel ends the current stroke and a late move cannot extend it', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 10, 'pen', {pressure: 0.2}));
  trace.consume(event('pointercancel', 10, 'pen'));
  trace.consume(event('pointermove', 10, 'pen', {pressure: 0.9}));
  assert.deepEqual(trace.read().strokes.map(({status, samples}) => [status, samples.length]), [['cancelled', 1]]);
});

test('records absent pressure distinctly from legitimate zero pressure', () => {
  const trace = createPenNavigationTrace();
  trace.consume(event('pointerdown', 7, 'pen', {pressure: 0}));
  trace.consume(event('pointermove', 7, 'pen'));
  trace.consume(event('pointerup', 7, 'pen'));
  assert.deepEqual(trace.read().strokes[0].samples.map(({pressure}) => pressure), [0, null, null]);
});

test('an uninterrupted pen stroke completes with all samples in order', () => {
  const trace = createPenNavigationTrace();
  for (const [type, pressure] of [['pointerdown', 0], ['pointermove', 0.2], ['pointermove', 1], ['pointerup', 0.4]]) {
    trace.consume(event(type, 11, 'pen', {pressure}));
  }
  assert.deepEqual(trace.read().strokes[0].samples.map(({pressure}) => pressure), [0, 0.2, 1, 0.4]);
  assert.equal(trace.read().strokes[0].status, 'completed');
});

test('uses fixture-configured incidental device heuristics', () => {
  const trace = createPenNavigationTrace({incidentalKinds: ['touch', 'eraser']});
  trace.consume(event('pointerdown', 12, 'eraser'));
  trace.consume(event('pointerup', 12, 'eraser'));
  assert.equal(trace.read().contacts[0].role, 'incidental');
  assert.equal(trace.read().strokes.length, 0);
});

test('rejects malformed input and makes bounded trace overflow explicit', () => {
  const trace = createPenNavigationTrace({maxEntries: 2});
  assert.throws(() => trace.consume(event('pointerdown', -1, 'pen')), TypeError);
  assert.throws(() => trace.consume(event('pointerdown', 1, 'mouse', {pressure: 2})), TypeError);
  assert.deepEqual(trace.read().contacts, []);
  assert.deepEqual(trace.read().strokes, []);
  trace.consume(event('pointerdown', 1, 'pen'));
  trace.consume(event('pointermove', 1, 'pen'));
  trace.consume(event('pointerup', 1, 'pen'));
  assert.equal(trace.read().overflow, true);
  const snapshot = trace.read();
  snapshot.strokes[0].samples[0].pressure = 99;
  assert.notEqual(trace.read().strokes[0].samples[0].pressure, 99);
});
