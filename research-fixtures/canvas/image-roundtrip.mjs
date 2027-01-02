import assert from 'node:assert/strict';

// Tiny synthetic payloads keep the comparison deterministic and offline.
export const imageFiles = Object.freeze({
  shared: Object.freeze({id: 'file-shared', mimeType: 'image/gif', dataURL: 'data:image/gif;base64,AAECAw==', created: 1}),
  independent: Object.freeze({id: 'file-independent', mimeType: 'image/gif', dataURL: 'data:image/gif;base64,BAUGBw==', created: 2}),
});

export const imageElements = Object.freeze([
  Object.freeze({id: 'element-shared-a', type: 'image', fileId: imageFiles.shared.id, status: 'saved'}),
  Object.freeze({id: 'element-shared-b', type: 'image', fileId: imageFiles.shared.id, status: 'saved'}),
  Object.freeze({id: 'element-independent', type: 'image', fileId: imageFiles.independent.id, status: 'saved'}),
  Object.freeze({id: 'element-deleted', type: 'image', fileId: imageFiles.shared.id, isDeleted: true, status: 'saved'}),
]);

function liveReferences(elements) {
  return elements.filter(element => !element.isDeleted).map(({id, fileId}) => ({elementId: id, fileId}));
}

function fileAvailability(files, references) {
  return Object.fromEntries([...new Set(references.map(reference => reference.fileId))]
    .map(fileId => [fileId, Boolean(files?.[fileId])]));
}

function referenceMap(elements) {
  return Object.fromEntries(liveReferences(elements).map(({elementId, fileId}) => [elementId, fileId]));
}

function equalBytes(left, right) {
  return left?.dataURL === right?.dataURL;
}

/**
 * Compare a caller-supplied, offline serializer/loader against stable element IDs.
 * The adapter receives clean and seeded restore states so cache-supplied bytes are visible.
 */
export async function observeImageRoundTrips(serializeAndRestore) {
  assert.equal(typeof serializeAndRestore, 'function');
  const elements = imageElements.map(element => ({...element}));
  const files = Object.fromEntries(Object.values(imageFiles).map(file => [file.id, {...file}]));
  const live = elements.filter(element => !element.isDeleted);
  const cases = {};

  for (const mode of ['database', 'local']) {
    for (const seed of ['clean', 'seeded']) {
      const preloadedFiles = seed === 'clean' ? {} : {[imageFiles.shared.id]: {...imageFiles.shared}};
      const result = await serializeAndRestore({elements: live, files, mode, preloadedFiles});
      assert.ok(result?.serialized?.elements && result?.restored?.elements, `${mode}/${seed} adapter result`);
      cases[`${mode}-${seed}`] = {
        serializedReferences: referenceMap(result.serialized.elements),
        restoredReferences: referenceMap(result.restored.elements),
        serializedAvailability: fileAvailability(result.serialized.files, liveReferences(result.serialized.elements)),
        restoredAvailability: fileAvailability(result.restored.files, liveReferences(result.restored.elements)),
        restoredSharedBytes: result.restored.files?.[imageFiles.shared.id]?.dataURL ?? null,
        restoredIndependentBytes: result.restored.files?.[imageFiles.independent.id]?.dataURL ?? null,
      };
    }
  }

  return {
    elementIDs: live.map(({id}) => id),
    deletedElementID: elements.find(element => element.isDeleted)?.id,
    repeatedReferenceElementIDs: live.filter(element => element.fileId === imageFiles.shared.id).map(({id}) => id),
    fileIDs: Object.keys(files),
    cases,
    idPreservation: Object.fromEntries(Object.entries(cases).map(([name, observation]) => [
      name, JSON.stringify(observation.serializedReferences) === JSON.stringify(observation.restoredReferences),
    ])),
    cacheSuppliedMissingSharedFile: {
      database: cases['database-clean'].restoredAvailability[imageFiles.shared.id] === false
        && cases['database-seeded'].restoredAvailability[imageFiles.shared.id] === true,
      local: cases['local-clean'].restoredAvailability[imageFiles.shared.id] === false
        && cases['local-seeded'].restoredAvailability[imageFiles.shared.id] === true,
    },
    localEmbedsBothFiles: cases['local-clean'].restoredSharedBytes === imageFiles.shared.dataURL
      && cases['local-clean'].restoredIndependentBytes === imageFiles.independent.dataURL,
  };
}

/** Compare identity and byte changes without conflating availability with references. */
export function compareAssetVariants({baselineElements, baselineFiles, candidateElements, candidateFiles}) {
  const baselineReferences = referenceMap(baselineElements);
  const candidateReferences = referenceMap(candidateElements);
  const elementIDs = [...new Set([...Object.keys(baselineReferences), ...Object.keys(candidateReferences)])].sort();
  const byElementID = Object.fromEntries(elementIDs.map(id => [id, {
    baselineFileId: baselineReferences[id] ?? null,
    candidateFileId: candidateReferences[id] ?? null,
    preserved: baselineReferences[id] === candidateReferences[id],
  }]));
  const fileIDs = [...new Set([...Object.keys(baselineFiles ?? {}), ...Object.keys(candidateFiles ?? {})])].sort();
  const byFileID = Object.fromEntries(fileIDs.map(id => [id, {
    baselineAvailable: Boolean(baselineFiles?.[id]),
    candidateAvailable: Boolean(candidateFiles?.[id]),
    bytesSame: equalBytes(baselineFiles?.[id], candidateFiles?.[id]),
    sameLength: baselineFiles?.[id]?.dataURL?.length === candidateFiles?.[id]?.dataURL?.length,
  }]));
  return {byElementID, byFileID};
}
