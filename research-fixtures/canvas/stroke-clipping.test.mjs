import assert from 'node:assert/strict';
import test from 'node:test';
import * as clipping from './stroke-clipping.mjs';

test('the deferred stroke clipping fixture exposes no API', () => {
  assert.deepEqual(Object.keys(clipping), []);
});
