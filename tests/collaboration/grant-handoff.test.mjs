import assert from "node:assert/strict";
import test from "node:test";
import {
  activeGrant,
  generation,
  transition,
} from "../../packages/auth/dist/src/grants.js";
import {
  validateDrawRequestV1,
  validateGrantV1,
  validateModeStateV1,
} from "../../packages/contracts/dist/index.js";

const guildId = "123456789";
const boardId = "12345678-1234-1234-1234-123456789abc";
const lineageId = "abcdefab-cdef-abcd-efab-cdefabcdefab";
const requestId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const grantId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const readerId = "234567890";
const moderatorId = "345678901";
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function board(epoch = 1n) {
  return {
    guild: guildId,
    board: boardId,
    lineage: lineageId,
    epoch,
    mode: "moderated",
    lockdown: false,
    boardGeneration: 4n,
    requests: [],
    grants: [],
    usedRequestIds: [],
    lastRequests: {},
  };
}

function context(actor = readerId, overrides = {}) {
  return {
    actor,
    guild: guildId,
    board: boardId,
    lineage: lineageId,
    now: 1_000,
    guildGeneration: 3n,
    memberGeneration: 5n,
    expectedGeneration: 12n,
    read: true,
    moderate: false,
    editRestricted: false,
    actionRestricted: false,
    target: {
      exists: true,
      member: true,
      moderate: false,
      read: true,
      editRestricted: false,
    },
    auditAvailable: true,
    ...overrides,
  };
}

function moderatorContext(state, overrides = {}) {
  return context(moderatorId, {
    moderate: true,
    expectedGeneration: generation(3n, state.boardGeneration, 5n),
    ...overrides,
  });
}

// Test-only projection of the policy model and trusted fixtures into the
// structural contracts. This is deliberately not an application adapter.
function projectModeState(state, trusted) {
  return {
    guildId: state.guild,
    boardId: state.board,
    lineageId: state.lineage,
    mode: state.mode,
    modeEpoch: state.epoch.toString(),
    policyGeneration: generation(
      trusted.guildGeneration,
      state.boardGeneration,
      trusted.memberGeneration,
    ).toString(),
  };
}

function projectRequest(state, request) {
  return {
    guildId: state.guild,
    boardId: state.board,
    lineageId: state.lineage,
    modeEpoch: request.epoch.toString(),
    requestId: request.id,
    userId: request.user,
  };
}

function projectGrant(state, grant) {
  return {
    guildId: state.guild,
    boardId: state.board,
    lineageId: state.lineage,
    modeEpoch: grant.epoch.toString(),
    userId: grant.user,
    expiresAt: new Date(grant.expiresAt).toISOString(),
  };
}

test("submission projects scoped request and mode counters without numeric loss", () => {
  const epoch = MAX_SAFE_BIGINT + 2n;
  const initial = board(epoch);
  const submitter = context();
  const result = transition(initial, submitter, { kind: "submit", requestId });

  assert.equal(result.outcome, "ALLOW");
  assert.equal(validateModeStateV1(projectModeState(result.state, submitter)), true);
  assert.equal(result.state.requests.length, 1);
  const projected = projectRequest(result.state, result.state.requests[0]);
  assert.deepEqual(projected, {
    guildId,
    boardId,
    lineageId,
    modeEpoch: "9007199254740993",
    requestId,
    userId: readerId,
  });
  assert.equal(validateDrawRequestV1(projected), true);
  assert.equal(Number(projected.modeEpoch), Number(epoch));
  assert.notEqual(BigInt(projected.modeEpoch), BigInt(Number(projected.modeEpoch)));
});

test("approval projects the resulting grant at the adjacent large mode epoch", () => {
  const epoch = MAX_SAFE_BIGINT + 2n;
  const initial = board(epoch);
  const submitted = transition(initial, context(), { kind: "submit", requestId });
  assert.equal(submitted.outcome, "ALLOW");

  const approval = transition(submitted.state, moderatorContext(submitted.state, {
    now: 2_000,
    target: {
      exists: true,
      member: true,
      moderate: false,
      read: true,
      editRestricted: false,
    },
  }), {
    kind: "approve",
    target: readerId,
    requestId,
    grantId,
  });

  assert.equal(approval.outcome, "ALLOW");
  const grant = projectGrant(approval.state, approval.state.grants[0]);
  assert.equal(grant.modeEpoch, "9007199254740993");
  assert.equal(validateGrantV1(grant), true);
  assert.equal(
    projectModeState(approval.state, context(readerId)).policyGeneration,
    "13",
  );
});

test("direct issue maps identity, scope, epoch and expiry independently of policy", () => {
  const initial = board(MAX_SAFE_BIGINT + 1n);
  const issuer = moderatorContext(initial, {
    now: 10_000,
    target: {
      exists: true,
      member: true,
      moderate: false,
      read: true,
      editRestricted: false,
    },
  });
  const issued = transition(initial, issuer, {
    kind: "issue",
    target: readerId,
    grantId,
    minutes: 1,
  });

  assert.equal(issued.outcome, "ALLOW");
  const projected = projectGrant(issued.state, issued.state.grants[0]);
  assert.deepEqual(projected, {
    guildId,
    boardId,
    lineageId,
    modeEpoch: "9007199254740992",
    userId: readerId,
    expiresAt: "1970-01-01T00:01:10.000Z",
  });
  assert.equal(validateGrantV1(projected), true);
  assert.equal(activeGrant(issued.state, readerId, 69_999), true);
  assert.equal(activeGrant(issued.state, readerId, 70_000), false);
  assert.equal(validateGrantV1(projected), true);
});

test("structural validity does not authorize a denied request or expired grant", () => {
  const epoch = MAX_SAFE_BIGINT + 1n;
  const state = {
    ...board(epoch),
    grants: [{
      id: grantId,
      user: readerId,
      issuer: moderatorId,
      epoch,
      issuedAt: 1_000,
      expiresAt: 2_000,
      state: "active",
      generation: 5n,
    }],
  };
  const deniedRequest = transition(state, context(readerId, { now: 1_500 }), {
    kind: "submit",
    requestId,
  });

  assert.equal(deniedRequest.outcome, "FORBIDDEN");
  const structurallyValidRequest = {
    guildId,
    boardId,
    lineageId,
    modeEpoch: epoch.toString(),
    requestId,
    userId: readerId,
  };
  assert.equal(validateDrawRequestV1(structurallyValidRequest), true);
  assert.equal(activeGrant(state, readerId, 2_000), false);
  assert.equal(validateGrantV1(projectGrant(state, state.grants[0])), true);
  assert.equal(state.requests.length, 0);
  assert.equal(state.boardGeneration, 4n);
});
