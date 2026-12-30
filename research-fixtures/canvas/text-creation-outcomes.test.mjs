import assert from 'node:assert/strict';
import test from 'node:test';
import {assessTextCreation} from './text-creation-outcomes.mjs';

const seeds = [
  {id: 'seed-rect', type: 'rectangle', x: 10, text: undefined, isDeleted: false},
  {id: 'seed-note', type: 'text', text: 'private seed note', originalText: 'private seed note', isDeleted: false},
  {id: 'seed-deleted', type: 'rectangle', x: 30, isDeleted: true},
];

const snapshot = elements => ({elements});
const createdText = (text, id = 'new-text') => ({
  id, type: 'text', text, originalText: text, isDeleted: false,
});

test('classifies an intact scene as cancelled and counts a deleted draft as cancelled', () => {
  const plain = assessTextCreation({before: snapshot(seeds), observed: snapshot(seeds), intendedText: 'hello'});
  assert.equal(plain.classification, 'cancelled');
  assert.deepEqual(plain.diagnostics, []);
  assert.equal(plain.counts.preservedSeeds, 3);
  assert.equal(plain.counts.addedLive, 0);

  const draftTombstone = {id: 'draft', type: 'text', text: '', originalText: '', isDeleted: true};
  const cleared = assessTextCreation({
    before: snapshot(seeds), observed: snapshot([...seeds, draftTombstone]), intendedText: 'hello',
  });
  assert.equal(cleared.classification, 'cancelled');
  assert.equal(cleared.counts.addedDeleted, 1);
});

test('classifies one new live text element with exact intended text as created', () => {
  const intendedText = '  first line\nsecond line  ';
  const result = assessTextCreation({
    before: snapshot(seeds),
    observed: snapshot([...seeds, createdText(intendedText)]),
    intendedText,
  });
  assert.equal(result.classification, 'created');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.counts.addedLive, 1);
});

test('matches seeds by identity when scene order changes', () => {
  const reordered = [seeds[2], seeds[0], seeds[1], createdText('hello')];
  const result = assessTextCreation({
    before: snapshot(seeds), observed: snapshot(reordered), intendedText: 'hello',
  });
  assert.equal(result.classification, 'created');
  assert.equal(result.counts.preservedSeeds, 3);
});

test('detects replacement of a seed ID and changed seed content by identity', () => {
  const replacement = seeds.map(element => ({...element}));
  replacement[0] = {...replacement[0], type: 'ellipse'};
  replacement[1] = {...replacement[1], x: 99};
  const result = assessTextCreation({
    before: snapshot(seeds), observed: snapshot(replacement), intendedText: 'hello',
  });
  assert.equal(result.classification, 'invalid');
  assert.deepEqual(result.diagnostics, ['seed-id-replaced', 'seed-changed']);
  assert.equal(result.counts.replacedSeeds, 1);
  assert.equal(result.counts.changedSeeds, 2);
});

test('detects missing seeds and extra live elements', () => {
  const result = assessTextCreation({
    before: snapshot(seeds),
    observed: snapshot([seeds[0], seeds[1], createdText('hello'), {id: 'extra', type: 'rectangle', isDeleted: false}]),
    intendedText: 'hello',
  });
  assert.equal(result.classification, 'invalid');
  assert.ok(result.diagnostics.includes('seed-missing'));
  assert.ok(result.diagnostics.includes('extra-live-elements'));
  assert.equal(result.counts.missingSeeds, 1);
  assert.equal(result.counts.addedLive, 2);
});

test('reports ambiguous duplicate IDs without choosing an element', () => {
  const result = assessTextCreation({
    before: snapshot(seeds),
    observed: snapshot([...seeds, createdText('hello', 'seed-note')]),
    intendedText: 'hello',
  });
  assert.equal(result.classification, 'invalid');
  assert.ok(result.diagnostics.includes('duplicate-ids'));
  assert.equal(result.counts.duplicateIdGroups, 1);
});

test('does not accept trimmed, altered, or non-text creation values', () => {
  for (const element of [
    createdText('hello'),
    {...createdText('hello'), type: 'rectangle'},
  ]) {
    const result = assessTextCreation({
      before: snapshot(seeds), observed: snapshot([...seeds, element]), intendedText: ' hello ',
    });
    assert.equal(result.classification, 'invalid');
    assert.ok(result.diagnostics.includes('unexpected-live-element'));
  }
});

test('does not copy note text into diagnostics', () => {
  const secret = 'synthetic note must not appear';
  const changed = seeds.map(element => ({...element}));
  changed[1].text = secret;
  changed[1].originalText = secret;
  const result = assessTextCreation({
    before: snapshot(seeds), observed: snapshot(changed), intendedText: secret,
  });
  assert.ok(result.diagnostics.includes('seed-changed'));
  assert.equal(JSON.stringify(result.diagnostics).includes(secret), false);
  assert.equal(JSON.stringify(result).includes(secret), false);
});

test('returns a bounded invalid result for malformed input', () => {
  const result = assessTextCreation({before: null, observed: snapshot(seeds), intendedText: 'hello'});
  assert.equal(result.classification, 'invalid');
  assert.deepEqual(result.diagnostics, ['invalid-input']);
  assert.equal(result.counts.seedCount, 0);
});
