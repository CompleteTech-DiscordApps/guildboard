import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyTextSession, createTextSessionTrial} from './canvas-text-session.mjs';

const id = 'text-session-existing-label';
const original = {id, type: 'text', text: 'Original synthetic label', originalText: 'Original synthetic label',
  x: 10, y: 20, width: 100, height: 20, isDeleted: false};
const edited = {...original, text: 'Edited synthetic label', originalText: 'Edited synthetic label'};
const baseline = {elements: [original], textEditor: null};
const opened = {elements: [original], textEditor: {value: original.text, focused: true}};
const typed = {elements: [{...original, text: 'Edited synthetic label'}],
  textEditor: {value: 'Edited synthetic label', focused: true}};
const finished = {elements: [edited], textEditor: null};

test('classifies a settled edit on the original element identity', () => {
  const result = classifyTextSession({baseline, opened, typed, settled: finished,
    callbacks: [{elements: [typed.elements[0]], textEditor: typed.textEditor}]});
  assert.equal(result.outcome, 'edited');
  assert.equal(result.identity, 'preserved');
  assert.equal(result.focusedWhileOpen, true);
  assert.equal(result.settledEditorOpen, false);
  assert.deepEqual(result.draftPresence, {typed: true, settled: false, observedInCallback: true});
  assert.equal(result.sceneChanged, true);
});

test('classifies cancellation only when settled content returns to the initial label', () => {
  const result = classifyTextSession({baseline, opened, typed, settled: baseline});
  assert.equal(result.outcome, 'cancelled');
  assert.equal(result.identity, 'preserved');
  assert.equal(result.sceneChanged, false);
});

test('reports a replacement ID instead of treating it as a successful edit', () => {
  const replacement = {...edited, id: 'replacement-label'};
  const result = classifyTextSession({baseline, opened, typed,
    settled: {elements: [replacement], textEditor: null}});
  assert.equal(result.outcome, 'unresolved-replaced-identity');
  assert.equal(result.identity, 'replaced');
});

test('reports an extra replacement text ID even if the original remains', () => {
  const replacement = {...edited, id: 'replacement-label'};
  const result = classifyTextSession({baseline, opened, typed,
    settled: {elements: [edited, replacement], textEditor: null}});
  assert.equal(result.outcome, 'unresolved-replaced-identity');
  assert.equal(result.identity, 'replaced');
});

test('keeps an editor that remains open unresolved even when its draft matches', () => {
  const result = classifyTextSession({baseline, opened, typed, settled: typed});
  assert.equal(result.outcome, 'unresolved-editor-still-open');
  assert.equal(result.settledEditorOpen, true);
  assert.equal(result.draftPresence.settled, true);
});

test('does not call transient onChange text a settled edit', () => {
  const transient = {elements: [{...original, text: 'Edited synthetic label'}],
    textEditor: {value: 'Edited synthetic label', focused: true}};
  const result = classifyTextSession({baseline, opened, typed, settled: baseline, callbacks: [transient]});
  assert.equal(result.outcome, 'cancelled');
  assert.equal(result.draftPresence.observedInCallback, true);
  assert.equal(result.sceneChanged, false);
});

test('records a missing editing control as unresolved', () => {
  const result = classifyTextSession({baseline, opened: baseline, typed: baseline, settled: baseline});
  assert.equal(result.outcome, 'unresolved-missing-initial-editing-control');
  assert.equal(result.identity, 'preserved');
});

test('retains bounded callback observations on the returned trial', () => {
  const callbacks = [
    {elements: [typed.elements[0]], textEditor: typed.textEditor, viewMode: false},
    {elements: [original], textEditor: null, viewMode: true},
  ];
  const trial = createTextSessionTrial({finish: 'viewer-switch', baseline, opened, typed,
    afterAction: baseline, settled: baseline, observed: {callbacks, overflow: false}});
  assert.deepEqual(trial.callbacks, callbacks);
  assert.equal(trial.callbackCount, callbacks.length);
  assert.equal(trial.callbackOverflow, false);
  assert.equal(trial.classification.draftPresence.observedInCallback, true);
});
