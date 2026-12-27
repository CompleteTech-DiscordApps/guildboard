const test = (_name, run) => run();
const assert = { equal(actual, expected, message) { if (actual !== expected) throw new Error(message ?? `Expected ${actual} to equal ${expected}`); } };
import * as contracts from '@guildboard/contracts';
import * as modes from '@guildboard/contracts/modes';
import { validateModeStateV1, validateDrawRequestV1, validateGrantV1, validatePresentationStateV1, validateModeOperationV1, validateViewportUpdateV1, validateModeErrorV1 } from '@guildboard/contracts';

const id = '12345678-1234-1234-1234-123456789abc';
const scope = { guildId: '123', boardId: id, lineageId: id };
const mode = { ...scope, mode: 'moderated', modeEpoch: '0', policyGeneration: '1' };
const request = { ...scope, modeEpoch: '0', requestId: id, userId: '123' };
const grant = { ...scope, modeEpoch: '0', userId: '123', expiresAt: '2026-12-27T00:00:00.000Z' };
const off = { ...scope, presentationEpoch: '0', state: 'off', presenterUserId: null };
const connected = { ...scope, presentationEpoch: '1', state: 'presenting_connected', presenterUserId: '123' };
const viewport = { version: 1, type: 'viewport.update', boardId: id, lineageId: id, presentationEpoch: '1', sequence: 0, viewport: { x: 1, y: -1000000, zoom: 0.1 } };

test('closed scoped states and unsigned counter bounds', () => {
  for (const [validate, value] of [[validateModeStateV1, mode], [validateDrawRequestV1, request], [validateGrantV1, grant], [validatePresentationStateV1, off], [validatePresentationStateV1, connected]]) {
    assert.equal(validate(value), true);
    assert.equal(validate({ ...value, extra: true }), false);
    assert.equal(validate({ ...value, guildId: '0' }), false);
    assert.equal(validate({ ...value, lineageId: 'bad' }), false);
  }
  assert.equal(validateModeStateV1({ ...mode, mode: 'presentation' }), false);
  assert.equal(validateModeStateV1({ ...mode, modeEpoch: '18446744073709551616' }), false);
  assert.equal(validateGrantV1({ ...grant, expiresAt: 'invalid' }), false);
  assert.equal(validatePresentationStateV1({ ...off, presenterUserId: '123' }), false);
  assert.equal(validatePresentationStateV1({ ...connected, presenterUserId: null }), false);
  assert.equal(validatePresentationStateV1({ ...connected, state: 'presenting_disconnected_grace' }), true);
});

test('operation variants are closed and require current precondition fields', () => {
  const operations = [
    { kind: 'mode.set', mode: 'open', modeEpoch: '0' },
    { kind: 'request.submit', modeEpoch: '0' },
    { kind: 'request.withdraw', modeEpoch: '0', requestId: id },
    { kind: 'request.approve', modeEpoch: '0', requestId: id, targetUserId: '123' },
    { kind: 'request.deny', modeEpoch: '0', requestId: id, targetUserId: '123' },
    { kind: 'grant.revoke', modeEpoch: '0', targetUserId: '123' },
    { kind: 'grant.issue', modeEpoch: '0', targetUserId: '123' },
    { kind: 'presentation.set', presentationEpoch: '0', targetUserId: '123' },
    { kind: 'presentation.stop', presentationEpoch: '0' },
  ];
  for (const operation of operations) {
    assert.equal(validateModeOperationV1(operation), true, operation.kind);
    const before = JSON.stringify(operation);
    assert.equal(validateModeOperationV1({ ...operation, unexpected: true }), false);
    assert.equal(JSON.stringify(operation), before);
  }
  assert.equal(validateModeOperationV1({ kind: 'request.approve', modeEpoch: '0', targetUserId: '123' }), false);
  assert.equal(validateModeOperationV1({ kind: 'request.withdraw', modeEpoch: '00', requestId: id }), false);
  assert.equal(validateModeOperationV1({ kind: 'mode.set', mode: 'locked', modeEpoch: 0 }), false);
  assert.equal(validateModeOperationV1({ kind: 'unknown' }), false);
});

test('viewport validation rejects invalid ranges, sequence and forged fields without mutation', () => {
  assert.equal(validateViewportUpdateV1(viewport), true);
  const before = JSON.stringify(viewport);
  for (const invalid of [
    { ...viewport, sequence: -1 }, { ...viewport, sequence: Number.MAX_SAFE_INTEGER + 1 },
    { ...viewport, presentationEpoch: '-1' }, { ...viewport, userId: '123' },
    { ...viewport, viewport: { x: Infinity, y: 0, zoom: 1 } },
    { ...viewport, viewport: { x: 1000001, y: 0, zoom: 1 } },
    { ...viewport, viewport: { x: 0, y: 0, zoom: 10.01 } },
    { ...viewport, viewport: { x: 0, y: 0, zoom: 1, other: 1 } },
  ]) assert.equal(validateViewportUpdateV1(invalid), false);
  assert.equal(JSON.stringify(viewport), before);
});

test('modes module does not duplicate or shadow shared index exports', () => {
  assert.equal(Object.hasOwn(modes, 'validateViewportV1'), false);
  assert.equal(Object.hasOwn(modes, 'validateViewportUpdateV1'), false);
  assert.equal(Object.hasOwn(contracts, 'validateViewportV1'), false);
  const modeExports = Object.keys(modes);
  assert.equal(modeExports.length > 0, true);
  for (const key of modeExports) {
    assert.equal(contracts[key], modes[key], `index.js shadows modes.js export ${key}`);
  }
});

test('mode errors use the common protocol taxonomy', () => {
  for (const code of ['FORBIDDEN', 'NOT_FOUND', 'POLICY_STALE', 'CONFLICT', 'DEPENDENCY_UNAVAILABLE']) assert.equal(validateModeErrorV1(code), true);
  for (const code of ['BAD_MODE', '', null, '__proto__']) assert.equal(validateModeErrorV1(code), false);
});
