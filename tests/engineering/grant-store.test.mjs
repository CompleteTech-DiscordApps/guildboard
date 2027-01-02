import assert from "node:assert/strict";
import test from "node:test";
import { cleanup, transition } from "../../packages/auth/src/grants.ts";
import { createGrantStore } from "../support/grant-store.mjs";

const board = (guild = "guild-a", id = "shared-board") => ({
  guild,
  board: id,
  lineage: "lineage-1",
  epoch: 1n,
  mode: "moderated",
  lockdown: false,
  boardGeneration: 0n,
  requests: [],
  grants: [],
  usedRequestIds: [],
  lastRequests: {},
});

const context = (actor = "reader", overrides = {}) => ({
  actor,
  guild: "guild-a",
  board: "shared-board",
  lineage: "lineage-1",
  now: 1000,
  guildGeneration: 0n,
  memberGeneration: 0n,
  expectedGeneration: 0n,
  read: true,
  moderate: false,
  editRestricted: false,
  actionRestricted: false,
  target: { exists: true, member: true, moderate: false, read: true, editRestricted: false },
  auditAvailable: true,
  ...overrides,
});

const moderator = (overrides = {}) =>
  context("moderator", { moderate: true, target: context().target, ...overrides });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

async function stageApproval(store, finished) {
  return store.withFence("guild-a", "shared-board", async (tx) => {
    const current = await store.load(tx);
    const result = transition(current, moderator(), {
      kind: "approve",
      target: "reader",
      requestId: "request-1",
      grantId: "grant-1",
    });
    assert.equal(result.outcome, "ALLOW");
    await store.commit(tx, result.state);
    finished.resolve();
    await finished.promise;
  });
}

for (const outcome of ["commit", "rollback"]) {
  test(`approval and queued withdrawal serialize with ${outcome}`, async () => {
    const initial = transition(board(), context(), { kind: "submit", requestId: "request-1" });
    assert.equal(initial.outcome, "ALLOW");
    const store = createGrantStore([initial.state]);
    const staged = deferred();
    const release = deferred();
    const approval = stageApproval(store, { resolve: staged.resolve, promise: release.promise });
    await staged.promise;

    const visibleWhilePaused = store.inspect("guild-a", "shared-board");
    assert.deepEqual(visibleWhilePaused.requests, initial.state.requests);
    assert.deepEqual(visibleWhilePaused.grants, []);
    assert.equal(visibleWhilePaused.boardGeneration, 0n);

    const withdrawal = store.withFence("guild-a", "shared-board", async (tx) => {
      const current = await store.load(tx);
      const result = transition(current, context(), { kind: "withdraw", requestId: "request-1" });
      if (result.outcome === "ALLOW") await store.commit(tx, result.state);
      return result;
    });

    if (outcome === "commit") release.resolve();
    else release.reject(new Error("approval interrupted"));
    if (outcome === "commit") await approval;
    else await assert.rejects(approval, /approval interrupted/);

    const withdrawn = await withdrawal;
    const visible = store.inspect("guild-a", "shared-board");
    if (outcome === "commit") {
      assert.equal(withdrawn.outcome, "POLICY_STALE");
      assert.deepEqual(visible.requests, []);
      assert.deepEqual(visible.grants, [{
        id: "grant-1",
        user: "reader",
        issuer: "moderator",
        epoch: 1n,
        issuedAt: 1000,
        expiresAt: 601000,
        state: "active",
        generation: 1n,
      }]);
      assert.equal(visible.boardGeneration, 1n);
    } else {
      assert.equal(withdrawn.outcome, "ALLOW");
      assert.deepEqual(visible.requests, []);
      assert.deepEqual(visible.grants, []);
      assert.equal(visible.boardGeneration, 0n);
    }
  });
}

test("cleanup runs through the store and its authority owner advances generation", async () => {
  const pending = transition(board(), context(), { kind: "submit", requestId: "request-1" }).state;
  const granted = transition(pending, moderator(), {
    kind: "approve",
    target: "reader",
    requestId: "request-1",
    grantId: "grant-1",
  }).state;
  const store = createGrantStore([granted]);
  await store.withFence("guild-a", "shared-board", async (tx) => {
    const current = await store.load(tx);
    await store.commit(tx, {
      ...cleanup(current, { kind: "member", user: "reader" }, 1001),
      boardGeneration: current.boardGeneration + 1n,
    });
  });
  const visible = store.inspect("guild-a", "shared-board");
  assert.deepEqual(visible.requests, []);
  assert.deepEqual(visible.grants.map(({ state }) => state), ["revoked"]);
  assert.equal(visible.boardGeneration, 2n);
});

test("finished transactions reject load and commit", async () => {
  const store = createGrantStore([board()]);
  let finished;
  await store.withFence("guild-a", "shared-board", async (tx) => {
    finished = tx;
    await store.load(tx);
  });
  await assert.rejects(store.load(finished), /Finished grant-store transaction/);
  await assert.rejects(store.commit(finished, board()), /Finished grant-store transaction/);
});

test("colliding board ids in separate guilds do not share fences or state", async () => {
  const subject = board("guild-a", "shared-board");
  const foreign = { ...board("guild-b", "shared-board"), lineage: "foreign-lineage" };
  const store = createGrantStore([subject, foreign]);
  const paused = deferred();
  const release = deferred();
  const blocked = store.withFence("guild-a", "shared-board", async (tx) => {
    const current = await store.load(tx);
    await store.commit(tx, { ...current, boardGeneration: 1n });
    paused.resolve();
    await release.promise;
  });
  await paused.promise;

  let unrelatedFinished = false;
  await store.withFence("guild-b", "shared-board", async (tx) => {
    const current = await store.load(tx);
    assert.equal(current.lineage, "foreign-lineage");
    await store.commit(tx, { ...current, boardGeneration: 7n });
    unrelatedFinished = true;
  });
  assert.equal(unrelatedFinished, true);
  assert.equal(store.inspect("guild-a", "shared-board").boardGeneration, 0n);
  assert.equal(store.inspect("guild-b", "shared-board").boardGeneration, 7n);

  release.resolve();
  await blocked;
  assert.equal(store.inspect("guild-a", "shared-board").boardGeneration, 1n);
  assert.equal(store.inspect("guild-b", "shared-board").boardGeneration, 7n);
});
