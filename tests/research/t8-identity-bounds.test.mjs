import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURE, keys, payload, envelope, dispatch, state }
  from '../../scripts/research/t8-interaction-experiment.mjs';

const pair = keys();
const signed = value => envelope(pair.privateKey, value);
const run = (request, authority) => dispatch(request, pair.publicKey, authority);
const snapshot = authority => structuredClone({ effects: authority.effects, audit: authority.audit,
  receipts: [...authority.receipts], bindings: [...authority.invocationBindings] });

function withId(field, value) {
  if (field === 'interaction') return payload({ id: value });
  if (field === 'guild') return payload({ guild_id: value,
    authorizing_integration_owners: { '0': value } });
  if (field === 'channel') return payload({ channel_id: value });
  return payload({ member: { user: { id: value }, roles: [], permissions: '32' } });
}

function assertDeniedWithoutAdmission(value, reason) {
  for (const populated of [false, true]) {
    const authority = state();
    if (populated) assert.equal(run(signed(payload()), authority).result, 'new_receipt');
    const before = snapshot(authority);
    assert.deepEqual(run(signed(value), authority), { ok: false, reason });
    assert.deepEqual(snapshot(authority), before);
  }
}

test('adjacent unsafe-integer IDs and uint64 maximum have independent receipts', () => {
  const ids = ['9007199254740992', '9007199254740993', '18446744073709551615'];
  const authority = state();
  const requests = ids.map(id => signed(withId('interaction', id)));
  const receipts = requests.map((request, index) => {
    const result = run(request, authority);
    assert.equal(result.result, 'new_receipt');
    assert.deepEqual(result.receipt, { revision: index + 1, lineage: 'current' });
    assert.equal(authority.effects, index + 1);
    assert.equal(authority.audit, index + 1);
    return result.receipt;
  });
  assert.equal(authority.receipts.size, ids.length);
  assert.equal(authority.invocationBindings.size, ids.length);
  const before = snapshot(authority);
  for (const [index, request] of requests.entries()) {
    const result = run(request, authority);
    assert.equal(result.result, 'existing_receipt');
    assert.strictEqual(result.receipt, receipts[index]);
    assert.deepEqual(result.receipt, { revision: index + 1, lineage: 'current' });
    assert.deepEqual(snapshot(authority), before);
  }
});

test('malformed decimal identities deny before admission even in populated state', () => {
  const malformed = ['0', '00', '01', '+1', '-1', ' 1', '1 ', '\t1', '١', '１',
    1, 0, 9007199254740992, '18446744073709551616', '999999999999999999999'];
  for (const field of ['interaction', 'guild', 'channel', 'member']) {
    for (const value of malformed) {
      const reason = field === 'interaction' ? 'wrong_application_or_envelope' : 'unsupported_context';
      assertDeniedWithoutAdmission(withId(field, value), reason);
    }
  }
});

test('valid decimal scope IDs outside the fixture are foreign, not malformed', () => {
  for (const field of ['guild', 'channel', 'member']) {
    for (const value of ['1', '9007199254740992', '9007199254740993', '18446744073709551615']) {
      assertDeniedWithoutAdmission(withId(field, value), 'foreign_scope');
    }
  }
});

test('guild owner mismatch is unsupported context even with a valid guild ID', () => {
  assertDeniedWithoutAdmission(payload({ guild_id: '18446744073709551615',
    authorizing_integration_owners: { '0': FIXTURE.guild } }), 'unsupported_context');
});
