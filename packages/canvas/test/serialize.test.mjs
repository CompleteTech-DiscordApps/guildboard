const test = (_name, fn) => fn();
const assert = {
  equal(actual, expected) { if (!Object.is(actual, expected)) throw new Error(`Expected ${expected}, got ${actual}`); },
  notEqual(actual, expected) { if (Object.is(actual, expected)) throw new Error('Values unexpectedly identical'); },
  deepEqual(actual, expected) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Values differ'); },
};
import { serializeEditorScene, deserializeCanvasScene, CANVAS_SERIALIZE_LIMITS } from '../dist/serialize.js';

const id = '123e4567-e89b-42d3-a456-426614174000';
const other = '123e4567-e89b-42d3-a456-426614174001';
const rect = () => ({ id, type: 'rectangle', x: 0, y: 1, width: 50, height: 40, angle: 0, strokeColor: '#000000', backgroundColor: 'transparent', strokeWidth: 1, opacity: 100, index: 'a0', groupIds: [], isDeleted: false, link: null, locked: false, boundTextId: null });
const revisions = () => new Map([[id, '1'], [other, '2']]);
const encode = (elements, map = revisions()) => serializeEditorScene({ schemaVersion: 1, elements }, map);

test('round trips supported element types, server revision and ignores editor version metadata', () => {
  for (const type of ['rectangle', 'ellipse', 'diamond', 'freedraw', 'line', 'arrow', 'text']) {
    const element = { ...rect(), type, version: 900, versionNonce: 4 };
    if (['freedraw', 'line', 'arrow'].includes(type)) element.points = [[0, 0], [1, 2]];
    if (type === 'arrow') Object.assign(element, { startBinding: null, endBinding: null, elbowed: false });
    if (type === 'text') Object.assign(element, { text: 'hello 🌍', containerId: null });
    const result = encode([element]);
    assert.equal(result.ok, true);
    assert.equal(result.scene.elements[0].elementRevision, '1');
    assert.equal('version' in result.scene.elements[0], false);
    const back = deserializeCanvasScene(result.scene);
    assert.equal(back.ok, true);
    assert.equal(back.elements[0].type, type);
    assert.notEqual(back.elements[0].groupIds, element.groupIds);
  }
});

test('reciprocal sticky binding and tombstones are validated together', () => {
  const a = { ...rect(), boundTextId: other };
  const b = { ...rect(), id: other, type: 'text', text: 'note', containerId: id };
  assert.equal(encode([a, b]).ok, true);
  assert.equal(encode([a]).ok, false);
  assert.equal(encode([a, { ...b, isDeleted: true }]).ok, false);
  assert.equal(encode([rect(), rect()]).ok, false);
});

test('rejects excluded features, unknown or unsafe fields and untrusted revisions', () => {
  for (const extra of [{ link: 'https://example.org' }, { locked: true }, { customData: {} }, { token: 'secret' }, { elementRevision: '999' }, { type: 'image' }, { x: Infinity }, { groupIds: ['bad'] }]) {
    const item = { ...rect(), ...extra };
    const before = structuredClone(item);
    assert.equal(encode([item]).ok, false);
    assert.deepEqual(item, before);
  }
  assert.equal(encode([rect()], new Map()).ok, false);
  assert.equal(encode([{ ...rect(), type: 'arrow', points: [[0, 0], [1, 1]], startBinding: {}, endBinding: null, elbowed: false }]).ok, false);
});

test('versions, bounds, failures and canonical input fail closed', () => {
  assert.equal(serializeEditorScene({ schemaVersion: 2, elements: [] }, revisions()).code, 'UNSUPPORTED_VERSION');
  assert.equal(deserializeCanvasScene({ schemaVersion: 2, elements: [] }).code, 'UNSUPPORTED_VERSION');
  assert.equal(deserializeCanvasScene({ schemaVersion: 1, elements: [], token: 'secret' }).ok, false);
  assert.equal(encode(Array(CANVAS_SERIALIZE_LIMITS.elements + 1).fill(rect())).ok, false);
  assert.equal(encode([{ ...rect(), type: 'text', text: 'a'.repeat(4097), containerId: null }]).ok, false);
  assert.equal(encode([{ ...rect(), type: 'text', text: '\ud800', containerId: null }]).ok, false);
  assert.equal(encode([{ ...rect(), type: 'line', points: Array(1025).fill([0, 0]) }]).ok, false);
  const getter = { ...rect() }; Object.defineProperty(getter, 'x', { enumerable: true, get() { throw Error('unexpected'); } });
  assert.equal(encode([getter]).ok, false);
  const broken = { get() { throw Error('unavailable'); } };
  assert.equal(encode([rect()], broken).ok, false);
});

test('deserialization stops validating elements when the byte budget is exceeded', () => {
  const points = Array.from({ length: 1024 }, () => [0, 0]);
  const lines = Array.from({ length: 180 }, (_, i) => ({
    ...rect(), id: `123e4567-e89b-42d3-a456-${i.toString(16).padStart(12, '0')}`,
    type: 'line', points, schemaVersion: 1, elementRevision: '1',
  }));
  let inspected = false;
  const beyondBudget = new Proxy({}, { getOwnPropertyDescriptor() { inspected = true; throw Error('inspected past budget'); } });
  const result = deserializeCanvasScene({ schemaVersion: 1, elements: [...lines, beyondBudget] });
  assert.equal(result.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(inspected, false);
});

test('deserialization checks scene relationships and array shape after bounding elements', () => {
  const canonical = { ...rect(), schemaVersion: 1, elementRevision: '1' };
  const scene = (elements) => deserializeCanvasScene({ schemaVersion: 1, elements });
  assert.equal(scene([canonical, canonical]).code, 'INVALID_MESSAGE');
  assert.equal(scene([{ ...canonical, boundTextId: other }]).code, 'INVALID_MESSAGE');
  const text = { ...canonical, id: other, type: 'text', text: 'note', containerId: id };
  const valid = scene([{ ...canonical, boundTextId: other }, text]);
  assert.equal(valid.ok, true);
  assert.equal('elementRevision' in valid.elements[0], false);
  assert.notEqual(valid.elements[0].groupIds, canonical.groupIds);
  assert.equal(scene(new Array(1)).code, 'INVALID_MESSAGE');
  const getter = [canonical];
  Object.defineProperty(getter, '0', { enumerable: true, get() { throw Error('unexpected'); } });
  assert.equal(scene(getter).code, 'INVALID_MESSAGE');
});
