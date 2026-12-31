import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  AUDIT_MAX_RECORDS,
  createAuditEvidenceService,
} from "../../apps/api/src/audit-evidence.ts";

const ref = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const board = { kind: "board", guildRef: ref(1), boardRef: ref(2) };
const foreign = { ...board, guildRef: ref(3) };
const sibling = { ...board, boardRef: ref(4) };
const writer = { right: "append", actorRef: ref(5) };
const custodian = { right: "preserve", actorRef: ref(6) };
const deputy = { right: "preserve", actorRef: ref(7) };
const now = "2026-12-29T12:00:00.000Z";
const expiresAt = "2026-12-29T12:01:00.000Z";
const root = { sequence: "0", hash: "0".repeat(64) };
const change = { transition: "lock" };
const success = { ok: true };
const unavailable = { ok: false, code: "DEPENDENCY_UNAVAILABLE" };
const uncertain = { ok: false, code: "COMMIT_UNKNOWN" };

function position({ sequence, hash }) {
  return { sequence, hash };
}

function next(prior, event) {
  const sequence = String(Number(prior.sequence) + 1);
  const hash = createHash("sha256")
    .update(JSON.stringify(["guildboard.audit.record.v1", sequence, prior.hash, event]))
    .digest("hex");
  return { sequence, hash, event };
}

function seed(scope) {
  const id =
    scope.guildRef === foreign.guildRef ? 20 : scope.boardRef === sibling.boardRef ? 30 : 10;
  return next(root, {
    version: 1,
    eventId: ref(id),
    occurredAt: now,
    actorKind: "user",
    actorRef: writer.actorRef,
    scope,
    action: "grant",
    outcome: "accepted",
    reason: "completed",
    policyGeneration: "1",
    correlationId: ref(id + 1),
  });
}

function fixture(fault) {
  const chains = new Map();
  function state(scope) {
    const key = JSON.stringify([scope.kind, scope.guildRef, scope.boardRef]);
    if (!chains.has(key)) {
      const first = seed(scope);
      chains.set(key, { head: position(first), records: [first], changes: [], transfers: [] });
    }
    return chains.get(key);
  }

  const visits = [];
  const admissions = [];
  const attempts = [];
  let barrier;

  // Only the first dispatch for a staged call waits. Unexpected retries stay observable.
  async function accept(attempt) {
    const gate = barrier;
    barrier = undefined;
    attempts.push(attempt);
    visits.push(attempt.right);
    if (gate) {
      gate.entered.resolve(attempt);
      await gate.resume.promise;
    }

    // No await between comparing the live head and publishing all scoped effects.
    const { scope, expected, record } = attempt;
    const current = state(scope);
    if (fault === "offline") throw new Error("acceptance unavailable");
    if (fault === "reject") return "rejected";
    attempt.observed = { ...current.head };
    if (expected.sequence !== current.head.sequence || expected.hash !== current.head.hash)
      return "rejected";
    if (attempt.right === "preserve") {
      if (!isDeepStrictEqual(attempt.records, current.records)) return "rejected";
      current.transfers.push({ records: structuredClone(attempt.records), access: record });
    } else {
      current.changes.push(attempt.change);
    }
    current.records.push(record);
    current.head = position(record);
    if (fault === "throw") throw new Error("completion lost after transfer");
    return fault === "unknown" ? "unknown" : "committed";
  }

  const service = createAuditEvidenceService({
    authority: {
      async withFence(subject, scope, operation, use) {
        visits.push("fence");
        if (subject.right !== operation.right) return undefined;
        const result = await use({
          scope,
          operation,
          actorKind: subject === writer ? "user" : "operator",
          actorRef: subject.actorRef,
          policyGeneration: "2",
          now,
          expiresAt,
        });
        return fault === "lost release" ? undefined : result;
      },
    },
    clock: { now: () => now },
    access: {
      async record(scope, right, event) {
        visits.push("access");
        admissions.push({ scope, right, event });
        return "recorded";
      },
    },
    anchor: {
      async readCurrent(scope) {
        visits.push("anchor");
        return {
          scope,
          observedAt: now,
          expiresAt,
          checkpoint: root,
          acceptedHead: { ...state(scope).head },
        };
      },
    },
    history: {
      async read(scope, maximum) {
        visits.push(["history", maximum]);
        const records = state(scope).records.slice(0, maximum);
        return { acceptedSequence: records.at(-1).sequence, records };
      },
    },
    acceptance:
      fault === "absent"
        ? undefined
        : {
            commitChange(scope, expected, record, change) {
              return accept({ right: "append", scope, expected, record, change });
            },
            preserve(scope, expected, records, record) {
              return accept({ right: "preserve", scope, expected, records, record });
            },
          },
  });

  // Inspect arguments outside the service, which converts adapter exceptions to result codes.
  async function stage(subject, scope = board) {
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    barrier = { entered, resume };
    const start = visits.length;
    const before = structuredClone(state(scope));
    const preserving = subject.right === "preserve";
    const result = preserving
      ? service.preserve(subject, scope)
      : service.append(subject, scope, "lock", change);
    const attempt = await Promise.race([entered.promise, result]);
    assert.equal(attempt.right, subject.right, "call must reach acceptance before returning");
    assert.deepEqual(visits.slice(start), [
      "fence",
      ...(preserving ? ["access"] : []),
      "anchor",
      ["history", AUDIT_MAX_RECORDS],
      subject.right,
    ]);
    assert.deepEqual(state(scope), before);
    assert.deepEqual(attempt.scope, scope);
    assert.deepEqual(attempt.expected, before.head);
    const { record } = attempt;
    assert.deepEqual(record, next(before.head, record.event));
    assert.deepEqual(record.event.scope, scope);
    assert.equal(record.event.actorRef, subject.actorRef);
    assert.equal(record.event.actorKind, preserving ? "operator" : "user");
    assert.equal(record.event.outcome, "accepted");
    assert.equal(record.event.reason, "completed");
    assert.equal(record.event.action, preserving ? "evidence-access" : "lock");
    if (preserving) {
      const admission = admissions.at(-1);
      assert.deepEqual(admission.scope, scope);
      assert.equal(admission.right, "preserve");
      assert.equal(admission.event.actorRef, subject.actorRef);
      assert.equal(admission.event.actorKind, "operator");
      assert.equal(admission.event.action, "evidence-access");
      assert.deepEqual(admission.event.scope, scope);
      assert.notEqual(admission.event.eventId, record.event.eventId);
      assert.deepEqual(attempt.records, before.records);
    } else {
      assert.equal(attempt.change, change);
    }

    return {
      record,
      async finish(expectedResult) {
        const count = visits.length;
        resume.resolve();
        assert.deepEqual(await result, expectedResult);
        assert.equal(visits.length, count, "no implicit retry or second dispatch");
      },
    };
  }

  return { service, stage, state, admissions, attempts, visits };
}

function checkEffects(state, scope, ...accepted) {
  const records = [seed(scope), ...accepted];
  assert.deepEqual(state.records, records);
  assert.deepEqual(state.head, position(records.at(-1)));
  assert.deepEqual(
    state.changes,
    accepted.filter((r) => r.event.action === "lock").map(() => change),
  );
  assert.deepEqual(
    state.transfers,
    accepted.flatMap((access, i) =>
      access.event.action === "evidence-access"
        ? [{ records: records.slice(0, i + 1), access }]
        : [],
    ),
  );
}

for (const [competitor, releaseHeldFirst] of [
  [writer, false],
  [writer, true],
  [deputy, false],
  [deputy, true],
]) {
  const order = releaseHeldFirst ? "first" : "last";
  test(`held preserve commits ${order} against a competing ${competitor.right}`, async () => {
    const { stage, state, admissions, attempts } = fixture();
    const held = await stage(custodian);
    const other = await stage(competitor);
    const [winner, stale] = releaseHeldFirst ? [held, other] : [other, held];
    const retry = releaseHeldFirst ? competitor : custodian;
    assert.deepEqual(attempts[0].expected, attempts[1].expected);
    const admitted = competitor === writer ? 1 : 2;
    assert.equal(admissions.length, admitted);
    checkEffects(state(board), board);

    await winner.finish(success);
    checkEffects(state(board), board, winner.record);
    await stale.finish(unavailable);
    assert.equal(attempts.length, 2);
    const rejected = attempts[releaseHeldFirst ? 1 : 0];
    assert.deepEqual(rejected.observed, position(winner.record));
    assert.notDeepEqual(rejected.expected, rejected.observed);
    assert.equal(admissions.length, admitted);
    checkEffects(state(board), board, winner.record);

    const fresh = await stage(retry);
    assert.deepEqual(attempts[2].expected, position(winner.record));
    assert.notEqual(fresh.record.event.eventId, stale.record.event.eventId);
    await fresh.finish(success);
    assert.equal(admissions.length, admitted + Number(retry.right === "preserve"));
    checkEffects(state(board), board, winner.record, fresh.record);
  });
}

for (const [name, scope] of [
  ["another guild with the same board reference", foreign],
  ["a sibling board", sibling],
]) {
  test(`custody advances independently for ${name}`, async () => {
    const { stage, state, admissions } = fixture();
    const held = await stage(custodian);
    const other = await stage(deputy, scope);
    await other.finish(success);
    checkEffects(state(scope), scope, other.record);
    checkEffects(state(board), board);
    await held.finish(success);
    checkEffects(state(board), board, held.record);
    checkEffects(state(scope), scope, other.record);
    assert.deepEqual(
      admissions.map((entry) => entry.scope),
      [board, scope],
    );
  });
}

for (const [fault, result] of [
  ["reject", unavailable],
  ["offline", uncertain],
]) {
  test(`acceptance failure before transfer (${fault}) leaves only the read admission`, async () => {
    const { stage, state, admissions, attempts } = fixture(fault);
    const call = await stage(custodian);
    await call.finish(result);
    assert.equal(admissions.length, 1);
    assert.equal(attempts.length, 1);
    checkEffects(state(board), board);
  });
}

test("an absent acceptance port cannot confirm rollback after dispatch", async () => {
  const { service, state, admissions, visits, attempts } = fixture("absent");
  assert.deepEqual(await service.preserve(custodian, board), uncertain);
  assert.deepEqual(visits, ["fence", "access", "anchor", ["history", AUDIT_MAX_RECORDS]]);
  assert.equal(admissions.length, 1);
  assert.deepEqual(await service.append(writer, board, "lock", change), uncertain);
  assert.deepEqual(visits.slice(4), ["fence", "anchor", ["history", AUDIT_MAX_RECORDS]]);
  assert.deepEqual(attempts, []);
  checkEffects(state(board), board);
});

for (const fault of ["unknown", "throw", "lost release"]) {
  test(`lost custody completion (${fault}) leaves one transfer and no silent retry`, async () => {
    const { stage, state, admissions, attempts } = fixture(fault);
    const call = await stage(custodian);
    await call.finish(uncertain);
    assert.equal(attempts.length, 1);
    assert.equal(admissions.length, 1);
    checkEffects(state(board), board, call.record);
  });
}
