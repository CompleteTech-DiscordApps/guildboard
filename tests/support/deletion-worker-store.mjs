import { isDeepStrictEqual } from "node:util";

export function commitBarrier() {
  const entered = Promise.withResolvers();
  const gate = Promise.withResolvers();
  return {
    entered: entered.promise,
    wait() {
      entered.resolve();
      return gate.promise;
    },
    release: gate.resolve,
    fail: gate.reject,
  };
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

const jobKey = ({ kind, target, jobId }) =>
  JSON.stringify([target.guildRef, kind, target.boardRef, target.subjectRef, jobId]);

// In-memory caller of the API decisions. Revision, fence and proofs live outside
// the closed job record. This models publication order, not database durability.
export function createDeletionWorkerStore({ decideDeletionJobStart, decideDeletionJobTransition }) {
  const rows = new Map();

  function start(candidate, authority) {
    const decision = decideDeletionJobStart(candidate, authority);
    if (!decision.ok) return decision;
    const key = jobKey(decision.job);
    if (rows.has(key)) return { ok: false, code: "ALREADY_STARTED" };
    rows.set(key, { revision: 1, job: decision.job, hidden: true, evidence: [] });
    return { ok: true, published: true, revision: 1 };
  }

  function read(job) {
    return freeze(structuredClone(rows.get(jobKey(job))));
  }

  function isVisible({ kind, target }) {
    return !rows
      .values()
      .some(
        ({ hidden, job }) => hidden && job.kind === kind && isDeepStrictEqual(job.target, target),
      );
  }

  async function advance(snapshot, authority, transition, { beforeCommit, beforeReply } = {}) {
    const { job, revision: expectedRevision } = snapshot;
    const decision = decideDeletionJobTransition(job, authority, transition);
    if (!decision.ok) return decision;

    const key = jobKey(job);
    const step = structuredClone(transition);
    if (beforeCommit) await beforeCommit();

    // Compare after the worker resumes. There is no yield between this read
    // and publication of the job and its evidence as one record.
    const current = rows.get(key);
    if (!current || current.revision !== expectedRevision || !isDeepStrictEqual(current.job, job)) {
      return { ok: false, code: "STALE_REVISION" };
    }
    if (isDeepStrictEqual(current.job, decision.job)) {
      return { ok: true, published: false, revision: current.revision };
    }
    const revision = current.revision + 1;
    const evidence =
      step.action === "finish-live" || step.action === "finish"
        ? [...current.evidence, step]
        : current.evidence;
    rows.set(key, { ...current, revision, job: decision.job, evidence });

    if (beforeReply) await beforeReply();
    return { ok: true, published: true, revision };
  }

  return { start, read, isVisible, advance };
}
