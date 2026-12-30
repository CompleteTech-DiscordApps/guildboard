import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const sourceRoot = pathToFileURL(`${resolve('packages/contracts/src')}/`).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(sourceRoot) &&
      specifier.startsWith('./') &&
      specifier.endsWith('.js')
    ) {
      return nextResolve(specifier.slice(0, -3) + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

try {
  const {
    validateModeOperationV1,
    validatePresentationStateV1,
  } = await import('../../packages/contracts/src/modes.ts');

  const scope = {
    guildId: '123456789012345678',
    boardId: '12345678-1234-1234-1234-123456789abc',
    lineageId: 'abcdefab-cdef-abcd-efab-cdefabcdefab',
  };
  const maxEpoch = '18446744073709551615';
  const nearLimitEpoch = '18446744073709551614';
  const records = [
    { kind: 'presentation.set', presentationEpoch: nearLimitEpoch, targetUserId: '234567890123456789' },
    { kind: 'presentation.stop', presentationEpoch: maxEpoch },
    { kind: 'mode.set', mode: 'locked', modeEpoch: nearLimitEpoch },
  ];
  const states = [
    { ...scope, presentationEpoch: '0', state: 'off', presenterUserId: null },
    { ...scope, presentationEpoch: nearLimitEpoch, state: 'presenting_connected', presenterUserId: '234567890123456789' },
    { ...scope, presentationEpoch: maxEpoch, state: 'presenting_disconnected_grace', presenterUserId: '345678901234567890' },
  ];
  const assertValidation = (validate, input, expected) => {
    const before = structuredClone(input);
    const actual = validate(input);
    assert.deepStrictEqual(input, before, 'validator must not mutate its input');
    assert.equal(actual, expected);
  };

  test('detects input mutations on accepted and rejected records', () => {
    for (const expected of [true, false]) {
      assert.throws(() => assertValidation((input) => {
        delete input.optional;
        return expected;
      }, { optional: undefined }, expected), assert.AssertionError);
      assert.throws(() => assertValidation((input) => {
        input.added = true;
        return expected;
      }, {}, expected), assert.AssertionError);
    }
  });

  test('accepts independently valid presentation and mode operation variants', () => {
    for (const operation of records) assertValidation(validateModeOperationV1, operation, true);
    for (const state of states) assertValidation(validatePresentationStateV1, state, true);
  });

  test('rejects cross-variant substitutions and missing set targets without mutation', () => {
    const validSet = records[0];
    const validStop = records[1];
    const validModeSet = records[2];
    const invalid = [
      { ...validSet, kind: 'presentation.stop' },
      { ...validSet, kind: 'mode.set' },
      { kind: 'presentation.set', presentationEpoch: validSet.presentationEpoch },
      { kind: 'presentation.set', presentationEpoch: validSet.presentationEpoch, targetUserId: null },
      { ...validStop, kind: 'presentation.set' },
      { ...validModeSet, kind: 'presentation.set', targetUserId: validSet.targetUserId },
    ];

    for (const operation of invalid) assertValidation(validateModeOperationV1, operation, false);
    assertValidation(validateModeOperationV1, validSet, true);
    assertValidation(validateModeOperationV1, validStop, true);
    assertValidation(validateModeOperationV1, validModeSet, true);
  });

  test('keeps modeEpoch and presentationEpoch distinct and enforces canonical uint64 strings', () => {
    const validSet = records[0];
    const invalid = [
      { kind: 'presentation.set', modeEpoch: validSet.presentationEpoch, targetUserId: validSet.targetUserId },
      { kind: 'presentation.set', presentationEpoch: validSet.presentationEpoch, modeEpoch: '0', targetUserId: validSet.targetUserId },
      { kind: 'presentation.stop', modeEpoch: maxEpoch },
      { ...validSet, presentationEpoch: '00' },
      { ...validSet, presentationEpoch: '018446744073709551614' },
      { ...validSet, presentationEpoch: '18446744073709551616' },
      { ...records[2], modeEpoch: '18446744073709551616' },
    ];
    for (const operation of invalid) assertValidation(validateModeOperationV1, operation, false);
    assertValidation(validateModeOperationV1, { ...validSet, presentationEpoch: nearLimitEpoch }, true);
    assertValidation(validateModeOperationV1, { ...validSet, presentationEpoch: maxEpoch }, true);
    assertValidation(validateModeOperationV1, { ...records[2], modeEpoch: maxEpoch }, true);
  });

  test('validates off, connected and grace state shapes independently', () => {
    const [off, connected, grace] = states;
    const invalid = [
      { ...off, presenterUserId: '234567890123456789' },
      { ...off, presenterUserId: undefined },
      { ...connected, presenterUserId: null },
      { ...connected, presenterUserId: undefined },
      { ...grace, presenterUserId: null },
      { ...grace, command: 'presentation.stop' },
      { ...off, targetUserId: '234567890123456789' },
      { ...off, modeEpoch: '0' },
      { ...connected, presentationEpoch: '00' },
      { ...grace, presentationEpoch: '18446744073709551616' },
    ];

    for (const state of invalid) assertValidation(validatePresentationStateV1, state, false);
    for (const state of states) assertValidation(validatePresentationStateV1, state, true);
  });
} finally {
  hooks.deregister();
}
