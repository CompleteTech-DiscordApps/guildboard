import assert from 'node:assert/strict';
import test from 'node:test';
import * as contact from './scene-eraser-shape-contact.mjs';

test('the deferred eraser contact fixture exposes no API', () => {
  assert.deepEqual(Object.keys(contact), []);
});
