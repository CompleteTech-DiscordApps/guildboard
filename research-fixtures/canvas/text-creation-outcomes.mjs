import {isDeepStrictEqual} from 'node:util';

const invalidCounts = () => ({
  seedCount: 0,
  observedCount: 0,
  preservedSeeds: 0,
  missingSeeds: 0,
  changedSeeds: 0,
  replacedSeeds: 0,
  addedLive: 0,
  addedDeleted: 0,
  duplicateIdGroups: 0,
});

function isElementList(snapshot) {
  return snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.elements) &&
    snapshot.elements.every(element => element !== null && typeof element === 'object' &&
      !Array.isArray(element) && typeof element.id === 'string' && element.id.length > 0 &&
      typeof element.isDeleted === 'boolean');
}

function groupDuplicates(elements) {
  const counts = new Map();
  for (const element of elements) counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
  return [...counts.values()].filter(count => count > 1).length;
}

/**
 * Compare two synthetic scene snapshots by element ID. The result intentionally
 * contains only classifications, counts, and fixed diagnostic codes; it never
 * copies element or note text into diagnostics.
 */
export function assessTextCreation({before, observed, intendedText} = {}) {
  const counts = invalidCounts();
  if (!isElementList(before) || !isElementList(observed) || typeof intendedText !== 'string') {
    return {classification: 'invalid', diagnostics: ['invalid-input'], counts};
  }

  const seeds = before.elements;
  const results = observed.elements;
  counts.seedCount = seeds.length;
  counts.observedCount = results.length;

  const beforeDuplicates = groupDuplicates(seeds);
  const observedDuplicates = groupDuplicates(results);
  counts.duplicateIdGroups = beforeDuplicates + observedDuplicates;
  if (counts.duplicateIdGroups > 0) {
    return {classification: 'invalid', diagnostics: ['duplicate-ids'], counts};
  }

  const seedById = new Map(seeds.map(element => [element.id, element]));
  const observedById = new Map(results.map(element => [element.id, element]));
  const diagnostics = [];

  for (const [id, seed] of seedById) {
    const result = observedById.get(id);
    if (result === undefined) {
      counts.missingSeeds += 1;
      continue;
    }
    if (isDeepStrictEqual(seed, result)) {
      counts.preservedSeeds += 1;
      continue;
    }
    counts.changedSeeds += 1;
    if (seed.type !== result.type || seed.isDeleted !== result.isDeleted) counts.replacedSeeds += 1;
  }

  if (counts.missingSeeds > 0) diagnostics.push('seed-missing');
  if (counts.replacedSeeds > 0) diagnostics.push('seed-id-replaced');
  if (counts.changedSeeds > 0) diagnostics.push('seed-changed');

  const added = results.filter(element => !seedById.has(element.id));
  const addedLive = added.filter(element => !element.isDeleted);
  const addedDeleted = added.filter(element => element.isDeleted);
  counts.addedLive = addedLive.length;
  counts.addedDeleted = addedDeleted.length;

  const exactCreatedText = addedLive.length === 1 && addedLive[0].type === 'text' &&
    addedLive[0].text === intendedText && addedLive[0].originalText === intendedText;
  const cancelledDraft = addedDeleted.length === 1 && addedDeleted[0].type === 'text' &&
    addedDeleted[0].text === '' && addedDeleted[0].originalText === '';
  if (addedLive.length > 1) diagnostics.push('extra-live-elements');
  else if (addedLive.length === 1 && !exactCreatedText) diagnostics.push('unexpected-live-element');
  if (addedDeleted.length > 0 && !(addedLive.length === 0 && cancelledDraft)) {
    diagnostics.push('unexpected-deleted-elements');
  }

  let classification = 'invalid';
  if (counts.missingSeeds === 0 && counts.changedSeeds === 0 && diagnostics.length === 0) {
    if (exactCreatedText && addedDeleted.length === 0) classification = 'created';
    else if (addedLive.length === 0 && (addedDeleted.length === 0 || cancelledDraft)) classification = 'cancelled';
  }

  return {classification, diagnostics, counts};
}
