const test = (_name, fn) => fn();
const assert = {
  equal(actual, expected, message) { if (!Object.is(actual, expected)) throw new Error(message || `Expected ${expected}, got ${actual}`); },
  deepEqual(actual, expected) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Values differ'); },
};
import { validateElementV1, validateElementSceneV1, parseElementV1 } from '../dist/element.js';

const id = '12345678-1234-1234-1234-123456789abc';
const other = '12345678-1234-1234-1234-123456789abd';
const base = { schemaVersion: 1, id, elementRevision: '1', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, angle: 0, strokeColor: '#000000', backgroundColor: 'transparent', strokeWidth: 1, opacity: 100, index: 'a0', groupIds: [], isDeleted: false, link: null, locked: false, boundTextId: null };
const element = (type) => ({...base, type, ...(type === 'text' ? {text: 'hello', containerId: null} : {}), ...(['line','arrow','freedraw'].includes(type) ? {points: [[0,0],[1,1]]} : {}), ...(type === 'arrow' ? {startBinding: null, endBinding: null, elbowed: false} : {})});

test('all supported elements and a reciprocal sticky note', () => {
 for (const type of ['rectangle','ellipse','diamond','line','arrow','freedraw','text']) assert.equal(validateElementV1(element(type)), true, type);
 const rect = {...element('rectangle'), boundTextId: other};
 const text = {...element('text'), id: other, containerId: id};
 assert.equal(validateElementSceneV1([rect,text]), true);
});
test('closed schema, excluded features, limits and malformed values', () => {
 for (const change of [{extra: 1},{link: 'https://example.com'}, {locked: true}, {x: Infinity}, {x: 1000001}, {width: -1}, {strokeWidth: 0}, {opacity: 101}, {index: ''}, {elementRevision: '01'}, {groupIds: [id,id]}, {backgroundColor: 'red'}, {type: 'image'}, {boundTextId: other}]) {
  const candidate = {...element('ellipse'), ...change};
  const before = structuredClone(candidate);
  assert.equal(validateElementV1(candidate), false, JSON.stringify(change));
  assert.deepEqual(candidate, before);
 }
 assert.equal(validateElementV1({...element('arrow'), startBinding: {elementId: id}}), false);
 assert.equal(validateElementV1({...element('arrow'), elbowed: true}), false);
 assert.equal(validateElementV1({...element('text'), text: '\ud800'}), false);
 assert.equal(validateElementV1({...element('line'), points: [[0,0]]}), false);
 assert.equal(validateElementV1({...element('line'), points: Array(1025).fill([0,0])}), false);
});
test('graph rejects dangling, duplicate, deleted and nonreciprocal bindings', () => {
 const rect = {...element('rectangle'), boundTextId: other};
 const text = {...element('text'), id: other, containerId: id};
 for (const scene of [[rect], [text], [rect, {...text, isDeleted: true}], [rect, {...text, containerId: null}], [rect, text, text], [rect, {...text, id}], [{...rect, isDeleted: true}, text]]) {
  const before = structuredClone(scene);
  assert.equal(validateElementSceneV1(scene), false);
  assert.deepEqual(scene, before);
 }
});
test('parse rejects duplicate decoded keys and oversized or malformed input', () => {
 const raw = JSON.stringify(element('rectangle'));
 assert.equal(parseElementV1(raw).ok, true);
 assert.equal(parseElementV1(raw.replace('"x":0', '"x":0,"\\u0078":1')).ok, false);
 assert.equal(parseElementV1('{').ok, false);
 assert.equal(parseElementV1(' '.repeat(65537)).ok, false);
});
test('boundary values and sparse arrays', () => {
 assert.equal(validateElementV1({...element('text'), text: 'x'.repeat(4096), x: -1000000, width: 1000000, strokeWidth: 100, opacity: 0, index: 'a'.repeat(64)}), true);
 assert.equal(validateElementV1({...element('text'), text: 'x'.repeat(4097)}), false);
 assert.equal(validateElementV1({...element('line'), points: Array.from({length:1024}, () => [1000000,-1000000])}), true);
 assert.equal(validateElementV1({...element('line'), points: new Array(2)}), false);
 assert.equal(validateElementSceneV1(new Array(1)), false);
 assert.equal(validateElementV1({...element('rectangle'), groupIds: new Array(1)}), false);
 assert.equal(parseElementV1(JSON.stringify(element('rectangle')).replace('"schemaVersion":1', '"schemaVersion":2')).ok, false);
});

test('schema version is compared exactly before JSON number rounding', () => {
 const raw = JSON.stringify(element('rectangle'));
 for (const token of ['1', '1.0', '10e-1', '0.100e1', '1000e-3']) {
  assert.equal(parseElementV1(raw.replace('"schemaVersion":1', `"schemaVersion":${token}`)).ok, true, token);
 }
 for (const token of ['1.0000000000000001', '0.99999999999999999', '1.5', '1e9999', 'true', '"1"']) {
  assert.equal(parseElementV1(raw.replace('"schemaVersion":1', `"schemaVersion":${token}`)).ok, false, token);
 }
 assert.equal(parseElementV1(raw.replace('"schemaVersion":1', '"schema\\u0056ersion":1.0000000000000001')).ok, false);
});
test('assigned element revisions are positive counters', () => {
 for (const isDeleted of [false, true]) {
  for (const [revision, valid] of [['0', false], ['1', true], ['18446744073709551615', true], ['18446744073709551616', false]]) {
   assert.equal(validateElementSceneV1([{...base, isDeleted, elementRevision: revision}]), valid, revision);
  }
 }
});
test('fractional index integer prefix and fractional suffix are valid', () => {
 for (const index of ['a0', 'a00V', 'a1', 'Z0', 'Y00', 'b00', 'z' + '0'.repeat(26), 'A' + '0'.repeat(26) + 'V', 'a0' + 'V'.repeat(62)]) {
  assert.equal(validateElementSceneV1([{...base, index}]), true, index);
 }
 for (const index of ['', '0', 'a', 'b0', 'Y0', 'a00', 'a010', 'a-', 'a0' + 'V'.repeat(63), 'A' + '0'.repeat(26)]) {
  assert.equal(validateElementSceneV1([{...base, index}]), false, index);
 }
});

test('arrays reject holes even when named properties restore the key count', () => {
 for (const type of ['line', 'arrow', 'freedraw']) {
  const candidate = element(type);
  delete candidate.points[1][1];
  candidate.points[1].label = 'y';
  assert.equal(validateElementV1(candidate), false, type);
  assert.equal(validateElementSceneV1([candidate]), false, type);
  assert.equal(parseElementV1(JSON.stringify(candidate)).ok, false, type);
 }
 const points = [[0, 0], [1, 1]];
 delete points[1];
 points.label = 'point';
 assert.equal(validateElementV1({...element('line'), points}), false);
 const groupIds = [id];
 delete groupIds[0];
 groupIds.label = 'group';
 assert.equal(validateElementV1({...element('rectangle'), groupIds}), false);
 const scene = [element('rectangle')];
 delete scene[0];
 scene.label = 'element';
 assert.equal(validateElementSceneV1(scene), false);
});
