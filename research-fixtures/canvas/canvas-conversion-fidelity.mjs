import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {preserveElementIds} from './preserve-ids.mjs';

function idCounts(elements) {
  const counts = new Map();
  for (const element of elements) {
    if (element && typeof element.id === 'string') {
      counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
    }
  }
  return counts;
}

function identityShape(element) {
  return JSON.stringify({
    type: element?.type ?? null,
    fields: Object.keys(element ?? {}).filter(key =>
      !['id', 'groupIds', 'containerId', 'fileId'].includes(key)).sort(),
  });
}

function inventory(elements, files, idToSourceIndex = new Map(), fileOrdinalById = new Map()) {
  const elementIndexById = new Map();
  elements.forEach((element, index) => {
    if (typeof element?.id === 'string' && !elementIndexById.has(element.id)) {
      elementIndexById.set(element.id, index);
    }
  });

  const groupOrdinals = new Map();
  const groupMemberships = elements.map(element => {
    const memberships = Array.isArray(element?.groupIds) ? element.groupIds : [];
    return memberships.map(groupId => {
      if (!groupOrdinals.has(groupId)) groupOrdinals.set(groupId, groupOrdinals.size);
      return groupOrdinals.get(groupId);
    });
  });

  const noteContainers = [];
  const imageFileReferences = [];
  elements.forEach((element, elementIndex) => {
    if (element?.containerId !== undefined && element.containerId !== null) {
      noteContainers.push({
        elementIndex,
        targetIndex: elementIndexById.get(element.containerId) ?? null,
      });
    }
    if (element?.fileId !== undefined && element.fileId !== null) {
      imageFileReferences.push({
        elementIndex,
        present: Object.hasOwn(files, element.fileId),
        fileOrdinal: fileOrdinalById.get(element.fileId) ?? null,
      });
    }
  });

  return {
    order: elements.map(element => idToSourceIndex.get(element?.id) ?? null),
    groupMemberships,
    noteContainers,
    imageFileReferences,
  };
}

function duplicatePositions(elements) {
  const first = new Map();
  const repeated = [];
  elements.forEach((element, index) => {
    if (typeof element?.id !== 'string') return;
    if (first.has(element.id)) repeated.push(index);
    else first.set(element.id, index);
  });
  return repeated;
}

function referenceBreaks(elements, files) {
  const byId = new Map();
  elements.forEach(element => {
    if (typeof element?.id === 'string' && !byId.has(element.id)) byId.set(element.id, element);
  });
  const broken = [];
  elements.forEach((element, elementIndex) => {
    if (element?.containerId != null) {
      const container = byId.get(element.containerId);
      if (!container || container.type !== 'rectangle') {
        broken.push({elementIndex, kind: 'note-container'});
      }
    }
    if (element?.fileId != null && !Object.hasOwn(files, element.fileId)) {
      broken.push({elementIndex, kind: 'image-file'});
    }
  });
  return broken;
}

/** Run an injected converter and retain only bounded structural diagnostics. */
export function observeCanvasConversion(converter, elements, files = {}) {
  assert.equal(typeof converter, 'function');
  assert.ok(Array.isArray(elements));
  assert.ok(files && typeof files === 'object' && !Array.isArray(files));

  const originalSnapshot = structuredClone(elements);
  const sourceCounts = idCounts(originalSnapshot);
  const sourceIndexById = new Map();
  const ambiguousSourceIds = [];
  originalSnapshot.forEach((element, index) => {
    if (typeof element?.id !== 'string') return;
    if (sourceCounts.get(element.id) > 1) {
      if (!ambiguousSourceIds.includes(index)) ambiguousSourceIds.push(index);
      return;
    }
    sourceIndexById.set(element.id, index);
  });
  const fileOrdinalById = new Map();
  const addFileOrdinal = element => {
    if (element?.fileId != null && !fileOrdinalById.has(element.fileId)) {
      fileOrdinalById.set(element.fileId, fileOrdinalById.size);
    }
  };
  originalSnapshot.forEach(addFileOrdinal);
  const before = inventory(originalSnapshot, files, sourceIndexById, fileOrdinalById);

  const converted = preserveElementIds(converter, elements);
  assert.ok(Array.isArray(converted), 'converter must return an element array');
  converted.forEach(addFileOrdinal);
  const outputCounts = idCounts(converted);
  const outputToSource = new Map();
  converted.forEach((element, index) => {
    if (typeof element?.id === 'string' && sourceCounts.get(element.id) === 1 &&
        outputCounts.get(element.id) === 1) {
      outputToSource.set(element.id, sourceIndexById.get(element.id));
    }
  });
  const after = inventory(converted, files, outputToSource, fileOrdinalById);

  const missingIds = [];
  originalSnapshot.forEach((element, sourceIndex) => {
    if (typeof element?.id === 'string' && outputCounts.get(element.id) !== 1) {
      missingIds.push(sourceIndex);
    }
  });
  const unexpectedIds = [];
  converted.forEach((element, outputIndex) => {
    if (typeof element?.id === 'string' && sourceCounts.get(element.id) !== 1) {
      unexpectedIds.push(outputIndex);
    }
  });

  const preservedSourceIndexes = new Set();
  const preservedOutputIndexes = new Set();
  converted.forEach((element, outputIndex) => {
    if (typeof element?.id === 'string' && sourceCounts.get(element.id) === 1 &&
        outputCounts.get(element.id) === 1) {
      preservedSourceIndexes.add(sourceIndexById.get(element.id));
      preservedOutputIndexes.add(outputIndex);
    }
  });

  // Pair regenerated identities only when the non-identity field shape is unique
  // on both sides. No element values or IDs are copied into the result.
  const sourceShapes = new Map();
  originalSnapshot.forEach((element, index) => {
    if (preservedSourceIndexes.has(index)) return;
    const shape = identityShape(element);
    const matches = sourceShapes.get(shape) ?? [];
    matches.push(index);
    sourceShapes.set(shape, matches);
  });
  const outputShapes = new Map();
  converted.forEach((element, index) => {
    if (preservedOutputIndexes.has(index)) return;
    const shape = identityShape(element);
    const matches = outputShapes.get(shape) ?? [];
    matches.push(index);
    outputShapes.set(shape, matches);
  });
  const reassignedIdentities = [];
  for (const [shape, sourceIndexes] of sourceShapes) {
    const outputIndexes = outputShapes.get(shape) ?? [];
    if (sourceIndexes.length === 1 && outputIndexes.length === 1) {
      const sourceIndex = sourceIndexes[0];
      const outputIndex = outputIndexes[0];
      if (originalSnapshot[sourceIndex]?.id !== converted[outputIndex]?.id) {
        reassignedIdentities.push({sourceIndex, outputIndex});
      }
    }
  }

  const inputMutated = !isDeepStrictEqual(elements, originalSnapshot);
  const establishedOrder = after.order.filter(sourceIndex => sourceIndex !== null);
  const reordered = establishedOrder.some((sourceIndex, index) =>
    index > 0 && sourceIndex < establishedOrder[index - 1]);

  return {
    counts: {input: originalSnapshot.length, output: converted.length},
    missingIds,
    repeatedIds: duplicatePositions(converted),
    unexpectedIds,
    reassignedIdentities,
    ambiguousSourceIds,
    orderChanged: reordered,
    before: {
      order: before.order,
      groupMemberships: before.groupMemberships,
      noteContainers: before.noteContainers,
      imageFileReferences: before.imageFileReferences,
    },
    after: {
      order: after.order,
      groupMemberships: after.groupMemberships,
      noteContainers: after.noteContainers,
      imageFileReferences: after.imageFileReferences,
    },
    brokenReferences: {
      before: referenceBreaks(originalSnapshot, files),
      after: referenceBreaks(converted, files),
    },
    inputMutated,
  };
}

export function runCanvasConversionFidelity(converter, elements, files = {}) {
  return observeCanvasConversion(converter, elements, files);
}
