import assert from 'node:assert/strict';
import test from 'node:test';
import {runHydrationTrace} from './hydration-sequences.mjs';

const rectangle = {id: 'rect', type: 'rectangle', x: 50, y: 50, width: 20, height: 20, isDeleted: false};
const moved = {...rectangle, x: 70};
const movedAgain = {...rectangle, x: 90};
const tombstone = {...rectangle, id: 'gone', isDeleted: true};

test('successive replacements, a genuine edit, and its duplicated callback are labeled separately', () => {
  const trace = runHydrationTrace([rectangle], [
    {kind: 'accept', label: 'replace-with-moved', elements: [moved]},
    {kind: 'callback', label: 'replacement-callback', cause: 'replacement', elements: [moved]},
    {kind: 'accept', label: 'replace-with-newer', elements: [movedAgain]},
    {kind: 'callback', label: 'newer-replacement-callback', cause: 'replacement', elements: [movedAgain]},
    {kind: 'callback', label: 'independent-local-edit', cause: 'local-edit', elements: [{...movedAgain, y: 80}]},
    {kind: 'callback', label: 'duplicate-local-edit-callback', cause: 'duplicate', elements: [{...movedAgain, y: 80}]},
  ]);

  assert.deepEqual(trace.missedEdits, []);
  assert.deepEqual(trace.falsePositives, []);
  assert.deepEqual(
    trace.records.filter(({kind}) => kind === 'callback').map(({candidate}) => candidate),
    [false, false, true, false],
  );
});

test('a delayed echo of an older accepted replacement becomes a false positive', () => {
  const trace = runHydrationTrace([rectangle], [
    {kind: 'accept', label: 'accept-first-replacement', elements: [moved]},
    {kind: 'callback', label: 'first-replacement-callback', cause: 'replacement', elements: [moved]},
    {kind: 'accept', label: 'accept-newer-replacement', elements: [movedAgain]},
    {kind: 'callback', label: 'newer-replacement-callback', cause: 'replacement', elements: [movedAgain]},
    {kind: 'callback', label: 'late-first-replacement-echo', cause: 'delayed-echo', elements: [moved]},
  ]);

  assert.deepEqual(trace.falsePositives.map(({label}) => label), ['late-first-replacement-echo']);
  assert.deepEqual(trace.missedEdits, []);
});

test('tombstones and element ordering affect the projection and can signal despite no local edit', () => {
  const second = {...rectangle, id: 'second', x: 120};
  const trace = runHydrationTrace([rectangle, second, tombstone], [
    {kind: 'callback', label: 'tombstone-omitted', cause: 'tombstone-change', elements: [rectangle, second]},
    {kind: 'accept', label: 'accept-full-scene', elements: [rectangle, second, tombstone]},
    {kind: 'callback', label: 'elements-reordered', cause: 'reordered-scene', elements: [second, rectangle, tombstone]},
  ]);

  assert.deepEqual(trace.falsePositives.map(({label}) => label), ['tombstone-omitted', 'elements-reordered']);
  assert.deepEqual(trace.missedEdits, []);
});

test('a local edit returning to an old geometry is still a candidate', () => {
  const trace = runHydrationTrace([rectangle], [
    {kind: 'accept', label: 'accept-intermediate-geometry', elements: [moved]},
    {kind: 'callback', label: 'intermediate-replacement', cause: 'replacement', elements: [moved]},
    {kind: 'callback', label: 'edit-back-to-old-geometry', cause: 'local-edit', elements: [rectangle]},
  ]);

  assert.equal(trace.records.at(-1).candidate, true);
  assert.deepEqual(trace.missedEdits, []);
});

test('a local edit that matches the last observed geometry is recorded as missed', () => {
  const trace = runHydrationTrace([rectangle], [
    {kind: 'accept', label: 'accept-first-geometry', elements: [moved]},
    {kind: 'callback', label: 'first-replacement-callback', cause: 'replacement', elements: [moved]},
    {kind: 'accept', label: 'accept-newer-geometry', elements: [movedAgain]},
    {kind: 'callback', label: 'independent-edit-to-observed-geometry', cause: 'local-edit', elements: [moved]},
  ]);

  assert.deepEqual(trace.missedEdits.map(({label}) => label), ['independent-edit-to-observed-geometry']);
  assert.deepEqual(trace.falsePositives, []);
});

test('scene-only values cannot distinguish a delayed echo from an equal local edit', () => {
  const sharedPrefix = [
    {kind: 'accept', label: 'accept-first', elements: [moved]},
    {kind: 'accept', label: 'accept-second', elements: [movedAgain]},
  ];
  const echo = runHydrationTrace([rectangle], [
    ...sharedPrefix,
    {kind: 'callback', label: 'echo', cause: 'delayed-echo', elements: [moved]},
  ]);
  const edit = runHydrationTrace([rectangle], [
    ...sharedPrefix,
    {kind: 'callback', label: 'edit', cause: 'local-edit', elements: [moved]},
  ]);

  assert.deepEqual(echo.records.at(-1).candidate, edit.records.at(-1).candidate);
  assert.equal(echo.records.at(-1).candidate, true);
  assert.deepEqual(echo.records.at(-1).scene, edit.records.at(-1).scene);
  assert.deepEqual(echo.records.at(-1).scene, [moved]);
  assert.deepEqual(echo.falsePositives.map(({label}) => label), ['echo']);
  assert.deepEqual(edit.missedEdits, []);
});
