import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCanvasMultiAssetCapture} from './canvas-multi-asset-roundtrip.mjs';

const asset = (dataURL = 'data:image/gif;base64,synthetic') => ({
  mimeType: 'image/gif', dataURL, created: 1,
});
const capture = (elements = [], files = {}) => ({elements, files});

test('reordered elements preserve reference multiplicity and file membership', () => {
  const files = {'shared-file': asset(), 'unused-file': asset()};
  const before = capture([
    {id: 'image-a', fileId: 'shared-file'},
    {id: 'image-b', fileId: 'shared-file'},
    {id: 'image-missing', fileId: 'missing-file'},
  ], files);
  const after = capture([...before.elements].reverse(), files);
  assert.deepEqual(compareCanvasMultiAssetCapture({before, after}), {
    valid: true,
    duplicateElementIds: [],
    referenceMultiplicityChanges: [],
    fileMembershipChanges: [],
    mismatchedFileContents: [],
    unexpectedFiles: [],
    missingReferencedBytes: ['missing-file'],
    retainedUnusedFiles: ['unused-file'],
  });
});

test('duplicate element identity is reported independently of reference counts', () => {
  const result = compareCanvasMultiAssetCapture({
    before: capture([{id: 'same', fileId: 'f'}], {f: asset()}),
    after: capture([
      {id: 'same', fileId: 'f'},
      {id: 'same', fileId: 'f'},
    ], {f: asset()}),
  });
  assert.deepEqual(result.duplicateElementIds, ['same']);
  assert.deepEqual(result.referenceMultiplicityChanges, [{fileId: 'f', before: 1, after: 2}]);
});

test('removing the last reference leaves retained unused bytes visible', () => {
  const result = compareCanvasMultiAssetCapture({
    before: capture([{id: 'image', fileId: 'f'}], {f: asset()}),
    after: capture([], {f: asset()}),
  });
  assert.deepEqual(result.referenceMultiplicityChanges, [{fileId: 'f', before: 1, after: 0}]);
  assert.deepEqual(result.fileMembershipChanges, []);
  assert.deepEqual(result.retainedUnusedFiles, ['f']);
  assert.deepEqual(result.missingReferencedBytes, []);
});

test('same file membership with different contents reports only the file ID', () => {
  const result = compareCanvasMultiAssetCapture({
    before: capture([{id: 'image', fileId: 'f'}], {f: asset('before-bytes')}),
    after: capture([{id: 'image', fileId: 'f'}], {f: asset('after-bytes')}),
  });
  assert.deepEqual(result.mismatchedFileContents, ['f']);
  assert.equal(JSON.stringify(result).includes('before-bytes'), false);
  assert.equal(JSON.stringify(result).includes('after-bytes'), false);
});

test('a newly registered file is reported as unexpected without exposing bytes', () => {
  const result = compareCanvasMultiAssetCapture({
    before: capture([], {}),
    after: capture([], {surprise: asset('private synthetic payload')}),
  });
  assert.deepEqual(result.unexpectedFiles, ['surprise']);
  assert.deepEqual(result.fileMembershipChanges, [{fileId: 'surprise', before: false, after: true}]);
  assert.equal(JSON.stringify(result).includes('private synthetic payload'), false);
});

test('missing captures return a byte-free invalid diagnostic', () => {
  assert.deepEqual(compareCanvasMultiAssetCapture({before: capture(), after: undefined}), {
    valid: false,
    reason: 'missing-or-invalid-capture',
  });
});

