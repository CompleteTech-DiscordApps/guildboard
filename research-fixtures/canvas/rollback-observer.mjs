const MAX_ELEMENTS = 100;
const MAX_GROUPS_PER_ELEMENT = 32;
const MAX_ID_LENGTH = 128;
const MAX_TEXT_LENGTH = 4096;
const PHASES = ['before', 'staged', 'rollback'];

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function projectScene(scene) {
  if (!Array.isArray(scene) || scene.length > MAX_ELEMENTS) return null;
  const projected = [];
  const ids = new Set();
  for (const element of scene) {
    if (element === null || typeof element !== 'object' || Array.isArray(element)) return null;
    const {id, type, x, y, width, height, text = null, groupIds = [], isDeleted = false} = element;
    if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH || ids.has(id)) return null;
    if (typeof type !== 'string' || type.length === 0 || type.length > 64) return null;
    if (![x, y, width, height].every(finite)) return null;
    if (typeof text !== 'string' && text !== null) return null;
    if (typeof text === 'string' && text.length > MAX_TEXT_LENGTH) return null;
    if (!Array.isArray(groupIds) || groupIds.length > MAX_GROUPS_PER_ELEMENT ||
        groupIds.some(group => typeof group !== 'string' || group.length === 0 || group.length > MAX_ID_LENGTH)) return null;
    if (new Set(groupIds).size !== groupIds.length || typeof isDeleted !== 'boolean') return null;
    ids.add(id);
    projected.push({id, type, x, y, width, height, text, groupIds: [...groupIds].sort(), isDeleted});
  }
  projected.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  return projected;
}

function encode(value) {
  return JSON.stringify(value);
}

function sceneMatches(left, right) {
  return encode(left) === encode(right);
}

function elementMap(scene) {
  return new Map(scene.map(element => [element.id, element]));
}

function sameExceptGroups(left, right) {
  return encode({...left, groupIds: []}) === encode({...right, groupIds: []});
}

function callbackCategories(phase, actual, expected, observations) {
  const categories = new Set();
  if (sceneMatches(actual, expected)) return categories;
  categories.add('scene_mismatch');

  const actualById = elementMap(actual);
  const expectedById = elementMap(expected);
  if ([...expectedById.values()].some(element => element.isDeleted && !actualById.has(element.id))) {
    categories.add('omitted_tombstone');
  }

  const beforeById = elementMap(observations.before);
  const stagedById = elementMap(observations.staged);
  const rollbackById = elementMap(observations.rollback);
  for (const [id, beforeElement] of beforeById) {
    const stagedElement = stagedById.get(id);
    const rollbackElement = rollbackById.get(id);
    if (!stagedElement || !rollbackElement || !sceneMatches([beforeElement], [stagedElement]) ||
        !sceneMatches([beforeElement], [rollbackElement])) continue;
    const actualElement = actualById.get(id);
    if (!actualElement || !sceneMatches([beforeElement], [actualElement])) {
      categories.add('unrelated_control_drift');
    }
  }

  if (phase === 'rollback') {
    let rollbackMembers = 0;
    let stagedMembers = 0;
    for (const [id, stagedElement] of stagedById) {
      const rollbackElement = rollbackById.get(id);
      if (!rollbackElement || sceneMatches([stagedElement], [rollbackElement])) continue;
      const actualElement = actualById.get(id);
      if (actualElement && sceneMatches([actualElement], [stagedElement])) stagedMembers++;
      else if (actualElement && sceneMatches([actualElement], [rollbackElement])) rollbackMembers++;
    }
    if (stagedMembers > 0 && rollbackMembers > 0) categories.add('partial_rollback');
  }
  return categories;
}

/**
 * Compare independent complete scene observations with every callback assigned
 * to its observed phase. The result deliberately contains no scene data or IDs.
 */
export function inspectCompoundRollback(input) {
  const result = {phases: PHASES.map(phase => ({phase, discrepancies: []}))};
  const outputByPhase = new Map(result.phases.map(entry => [entry.phase, new Set()]));
  const finish = () => {
    for (const entry of result.phases) entry.discrepancies = [...outputByPhase.get(entry.phase)].sort();
    return result;
  };
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    for (const phase of PHASES) outputByPhase.get(phase).add('invalid_observation');
    return finish();
  }

  const observations = Object.fromEntries(PHASES.map(phase => [phase, projectScene(input[phase])]));
  for (const phase of PHASES) {
    if (observations[phase] === null) outputByPhase.get(phase).add('invalid_observation');
  }
  if (PHASES.some(phase => observations[phase] === null)) {
    for (const phase of PHASES) if (observations[phase] !== null) outputByPhase.get(phase).add('invalid_observation');
    return finish();
  }

  const beforeById = elementMap(observations.before);
  const stagedById = elementMap(observations.staged);
  const rollbackById = elementMap(observations.rollback);
  const beforeIds = [...beforeById.keys()].sort();
  if (!sceneMatches(beforeIds, [...stagedById.keys()].sort()) ||
      !sceneMatches(beforeIds, [...rollbackById.keys()].sort())) {
    outputByPhase.get('staged').add('scene_mismatch');
    outputByPhase.get('rollback').add('scene_mismatch');
  }
  if (![...beforeById.values()].some(element => element.isDeleted)) {
    outputByPhase.get('before').add('invalid_observation');
  }

  const changedMembers = [];
  for (const [id, beforeElement] of beforeById) {
    const stagedElement = stagedById.get(id);
    const rollbackElement = rollbackById.get(id);
    if (!stagedElement || !rollbackElement) continue;
    if (!sceneMatches([beforeElement], [stagedElement])) {
      if (beforeElement.isDeleted || stagedElement.isDeleted || !sameExceptGroups(beforeElement, stagedElement)) {
        outputByPhase.get('staged').add('unexpected_change');
      } else {
        changedMembers.push(id);
      }
    }
    if (!sceneMatches([beforeElement], [rollbackElement])) {
      outputByPhase.get('rollback').add('unexpected_change');
    }
    if (!changedMembers.includes(id) &&
        (!sceneMatches([beforeElement], [stagedElement]) || !sceneMatches([beforeElement], [rollbackElement]))) {
      outputByPhase.get('staged').add('unrelated_control_drift');
      if (!sceneMatches([beforeElement], [rollbackElement])) outputByPhase.get('rollback').add('unrelated_control_drift');
    }
  }
  const changedTypes = changedMembers.map(id => beforeById.get(id)?.type);
  if (changedMembers.length < 2 || !changedTypes.includes('text') || !changedTypes.some(type => type !== 'text')) {
    outputByPhase.get('staged').add('missing_transition');
  }
  if (sceneMatches(observations.before, observations.staged)) outputByPhase.get('staged').add('missing_transition');
  if (sceneMatches(observations.staged, observations.rollback) ||
      !sceneMatches(observations.before, observations.rollback)) {
    outputByPhase.get('rollback').add('missing_transition');
  }

  const callbacks = input.callbacks;
  if (!Array.isArray(callbacks) || callbacks.length > 300) {
    outputByPhase.get('staged').add('invalid_observation');
    outputByPhase.get('rollback').add('invalid_observation');
    return finish();
  }
  const seen = new Set();
  for (const callback of callbacks) {
    if (callback === null || typeof callback !== 'object' || Array.isArray(callback) || !PHASES.includes(callback.phase)) {
      outputByPhase.get('staged').add('invalid_observation');
      continue;
    }
    const {phase} = callback;
    const actual = projectScene(callback.elements);
    if (actual === null) {
      outputByPhase.get(phase).add('invalid_observation');
      continue;
    }
    seen.add(phase);
    for (const category of callbackCategories(phase, actual, observations[phase], observations)) {
      outputByPhase.get(phase).add(category);
    }
  }
  for (const phase of ['staged', 'rollback']) {
    if (!seen.has(phase)) outputByPhase.get(phase).add('missing_transition');
  }

  return finish();
}
