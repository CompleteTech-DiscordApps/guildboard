import assert from 'node:assert/strict';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function captureShape(capture) {
  return Boolean(capture && Array.isArray(capture.elements) &&
    capture.files && typeof capture.files === 'object' && !Array.isArray(capture.files));
}

function summarizeCapture(capture) {
  const identities = new Set();
  const duplicateElementIds = [];
  const references = new Map();
  for (const element of capture.elements) {
    if (typeof element?.id === 'string') {
      if (identities.has(element.id)) duplicateElementIds.push(element.id);
      identities.add(element.id);
    }
    if (typeof element?.fileId === 'string') {
      references.set(element.fileId, (references.get(element.fileId) ?? 0) + 1);
    }
  }
  return {
    duplicateElementIds: [...new Set(duplicateElementIds)].sort(),
    references,
    files: capture.files,
  };
}

// Captures retain bytes only as comparison input. Returned diagnostics contain IDs,
// counts, membership flags and equality results, never file contents.
export function compareCanvasMultiAssetCapture({before, after} = {}) {
  if (!captureShape(before) || !captureShape(after)) {
    return {valid: false, reason: 'missing-or-invalid-capture'};
  }

  const left = summarizeCapture(before);
  const right = summarizeCapture(after);
  const ids = new Set([
    ...left.references.keys(), ...right.references.keys(),
    ...Object.keys(left.files), ...Object.keys(right.files),
  ]);
  const referenceMultiplicityChanges = [];
  const fileMembershipChanges = [];
  const mismatchedFileContents = [];
  const unexpectedFiles = [];
  const missingReferencedBytes = [];
  const retainedUnusedFiles = [];

  for (const fileId of [...ids].sort()) {
    const beforeReferences = left.references.get(fileId) ?? 0;
    const afterReferences = right.references.get(fileId) ?? 0;
    const beforeHasFile = Object.hasOwn(left.files, fileId);
    const afterHasFile = Object.hasOwn(right.files, fileId);
    if (beforeReferences !== afterReferences) {
      referenceMultiplicityChanges.push({fileId, before: beforeReferences, after: afterReferences});
    }
    if (beforeHasFile !== afterHasFile) {
      fileMembershipChanges.push({fileId, before: beforeHasFile, after: afterHasFile});
    }
    if (!beforeHasFile && afterHasFile) unexpectedFiles.push(fileId);
    if (beforeHasFile && afterHasFile &&
        JSON.stringify(canonical(left.files[fileId])) !== JSON.stringify(canonical(right.files[fileId]))) {
      mismatchedFileContents.push(fileId);
    }
    if (afterReferences > 0 && !afterHasFile) missingReferencedBytes.push(fileId);
    if (afterReferences === 0 && afterHasFile) retainedUnusedFiles.push(fileId);
  }

  return {
    valid: true,
    duplicateElementIds: [...new Set([...left.duplicateElementIds, ...right.duplicateElementIds])].sort(),
    referenceMultiplicityChanges,
    fileMembershipChanges,
    mismatchedFileContents,
    unexpectedFiles,
    missingReferencedBytes,
    retainedUnusedFiles,
  };
}

const sharedAsset = {
  id: 'fixture-shared-image-file',
  mimeType: 'image/gif',
  dataURL: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  created: 1,
};
const unusedAsset = {
  id: 'fixture-unused-image-file',
  mimeType: 'image/gif',
  dataURL: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  created: 2,
};

export async function probeCanvasMultiAssetRoundTrip(page, frame) {
  await page.evaluate(fileId => {
    window.editor.updateScene({
      elements: window.makeElements([
        {id: 'fixture-shared-image-a', type: 'image', fileId, x: 30, y: 30, width: 24, height: 24, status: 'saved'},
        {id: 'fixture-shared-image-b', type: 'image', fileId, x: 60, y: 30, width: 24, height: 24, status: 'saved'},
        {id: 'fixture-missing-image', type: 'image', fileId: 'fixture-missing-image-file', x: 90, y: 30, width: 24, height: 24, status: 'saved'},
      ]),
      captureUpdate: window.capture.NEVER,
    });
  }, sharedAsset.id);
  await page.evaluate(files => window.editor.addFiles(files), [sharedAsset, unusedAsset]);
  await frame();

  const captureLive = () => page.evaluate(() => ({
    elements: window.editor.getSceneElements().map(({id, fileId}) => ({id, fileId})),
    files: window.editor.getFiles(),
  }));
  const before = await captureLive();
  const roundTrip = type => page.evaluate(async type => {
    const {loadFromBlob, serializeAsJSON} = window.assetSerialization;
    const {editor} = window;
    const serialized = serializeAsJSON(editor.getSceneElements(), editor.getAppState(), editor.getFiles(), type);
    const parsed = JSON.parse(serialized);
    const restored = await loadFromBlob(new Blob([serialized], {type: 'application/json'}), null, null);
    return {
      serialized: {
        elements: parsed.elements.map(({id, fileId}) => ({id, fileId})),
        files: parsed.files ?? {},
      },
      loaded: {
        elements: restored.elements.map(({id, fileId}) => ({id, fileId})),
        files: restored.files ?? {},
      },
    };
  }, type);

  const local = await roundTrip('local');
  const database = await roundTrip('database');
  const comparisons = {
    localSerialized: compareCanvasMultiAssetCapture({before, after: local.serialized}),
    localLoaded: compareCanvasMultiAssetCapture({before, after: local.loaded}),
    databaseSerialized: compareCanvasMultiAssetCapture({before, after: database.serialized}),
    databaseLoaded: compareCanvasMultiAssetCapture({before, after: database.loaded}),
  };
  assert.ok(Object.values(comparisons).every(result => result.valid));
  return {before: compareCanvasMultiAssetCapture({before, after: before}), comparisons};
}
