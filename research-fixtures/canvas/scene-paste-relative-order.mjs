const DEFAULT_DIAGNOSTIC_LIMIT = 20;

function compareIds(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareElements(left, right) {
  if (left.index < right.index) return -1;
  if (left.index > right.index) return 1;
  return compareIds(left.id, right.id);
}

function indexScene(scene, name) {
  if (!Array.isArray(scene)) throw new TypeError(`${name} must be an array`);
  const byId = new Map();
  const duplicates = [];
  for (const element of scene) {
    if (!element || typeof element !== 'object' || Array.isArray(element)
      || typeof element.id !== 'string' || typeof element.index !== 'string'
      || typeof element.isDeleted !== 'boolean') {
      throw new TypeError(`${name} elements need string IDs and indices and a deletion flag`);
    }
    if (byId.has(element.id)) duplicates.push(element.id);
    else byId.set(element.id, element);
  }
  return { byId, duplicates: [...new Set(duplicates)].sort(compareIds) };
}

function bounded(values, limit) {
  return values.slice(0, limit);
}

/**
 * Compare source and destination layer order around a synthetic paste.
 * Mapping entries are [sourceId, pastedId] pairs so repeated or ambiguous keys
 * remain observable. Diagnostics contain identities and positions, never scene data.
 */
export function compareScenePasteRelativeOrder({
  sourceSubset,
  destinationBaseline,
  observedDestination,
  idMapping,
  diagnosticLimit = DEFAULT_DIAGNOSTIC_LIMIT,
}) {
  if (!Number.isInteger(diagnosticLimit) || diagnosticLimit < 0) {
    throw new TypeError('diagnosticLimit must be a non-negative integer');
  }
  const source = indexScene(sourceSubset, 'sourceSubset');
  const baseline = indexScene(destinationBaseline, 'destinationBaseline');
  const observed = indexScene(observedDestination, 'observedDestination');
  if (!Array.isArray(idMapping) || [...idMapping].some((entry) => !Array.isArray(entry)
    || entry.length !== 2 || typeof entry[0] !== 'string' || typeof entry[1] !== 'string')) {
    throw new TypeError('idMapping must be an array of [sourceId, pastedId] pairs');
  }

  const sourceOrder = sourceSubset.filter((element) => !element.isDeleted).sort(compareElements);
  const sourceIds = new Set(sourceSubset.map(({ id }) => id));
  const sourceEntries = new Map();
  const destinationEntries = new Map();
  for (const [sourceId, pastedId] of idMapping) {
    sourceEntries.set(sourceId, (sourceEntries.get(sourceId) ?? 0) + 1);
    destinationEntries.set(pastedId, (destinationEntries.get(pastedId) ?? 0) + 1);
  }
  const ambiguousMappings = idMapping.flatMap(([sourceId, pastedId], position) => {
    if ((sourceEntries.get(sourceId) ?? 0) > 1 || (destinationEntries.get(pastedId) ?? 0) > 1) {
      return [{ position, sourceId, pastedId }];
    }
    return [];
  });
  const mappingBySource = new Map();
  for (const [sourceId, pastedId] of idMapping) {
    if (!mappingBySource.has(sourceId)) mappingBySource.set(sourceId, pastedId);
  }

  const invalidMappingSources = idMapping
    .map(([sourceId], position) => ({ sourceId, position }))
    .filter(({ sourceId }) => !sourceIds.has(sourceId));
  const deletedMappingSources = idMapping
    .map(([sourceId], position) => ({ sourceId, position }))
    .filter(({ sourceId }) => source.byId.get(sourceId)?.isDeleted);
  const missingMappings = sourceOrder
    .filter(({ id }) => !mappingBySource.has(id))
    .map(({ id, index }) => ({ sourceId: id, sourceIndex: index }));
  const mappedCopies = sourceOrder.flatMap(({ id, index }) => {
    const pastedId = mappingBySource.get(id);
    return pastedId === undefined ? [] : [{ sourceId: id, sourceIndex: index, pastedId }];
  });

  const baselineLive = [...baseline.byId.values()].filter((element) => !element.isDeleted).sort(compareElements);
  const observedLive = [...observed.byId.values()].filter((element) => !element.isDeleted).sort(compareElements);
  const mappedIds = new Set(idMapping.map(([, pastedId]) => pastedId));
  const reusedIdentities = mappedCopies
    .filter(({ pastedId }) => baseline.byId.has(pastedId) || sourceIds.has(pastedId))
    .map(({ sourceId, pastedId }) => ({ sourceId, pastedId }));
  const absentCopies = mappedCopies
    .filter(({ pastedId }) => !observed.byId.has(pastedId))
    .map(({ sourceId, pastedId }) => ({ sourceId, pastedId }));
  const deletedCopies = mappedCopies
    .filter(({ pastedId }) => observed.byId.get(pastedId)?.isDeleted)
    .map(({ sourceId, pastedId }) => ({ sourceId, pastedId }));
  const absentBaseline = baselineLive
    .filter(({ id }) => !observed.byId.has(id))
    .map(({ id, index }) => ({ id, baselineIndex: index }));
  const deletedBaseline = baselineLive
    .filter(({ id }) => observed.byId.get(id)?.isDeleted)
    .map(({ id, index }) => ({ id, baselineIndex: index }));
  const unexpectedIdentities = observedLive
    .filter(({ id }) => {
      const original = baseline.byId.get(id);
      return (original && original.isDeleted) || (!original && !mappedIds.has(id));
    })
    .map(({ id, index }) => ({ id, observedIndex: index }));

  const survivingBaseline = baselineLive.filter(({ id }) => {
    const after = observed.byId.get(id);
    return after && !after.isDeleted;
  });
  const survivingObserved = observedLive.filter(({ id }) => baseline.byId.has(id)
    && !baseline.byId.get(id).isDeleted);
  const baselineOrder = survivingBaseline.map(({ id }) => id);
  const observedBaselineOrder = survivingObserved.map(({ id }) => id);
  const observedBaselinePositions = new Map(observedBaselineOrder.map((id, position) => [id, position]));
  const baselineOrderChanged = baselineOrder.length !== observedBaselineOrder.length
    || baselineOrder.some((id, position) => id !== observedBaselineOrder[position]);
  const baselinePositionChanges = baselineOrderChanged
    ? baselineOrder.flatMap((id, baselinePosition) => {
      const observedPosition = observedBaselinePositions.get(id);
      return observedPosition === -1 || observedPosition !== baselinePosition
        ? [{ id, baselinePosition, observedPosition: observedPosition === -1 ? null : observedPosition }]
        : [];
    })
    : [];

  const presentMappedCopies = mappedCopies.filter(({ pastedId }) => {
    const element = observed.byId.get(pastedId);
    return element && !element.isDeleted;
  });
  const actualMappedOrder = observedLive.filter(({ id }) => mappedIds.has(id)).map(({ id }) => id);
  const expectedMappedOrder = presentMappedCopies.map(({ pastedId }) => pastedId);
  const actualMappedPositions = new Map(actualMappedOrder.map((id, position) => [id, position]));
  const mappedOrderChanged = expectedMappedOrder.length !== actualMappedOrder.length
    || expectedMappedOrder.some((id, position) => id !== actualMappedOrder[position]);
  const mappedPositionChanges = mappedOrderChanged
    ? expectedMappedOrder.flatMap((id, sourcePosition) => {
      const observedPosition = actualMappedPositions.get(id);
      return observedPosition === -1 || observedPosition !== sourcePosition
        ? [{ id, sourcePosition, observedPosition: observedPosition === -1 ? null : observedPosition }]
        : [];
    })
    : [];

  const priorUnmapped = new Array(observedLive.length);
  const nextUnmapped = new Array(observedLive.length);
  let nearest = null;
  for (let position = 0; position < observedLive.length; position += 1) {
    priorUnmapped[position] = nearest;
    if (!mappedIds.has(observedLive[position].id)) nearest = observedLive[position];
  }
  nearest = null;
  for (let position = observedLive.length - 1; position >= 0; position -= 1) {
    nextUnmapped[position] = nearest;
    if (!mappedIds.has(observedLive[position].id)) nearest = observedLive[position];
  }
  const observedPositions = new Map(observedLive.map((element, position) => [element.id, position]));
  const interleaving = presentMappedCopies.map(({ sourceId, pastedId, sourceIndex }) => {
    const copied = observed.byId.get(pastedId);
    const position = observedPositions.get(pastedId);
    const previous = priorUnmapped[position];
    const next = nextUnmapped[position];
    return {
      sourceId,
      pastedId,
      sourceIndex,
      observedIndex: copied.index,
      between: { previousId: previous?.id ?? null, nextId: next?.id ?? null },
    };
  });

  const identityProblems = source.duplicates.length || baseline.duplicates.length || observed.duplicates.length
    || ambiguousMappings.length || invalidMappingSources.length || deletedMappingSources.length || missingMappings.length
    || reusedIdentities.length || absentCopies.length || deletedCopies.length
    || deletedBaseline.length || absentBaseline.length || unexpectedIdentities.length;
  const agreement = !identityProblems && !baselineOrderChanged && !mappedOrderChanged;

  return {
    agreement,
    diagnosticsTruncated: [
      source.duplicates, baseline.duplicates, observed.duplicates, ambiguousMappings,
      invalidMappingSources, deletedMappingSources, missingMappings, reusedIdentities, absentCopies, deletedCopies,
      absentBaseline, deletedBaseline, unexpectedIdentities, baselinePositionChanges,
      mappedPositionChanges, interleaving,
    ].some((items) => items.length > diagnosticLimit),
    duplicateIds: {
      source: bounded(source.duplicates, diagnosticLimit),
      baseline: bounded(baseline.duplicates, diagnosticLimit),
      observed: bounded(observed.duplicates, diagnosticLimit),
    },
    ambiguousMappings: bounded(ambiguousMappings, diagnosticLimit),
    invalidMappingSources: bounded(invalidMappingSources, diagnosticLimit),
    deletedMappingSources: bounded(deletedMappingSources, diagnosticLimit),
    missingMappings: bounded(missingMappings, diagnosticLimit),
    reusedIdentities: bounded(reusedIdentities, diagnosticLimit),
    absentCopies: bounded(absentCopies, diagnosticLimit),
    deletedCopies: bounded(deletedCopies, diagnosticLimit),
    absentBaseline: bounded(absentBaseline, diagnosticLimit),
    deletedBaseline: bounded(deletedBaseline, diagnosticLimit),
    unexpectedIdentities: bounded(unexpectedIdentities, diagnosticLimit),
    destinationOrder: {
      changed: baselineOrderChanged,
      positions: bounded(baselinePositionChanges, diagnosticLimit),
    },
    mappedCopyOrder: {
      changed: mappedOrderChanged,
      positions: bounded(mappedPositionChanges, diagnosticLimit),
    },
    interleaving: bounded(interleaving, diagnosticLimit),
  };
}
