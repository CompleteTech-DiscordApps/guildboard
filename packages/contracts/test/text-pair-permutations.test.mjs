const test = (_name, fn) => fn();
const assert = {
  equal(actual, expected, message) {
    if (!Object.is(actual, expected)) throw new Error(message || `Expected ${expected}, got ${actual}`);
  },
};
import { validateElementSceneV1 } from '@guildboard/contracts/element';

const makeId = (n) => `12345678-1234-1234-1234-${String(n).padStart(12, '0')}`;
const rectIds = [1, 2, 3].map(makeId);
const textIds = [11, 12, 13].map(makeId);
const controlRectId = makeId(21);
const controlTextId = makeId(22);
const extraRectId = makeId(31);
const extraTextId = makeId(32);

const element = (type, id, changes = {}) => ({
  schemaVersion: 1,
  id,
  elementRevision: '1',
  type,
  x: 0,
  y: 0,
  width: 20,
  height: 20,
  angle: 0,
  strokeColor: '#000000',
  backgroundColor: 'transparent',
  strokeWidth: 1,
  opacity: 100,
  index: 'a0',
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  ...(type === 'text' ? { text: 'same text', containerId: null } : {}),
  ...changes,
});

const choices = [null, ...textIds];
const assignments = (length) => {
  const result = [];
  const visit = (prefix) => {
    if (prefix.length === length) {
      result.push(prefix);
      return;
    }
    for (const value of choices) visit([...prefix, value]);
  };
  visit([]);
  return result;
};

// This oracle is expressed as two partial maps. It does not inspect validator
// results or construct expected scenes by copying validator logic.
const expectedPairingsAreValid = (forward, reverse) => {
  const forwardPairs = new Map();
  const reversePairs = new Map();
  for (let i = 0; i < rectIds.length; i++) {
    if (forward[i] !== null) forwardPairs.set(rectIds[i], forward[i]);
  }
  for (let i = 0; i < textIds.length; i++) {
    if (reverse[i] !== null) reversePairs.set(textIds[i], reverse[i]);
  }
  if (new Set(forwardPairs.values()).size !== forwardPairs.size) return false;
  if (new Set(reversePairs.values()).size !== reversePairs.size) return false;
  for (const [rectId, textId] of forwardPairs) {
    if (reversePairs.get(textId) !== rectId) return false;
  }
  for (const [textId, rectId] of reversePairs) {
    if (forwardPairs.get(rectId) !== textId) return false;
  }
  return true;
};

const shuffled = (items, seed) => {
  const result = [...items];
  let state = seed >>> 0;
  for (let i = result.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

const sceneFor = (forward, reverse) => {
  const scene = [];
  for (let i = 0; i < rectIds.length; i++) {
    scene.push(element('rectangle', rectIds[i], { boundTextId: forward[i] }));
  }
  for (let i = 0; i < textIds.length; i++) {
    scene.push(element('text', textIds[i], { containerId: reverse[i] }));
  }
  scene.push(element('rectangle', extraRectId));
  scene.push(element('text', extraTextId, { text: 'same text' }));
  scene.push(element('rectangle', controlRectId, { boundTextId: controlTextId }));
  scene.push(element('text', controlTextId, { containerId: controlRectId, text: 'same text' }));
  return scene;
};

test('scene validator matches every forward and reverse assignment across three pairs', () => {
  const cases = assignments(3);
  let index = 0;
  for (const forward of cases) {
    for (const reverse of cases) {
      const expected = expectedPairingsAreValid(forward, reverse);
      const scene = sceneFor(forward, reverse);
      // Each assignment is tested both in canonical order and a deterministic shuffle.
      for (const ordered of [scene, shuffled(scene, index + 1)]) {
        const actual = validateElementSceneV1(ordered);
        assert.equal(actual, expected, `assignment case ${index}`);
      }
      index++;
    }
  }
});

test('deleted endpoints invalidate their binding while unrelated and control pairs stay valid', () => {
  const forward = [textIds[0], textIds[1], textIds[2]];
  const reverse = [...rectIds];
  const base = sceneFor(forward, reverse);
  assert.equal(validateElementSceneV1(base), true, 'control case 0');

  for (const deletedId of [...rectIds, ...textIds]) {
    const changed = base.map((item) => item.id === deletedId ? { ...item, isDeleted: true } : item);
    assert.equal(validateElementSceneV1(changed), false, `deleted endpoint case ${deletedId}`);
  }

  const deletedUnbound = base.map((item) => item.id === extraTextId ? { ...item, isDeleted: true } : item);
  assert.equal(validateElementSceneV1(deletedUnbound), true, 'control case 1');
  const equalContent = base.filter((item) => item.id === extraTextId || item.id === controlTextId);
  assert.equal(equalContent[0].text, equalContent[1].text, 'distinct text IDs carry equal content');
  assert.equal(equalContent[0].id === equalContent[1].id, false, 'equal content keeps distinct IDs');
});
