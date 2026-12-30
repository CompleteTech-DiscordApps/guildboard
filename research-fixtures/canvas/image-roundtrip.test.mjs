import assert from 'node:assert/strict';
import test from 'node:test';
import {compareAssetVariants, imageElements, imageFiles, observeImageRoundTrips} from './image-roundtrip.mjs';

function copyFiles(files) {
  return Object.fromEntries(Object.values(files).map(file => [file.id, {...file}]));
}

// Deterministic model adapter for the pinned serializer's observed mode contract.
// It intentionally makes restore-cache precedence explicit for offline comparisons.
async function modelRoundTrip({elements, files, mode, preloadedFiles}) {
  const serialized = {
    elements: structuredClone(elements),
    files: mode === 'local' ? copyFiles(files) : {},
  };
  const restored = {
    elements: structuredClone(serialized.elements),
    files: {...copyFiles(serialized.files), ...copyFiles(preloadedFiles)},
  };
  return {serialized, restored};
}

test('multi-image comparison tracks repeated and independent references by element ID', async () => {
  const observation = await observeImageRoundTrips(modelRoundTrip);
  assert.deepEqual(observation.elementIDs, ['element-shared-a', 'element-shared-b', 'element-independent']);
  assert.equal(observation.deletedElementID, 'element-deleted');
  assert.deepEqual(observation.repeatedReferenceElementIDs, ['element-shared-a', 'element-shared-b']);
  assert.deepEqual(observation.fileIDs, ['file-shared', 'file-independent']);
  for (const name of Object.keys(observation.cases)) {
    assert.equal(observation.idPreservation[name], true, name);
    assert.deepEqual(observation.cases[name].serializedReferences, {
      'element-shared-a': 'file-shared',
      'element-shared-b': 'file-shared',
      'element-independent': 'file-independent',
    });
  }
});

test('reference-only database output separates preserved references from missing bytes', async () => {
  const observation = await observeImageRoundTrips(modelRoundTrip);
  const clean = observation.cases['database-clean'];
  assert.deepEqual(clean.serializedAvailability, {'file-shared': false, 'file-independent': false});
  assert.deepEqual(clean.restoredAvailability, {'file-shared': false, 'file-independent': false});
  assert.deepEqual(clean.restoredReferences, clean.serializedReferences);
});

test('local output embeds data and seeded restore exposes synthetic cache supply', async () => {
  const observation = await observeImageRoundTrips(modelRoundTrip);
  const clean = observation.cases['local-clean'];
  const seeded = observation.cases['local-seeded'];
  assert.deepEqual(clean.restoredAvailability, {'file-shared': true, 'file-independent': true});
  assert.deepEqual(seeded.restoredAvailability, clean.restoredAvailability);
  assert.deepEqual(observation.cacheSuppliedMissingSharedFile, {database: true, local: false});
  assert.equal(observation.localEmbedsBothFiles, true);
  assert.equal(clean.restoredSharedBytes, imageFiles.shared.dataURL);
  assert.equal(clean.restoredIndependentBytes, imageFiles.independent.dataURL);
});

test('swapped file IDs remain visible even when the referenced bytes are available', () => {
  const live = imageElements.filter(element => !element.isDeleted);
  const swapped = live.map(element => element.id === 'element-independent'
    ? {...element, fileId: imageFiles.shared.id}
    : element.id === 'element-shared-a' ? {...element, fileId: imageFiles.independent.id} : {...element});
  const result = compareAssetVariants({
    baselineElements: live, baselineFiles: copyFiles(imageFiles),
    candidateElements: swapped, candidateFiles: copyFiles(imageFiles),
  });
  assert.equal(result.byElementID['element-shared-a'].preserved, false);
  assert.equal(result.byElementID['element-shared-b'].preserved, true);
  assert.equal(result.byElementID['element-independent'].preserved, false);
  assert.equal(result.byFileID['file-shared'].bytesSame, true);
});

test('constant-length byte changes are distinguished from unchanged bytes', () => {
  const changed = copyFiles(imageFiles);
  const baseline = copyFiles(imageFiles);
  changed['file-shared'].dataURL = baseline['file-shared'].dataURL.replace('AAECAw==', 'AAECAx==');
  const result = compareAssetVariants({
    baselineElements: imageElements, baselineFiles: baseline,
    candidateElements: imageElements, candidateFiles: changed,
  });
  assert.equal(result.byFileID['file-shared'].sameLength, true);
  assert.equal(result.byFileID['file-shared'].bytesSame, false);
  assert.deepEqual(result.byElementID['element-shared-a'], {
    baselineFileId: 'file-shared', candidateFileId: 'file-shared', preserved: true,
  });
});
