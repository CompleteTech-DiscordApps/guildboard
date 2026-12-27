const assert = { equal(actual, expected) { if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`); } };
const test = (_name, fn) => fn();
import { validatePresenceBroadcastV1, validatePresenceExpiredV1, validateViewportUpdateV1, validateViewportBroadcastV1, parseViewportUpdateV1 } from '../dist/index.js';

const id = '00000000-0000-0000-0000-000000000001';
const viewport = { version: 1, type: 'viewport.update', boardId: id, lineageId: id, presentationEpoch: '0', sequence: 0, viewport: { x: 0, y: 0, zoom: 1 } };
test('viewport validates closed bounded stream samples', () => {
  assert.equal(validateViewportUpdateV1(viewport), true);
  for (const value of [ { ...viewport, sequence: -1 }, { ...viewport, sequence: Number.MAX_SAFE_INTEGER + 1 }, { ...viewport, viewport: { x: 0, y: 0, zoom: 0 } }, { ...viewport, viewport: { x: Infinity, y: 0, zoom: 1 } }, { ...viewport, actorUserId: '1' } ]) assert.equal(validateViewportUpdateV1(value), false);
  const state = { ...viewport, type: 'viewport.state' };
  assert.equal(validateViewportBroadcastV1(state), true);
  assert.equal(validateViewportBroadcastV1(viewport), false);
});
test('presence server frames require scoped identity and closed fields', () => {
  const state = { version: 1, type: 'presence.state', boardId: id, actorUserId: '123', cursor: null, selectedElementIds: [id] };
  assert.equal(validatePresenceBroadcastV1(state), true);
  assert.equal(validatePresenceBroadcastV1({ ...state, selectedElementIds: [id, id] }), false);
  assert.equal(validatePresenceBroadcastV1({ ...state, actorUserId: '0' }), false);
  assert.equal(validatePresenceBroadcastV1({ ...state, userId: '123' }), false);
  const leave = { version: 1, type: 'presence.leave', boardId: id, actorUserId: '123' };
  assert.equal(validatePresenceExpiredV1(leave), true);
  assert.equal(validatePresenceExpiredV1({ ...leave, cursor: null }), false);
});

test('viewport parser checks the exact top-level sequence number', () => {
  const raw = (token) => JSON.stringify(viewport).replace('"sequence":0', '"sequence":' + token);
  for (const token of ['9007199254740990.9', '1.0000000000000001', '-1e-400', '9007199254740992', '1e400']) {
    assert.equal(parseViewportUpdateV1(raw(token)).code, 'INVALID_MESSAGE');
  }
  for (const token of ['10e-1', '9007199254740991', '0e-400', '-0', '100.00e-2']) {
    assert.equal(parseViewportUpdateV1(raw(token)).ok, true);
  }
  assert.equal(parseViewportUpdateV1(raw('1.0000000000000001').replace('"sequence"', '"\\u0073equence"')).code, 'INVALID_MESSAGE');
  assert.equal(parseViewportUpdateV1(raw('1').replace('"sequence":1', '"sequence":1,"\\u0073equence":2')).code, 'INVALID_MESSAGE');
});
