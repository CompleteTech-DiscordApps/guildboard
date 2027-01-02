import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
const { AUDIT_MAX_RECORDS, createAuditEvidenceService } = await import(
  new URL("../../apps/api/src/audit-evidence.ts", import.meta.url)
);

const ref = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { kind: "board", guildRef: ref(1), boardRef: ref(2) };
const now = "2026-11-17T22:45:00.000Z";
const later = "2026-11-17T22:46:00.000Z";
const root = { sequence: "0", hash: "0".repeat(64) };

function linkedRecords(count) {
  let previous = root.hash;
  return Array.from({ length: count }, (_, index) => {
    const sequence = String(index + 1);
    const event = {
      version: 1,
      eventId: ref(index + 100),
      occurredAt: now,
      actorKind: "user",
      actorRef: ref(4),
      scope,
      action: "grant",
      outcome: "accepted",
      reason: "completed",
      policyGeneration: sequence,
      correlationId: ref(index + 10_000),
    };
    const hash = createHash("sha256")
      .update(JSON.stringify(["guildboard.audit.record.v1", sequence, previous, event]))
      .digest("hex");
    previous = hash;
    return { sequence, hash, event };
  });
}

function position(record) {
  return { sequence: record.sequence, hash: record.hash };
}

function assertSuccessor(record, head) {
  assert.equal(record.sequence, String(Number(head.sequence) + 1));
  assert.equal(
    record.hash,
    createHash("sha256")
      .update(JSON.stringify(["guildboard.audit.record.v1", record.sequence, head.hash, record.event]))
      .digest("hex"),
  );
}

function stateFor(records, { checkpoint = position(records[0]), onCall = () => {} } = {}) {
  const head = position(records.at(-1));
  const calls = [];
  const accesses = [];
  const changes = [];
  const custody = [];
  const service = createAuditEvidenceService({
    authority: {
      async withFence(subject, requestedScope, operation, use) {
        calls.push("fence");
        onCall(calls.at(-1));
        if (
          requestedScope.kind !== scope.kind ||
          requestedScope.guildRef !== scope.guildRef ||
          requestedScope.boardRef !== scope.boardRef
        ) return undefined;
        const required = { transition: "append", reviewer: "verify", custodian: "preserve" };
        if (required[subject] !== operation.right) return undefined;
        return use({
          scope,
          operation,
          actorKind: operation.right === "append" ? "user" : "operator",
          actorRef: ref(5),
          now,
          expiresAt: later,
          policyGeneration: "4",
        });
      },
    },
    clock: { now: () => now },
    access: {
      async record(requestedScope, right, event) {
        assert.deepEqual(requestedScope, scope);
        calls.push(`${right}-access`);
        accesses.push({ right, event });
        return "recorded";
      },
    },
    anchor: {
      async readCurrent(requestedScope) {
        assert.deepEqual(requestedScope, scope);
        calls.push("anchor");
        return {
          scope,
          observedAt: now,
          expiresAt: later,
          checkpoint,
          acceptedHead: head,
        };
      },
    },
    history: {
      async read(requestedScope, maximumRecords) {
        assert.deepEqual(requestedScope, scope);
        assert.equal(maximumRecords, AUDIT_MAX_RECORDS);
        calls.push("history");
        return { acceptedSequence: head.sequence, records };
      },
    },
    acceptance: {
      async commitChange(requestedScope, expected, record, change) {
        assert.deepEqual(requestedScope, scope);
        assert.deepEqual(expected, head);
        calls.push("commit");
        changes.push({ record, change });
        return "committed";
      },
      async preserve(requestedScope, expected, preserved, access) {
        assert.deepEqual(requestedScope, scope);
        assert.deepEqual(expected, head);
        calls.push("custody");
        custody.push({ preserved, access });
        return "committed";
      },
    },
  });
  return { service, calls, accesses, changes, custody, records, head };
}

const unavailable = { ok: false, code: "DEPENDENCY_UNAVAILABLE" };

test("one free history entry proposes the same successor from independent append and custody copies", async () => {
  const records = linkedRecords(AUDIT_MAX_RECORDS - 1);
  const append = stateFor(structuredClone(records));
  const preserve = stateFor(structuredClone(records));

  assert.deepEqual(await append.service.append("transition", scope, "grant", { change: "synthetic" }), {
    ok: true,
  });
  assert.equal(append.changes.length, 1);
  assertSuccessor(append.changes[0].record, append.head);
  assert.deepEqual(append.calls, ["fence", "anchor", "history", "commit"]);
  assert.deepEqual(append.accesses, []);
  assert.deepEqual(append.custody, []);

  assert.deepEqual(await preserve.service.preserve("custodian", scope), { ok: true });
  assert.equal(preserve.custody.length, 1);
  assertSuccessor(preserve.custody[0].access, preserve.head);
  assert.equal(preserve.custody[0].preserved.length, AUDIT_MAX_RECORDS - 1);
  assert.deepEqual(preserve.calls, ["fence", "preserve-access", "anchor", "history", "custody"]);
  assert.deepEqual(preserve.accesses.map(({ right }) => right), ["preserve"]);
  assert.deepEqual(preserve.changes, []);
});

test("the complete maximum window verifies, while append and preservation cannot exceed it", async () => {
  const records = linkedRecords(AUDIT_MAX_RECORDS);
  const verify = stateFor(structuredClone(records));
  const append = stateFor(structuredClone(records));
  const preserve = stateFor(structuredClone(records));

  assert.deepEqual(await verify.service.verify("reviewer", scope), { ok: true });
  assert.equal(verify.records.length, AUDIT_MAX_RECORDS);
  assert.deepEqual(verify.calls, ["fence", "verify-access", "anchor", "history"]);
  assert.deepEqual(verify.accesses.map(({ right }) => right), ["verify"]);
  assert.deepEqual(verify.changes, []);
  assert.deepEqual(verify.custody, []);

  assert.deepEqual(await append.service.append("transition", scope, "grant", null), unavailable);
  assert.deepEqual(append.calls, ["fence", "anchor", "history"]);
  assert.deepEqual(append.changes, []);
  assert.deepEqual(append.accesses, []);
  assert.deepEqual(append.custody, []);

  assert.deepEqual(await preserve.service.preserve("custodian", scope), unavailable);
  assert.deepEqual(preserve.calls, ["fence", "preserve-access", "anchor", "history"]);
  assert.deepEqual(preserve.accesses.map(({ right }) => right), ["preserve"]);
  assert.deepEqual(preserve.changes, []);
  assert.deepEqual(preserve.custody, []);
});

test("an advanced checkpoint with a one-record active tail continues from the accepted head", async () => {
  const records = linkedRecords(AUDIT_MAX_RECORDS - 1);
  const checkpoint = position(records.at(-2));
  const activeTail = records.slice(Number(checkpoint.sequence));
  assert.equal(activeTail.length, 1);
  const state = stateFor(structuredClone(records), { checkpoint });

  assert.deepEqual(await state.service.append("transition", scope, "grant", null), { ok: true });
  assertSuccessor(state.changes[0].record, state.head);
  assert.deepEqual(state.calls, ["fence", "anchor", "history", "commit"]);
  assert.deepEqual(state.changes[0].record.event.scope, scope);
});
