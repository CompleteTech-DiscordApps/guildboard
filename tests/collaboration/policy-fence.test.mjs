import assert from "node:assert/strict";
import test from "node:test";
import { decide } from "../../packages/auth/dist/src/index.js";
import { sequence } from "../../packages/collaboration/dist/src/sequencer.js";

function barrier() {
  let enter;
  let release;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const held = new Promise((resolve) => {
    release = resolve;
  });
  return { entered, enter, held, release };
}

function facts() {
  return {
    action: "edit",
    scope: "board",
    validation: "ok",
    time: 1_000,
    sessionDeadline: 2_000,
    sessionLive: true,
    scopeMatches: true,
    factsKnown: true,
    member: true,
    visible: true,
    roles: ["writer"],
    mappings: [{ role: "writer", level: "writer" }],
    restrictions: [],
    lockdown: false,
    receipt: "absent",
    coverage: true,
    activeLineage: true,
    generationMatches: true,
    target: "ok",
    targetAllowed: true,
    actionAllowed: true,
    receiptVisible: true,
    restrictionKind: null,
    modeAllowsEdit: true,
    objectEditsAllowed: true,
    state: "ok",
    auditAvailable: true,
  };
}

function readAllowed(policy) {
  return decide({ ...policy, action: "read", receipt: "absent" }) === "ALLOW";
}

class SerializedStore {
  state = {
    revision: 0n,
    lineage: "lineage-a",
    elements: new Map(),
    receipts: new Map(),
  };
  policy = facts();
  commitCount = 0;
  releaseBarrier;
  writeBarrier;

  async transact(fn) {
    const draft = structuredClone(this.state);
    const tx = {
      authorizeRead: async () => readAllowed(this.policy),
      authorizeWrite: async () => {
        if (this.writeBarrier) {
          const gate = this.writeBarrier;
          this.writeBarrier = undefined;
          gate.enter();
          await gate.held;
        }
        return decide(this.policy) === "ALLOW";
      },
      receipt: async (key) => draft.receipts.get(key),
      head: async () => ({ revision: draft.revision, lineage: draft.lineage }),
      element: async (id) => draft.elements.get(id),
      validateCandidate: async () => true,
      commit: async (key, digest, revision, changes) => {
        this.commitCount += 1;
        draft.revision = revision;
        for (const change of changes) {
          draft.elements.set(change.id, {
            revision: change.revision,
            deleted: change.deleted,
            value: change.value,
          });
        }
        draft.receipts.set(key, { digest, revision });
      },
    };
    const result = await fn(tx);
    this.state = draft;
    return result;
  }

  async releaseResult(result) {
    if (this.releaseBarrier) {
      const gate = this.releaseBarrier;
      this.releaseBarrier = undefined;
      gate.enter();
      await gate.held;
    }
    return readAllowed(this.policy) ? result : { status: "denied" };
  }
}

const edit = (operation = "op-1") => ({
  scope: "guild-a/board-a/actor-a",
  lineage: "lineage-a",
  operation,
  digest: `digest-${operation}`,
  base: 0n,
  changes: [{ id: "element-a", expected: 0n, op: "create", value: "synthetic" }],
});

test("lockdown and generation changes before write authorization deny without effects", async () => {
  const store = new SerializedStore();
  const gate = barrier();
  store.writeBarrier = gate;
  assert.equal(decide(store.policy), "ALLOW");
  const pending = sequence(store, edit());

  await gate.entered;
  store.policy = { ...store.policy, lockdown: true, generationMatches: false };
  assert.equal(decide(store.policy), "POLICY_STALE");
  assert.equal(decide({ ...store.policy, generationMatches: true }), "FORBIDDEN");
  gate.release();

  assert.deepEqual(await pending, { status: "denied" });
  assert.equal(store.commitCount, 0);
  assert.equal(store.state.revision, 0n);
  assert.equal(store.state.elements.size, 0);
  assert.equal(store.state.receipts.size, 0);
});

test("commit survives a lost release, retries keep identity, and read denial cannot erase it", async () => {
  const store = new SerializedStore();
  const request = edit("same-operation");
  const gate = barrier();
  store.releaseBarrier = gate;
  const pending = sequence(store, request);

  await gate.entered;
  // The write already committed. Lockdown and generation changes withdraw edit
  // permission, while current read permission still allows protected release.
  assert.equal(store.commitCount, 1);
  assert.equal(store.state.revision, 1n);
  store.policy = { ...store.policy, lockdown: true, generationMatches: false };
  assert.equal(decide(store.policy), "POLICY_STALE");
  assert.equal(readAllowed(store.policy), true);
  gate.release();

  const released = await pending;
  assert.deepEqual(released, { status: "accepted", revision: 1n });
  const transportLost = true;
  const callerObserved = transportLost ? undefined : released;
  assert.equal(callerObserved, undefined);

  // The retry uses the exact same scope, lineage, operation and digest. Receipt
  // reconciliation needs read authority, not current write authority.
  assert.deepEqual(await sequence(store, request), { status: "accepted", revision: 1n });
  assert.equal(decide(store.policy), "POLICY_STALE");
  assert.equal(store.commitCount, 1);
  assert.equal(store.state.revision, 1n);
  assert.equal(store.state.elements.get("element-a").value, "synthetic");
  assert.equal(store.state.receipts.size, 1);

  // A later read denial suppresses the receipt and leaves the earlier commit intact.
  store.policy = { ...store.policy, roles: [] };
  assert.equal(readAllowed(store.policy), false);
  assert.deepEqual(await sequence(store, request), { status: "denied" });
  assert.equal(store.commitCount, 1);
  assert.equal(store.state.revision, 1n);
  assert.equal(store.state.elements.get("element-a").value, "synthetic");
  assert.equal(store.state.receipts.size, 1);
});
