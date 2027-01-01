import assert from "node:assert/strict";
import { test } from "node:test";
// Load just the decision module under Node 24, before any application build.
import {
  decideDeletionJobStart,
  decideDeletionJobTransition,
} from "../../apps/api/src/deletion-job.ts";
import { commitBarrier, createDeletionWorkerStore } from "../support/deletion-worker-store.mjs";

const ref = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const board = { kind: "board", target: { guildRef: ref(1), boardRef: ref(2) } };
const foreign = { ...board, target: { ...board.target, guildRef: ref(3) } };
const job = { version: 1, jobId: ref(4), ...board, phase: "fenced" };
const sibling = { ...job, jobId: ref(5) };
const control = { ...job, ...foreign };
const neighbor = { ...job, target: { ...board.target, boardRef: ref(6) } };
const running = { ...job, phase: "propagating" };
const interrupted = { ...running, failure: "propagation-interrupted" };
const liveComplete = { ...job, phase: "live_complete" };
const complete = { ...job, phase: "complete" };

const authority = (action, scope = board) => ({ current: true, action, scope });
const advance = authority("advance");
const propagate = { action: "propagate" };
const interrupt = { action: "interrupt" };
const retry = { action: "retry" };
const live = {
  action: "finish-live",
  jobId: job.jobId,
  scope: board,
  liveReferencesReconciled: true,
  liveCopiesRemovedOrUnderApprovedIsolation: true,
};
const finish = {
  action: "finish",
  jobId: job.jobId,
  scope: board,
  requiredCopiesReconciled: true,
  remainingExceptionsExpiredOrHaveApprovedDisposition: true,
};
const published = (revision) => ({ ok: true, published: true, revision });
const stale = { ok: false, code: "STALE_REVISION" };
const denied = { ok: false, code: "FORBIDDEN" };
const precondition = { ok: false, code: "PRECONDITION_FAILED" };

function expectRow(store, revision, expectedJob, evidence = []) {
  assert.deepEqual(store.read(expectedJob), { revision, job: expectedJob, hidden: true, evidence });
  assert.equal(store.isVisible(expectedJob), false);
}

async function setup(t) {
  const store = createDeletionWorkerStore({ decideDeletionJobStart, decideDeletionJobTransition });
  assert.equal(store.isVisible(board), true);
  assert.deepEqual(store.start(job, authority("start", foreign)), denied);
  assert.equal(store.read(job), undefined);
  assert.equal(store.isVisible(board), true);

  assert.deepEqual(store.start(job, authority("start")), published(1));
  expectRow(store, 1, job);
  assert.equal(store.isVisible(foreign), true);
  assert.deepEqual(store.start(sibling, authority("start")), published(1));
  assert.deepEqual(store.start(control, authority("start", foreign)), published(1));
  t.after(() => {
    expectRow(store, 1, sibling);
    expectRow(store, 1, control);
    assert.equal(store.read(neighbor), undefined);
    assert.equal(store.isVisible(neighbor), true);
  });

  assert.deepEqual(await store.advance(store.read(job), advance, propagate), published(2));
  expectRow(store, 2, running);
  return store;
}

// Both decisions must succeed on independent reads before either worker can publish.
async function pauseWorkers(store, first, second) {
  const snapshot = store.read(job);
  async function pause(step) {
    const barrier = commitBarrier();
    const base = store.read(job);
    assert.notEqual(base, snapshot);
    assert.deepEqual(base, snapshot);
    const reply = store.advance(base, advance, step, { beforeCommit: barrier.wait });
    await barrier.entered;
    return () => {
      barrier.release();
      return reply;
    };
  }
  const resumes = await Promise.all([pause(first), pause(second)]);
  assert.deepEqual(store.read(job), snapshot);
  return resumes;
}

async function rejectStale(store, resume) {
  const winner = store.read(job);
  assert.deepEqual(await resume(), stale);
  assert.deepEqual(store.read(job), winner);
  assert.equal(store.isVisible(board), false);
}

test("an interrupt preserves the failure until a fresh retry", async (t) => {
  const store = await setup(t);
  const [stop, finishLive] = await pauseWorkers(store, interrupt, live);
  assert.deepEqual(await stop(), published(3));
  expectRow(store, 3, interrupted);
  await rejectStale(store, finishLive);
  assert.deepEqual(await store.advance(store.read(job), advance, live), precondition);
  expectRow(store, 3, interrupted);
  assert.deepEqual(await store.advance(store.read(job), advance, retry), published(4));
  expectRow(store, 4, running);
});

test("live completion keeps its evidence when the interrupt arrives late", async (t) => {
  const store = await setup(t);
  const [stop, finishLive] = await pauseWorkers(store, interrupt, live);
  assert.deepEqual(await finishLive(), published(3));
  expectRow(store, 3, liveComplete, [live]);
  await rejectStale(store, stop);
});

test("a delayed retry cannot undo newer live and final reconciliation", async (t) => {
  const store = await setup(t);
  assert.deepEqual(await store.advance(store.read(job), advance, interrupt), published(3));
  expectRow(store, 3, interrupted);
  const [retryNow, retryLater] = await pauseWorkers(store, retry, retry);
  assert.deepEqual(await retryNow(), published(4));
  expectRow(store, 4, running);
  assert.deepEqual(await store.advance(store.read(job), advance, live), published(5));
  expectRow(store, 5, liveComplete, [live]);
  assert.deepEqual(await store.advance(store.read(job), advance, finish), published(6));
  expectRow(store, 6, complete, [live, finish]);
  await rejectStale(store, retryLater);
});

test("returning to identical job fields does not revive an old revision", async (t) => {
  const store = await setup(t);
  const [stop, finishLive] = await pauseWorkers(store, interrupt, live);
  assert.deepEqual(await stop(), published(3));
  assert.deepEqual(await store.advance(store.read(job), advance, retry), published(4));
  expectRow(store, 4, running);
  await rejectStale(store, finishLive);
});

test("two completion workers publish once and a fresh duplicate is a no-op", async (t) => {
  const store = await setup(t);
  assert.deepEqual(await store.advance(store.read(job), advance, live), published(3));
  const [one, two] = await pauseWorkers(store, finish, finish);
  assert.deepEqual(await one(), published(4));
  expectRow(store, 4, complete, [live, finish]);
  await rejectStale(store, two);
  assert.deepEqual(await store.advance(store.read(job), advance, finish), {
    ok: true,
    published: false,
    revision: 4,
  });
  assert.deepEqual(store.start(job, authority("start")), { ok: false, code: "ALREADY_STARTED" });
  expectRow(store, 4, complete, [live, finish]);
});

test("a lost reply leaves the published proof available on reload", async (t) => {
  const store = await setup(t);
  const base = store.read(job);
  const gate = commitBarrier();
  const reply = store.advance(base, advance, live, { beforeReply: gate.wait });
  await gate.entered;
  expectRow(store, 3, liveComplete, [live]);
  gate.fail(new Error("reply lost"));
  await assert.rejects(reply, /reply lost/u);

  assert.deepEqual(await store.advance(base, advance, live), stale);
  const reloaded = store.read(job);
  assert.deepEqual(await store.advance(reloaded, advance, live), {
    ok: true,
    published: false,
    revision: 3,
  });
  expectRow(store, 3, liveComplete, [live]);
  assert.deepEqual(await store.advance(reloaded, advance, finish), published(4));
  expectRow(store, 4, complete, [live, finish]);
});

test("denied authority, mismatched evidence and an aborted commit leave no changes", async (t) => {
  const store = await setup(t);
  const base = store.read(job);
  assert.deepEqual(await store.advance(base, authority("advance", foreign), live), denied);
  expectRow(store, 2, running);
  for (const proof of [
    { ...live, jobId: sibling.jobId },
    { ...live, scope: foreign },
    { ...live, liveReferencesReconciled: false },
  ]) {
    assert.deepEqual(await store.advance(base, advance, proof), precondition);
    expectRow(store, 2, running);
  }
  const gate = commitBarrier();
  const reply = store.advance(base, advance, live, { beforeCommit: gate.wait });
  await gate.entered;
  gate.fail(new Error("commit aborted"));
  await assert.rejects(reply, /commit aborted/u);
  expectRow(store, 2, running);
});

test("reads and staged proofs cannot be mutated through caller references", async (t) => {
  const store = await setup(t);
  const base = store.read(job);
  const proof = structuredClone(live);
  const gate = commitBarrier();
  const reply = store.advance(base, advance, proof, { beforeCommit: gate.wait });
  await gate.entered;
  proof.scope.target.guildRef = foreign.target.guildRef;
  gate.release();
  assert.deepEqual(await reply, published(3));
  const row = store.read(job);
  assert.throws(() => {
    row.revision++;
  }, TypeError);
  assert.throws(() => {
    row.job.phase = "fenced";
  }, TypeError);
  assert.throws(() => {
    row.job.target.boardRef = ref(7);
  }, TypeError);
  assert.throws(() => row.evidence.pop(), TypeError);
  assert.throws(() => {
    row.evidence[0].scope.target.guildRef = ref(8);
  }, TypeError);
  assert.deepEqual(base.job, running);
  assert.deepEqual(base.evidence, []);
  expectRow(store, 3, liveComplete, [live]);
});
