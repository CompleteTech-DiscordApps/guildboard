import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "@guildboard/collaboration";

const initialState = () => ({
  revision: 4n,
  lineage: "lineage-1",
  elements: new Map([
    ["live", { revision: 2n, deleted: false, value: "before" }],
    ["tombstone", { revision: 3n, deleted: true, value: "" }],
  ]),
  receipts: new Map(),
});

const cloneState = (state) => ({
  revision: state.revision,
  lineage: state.lineage,
  elements: structuredClone(state.elements),
  receipts: structuredClone(state.receipts),
});

class StagedMapStore {
  calls = { transact: 0, commit: 0, release: 0 };

  constructor(published, failure = "none") {
    this.published = published;
    this.failure = failure;
  }

  async transact(fn) {
    this.calls.transact += 1;
    const staged = cloneState(this.published.state);
    const result = await fn({
      authorizeRead: async () => true,
      authorizeWrite: async () => true,
      receipt: async (key) => staged.receipts.get(key),
      head: async () => ({ revision: staged.revision, lineage: staged.lineage }),
      element: async (id) => staged.elements.get(id),
      validateCandidate: async () => true,
      commit: async (key, digest, revision, changes) => {
        this.calls.commit += 1;
        staged.revision = revision;
        for (const change of changes)
          staged.elements.set(change.id, {
            revision: change.revision,
            deleted: change.deleted,
            value: change.value,
          });
        staged.receipts.set(key, { digest, revision });
      },
    });

    if (this.failure === "before-publish") throw new Error("transaction rejected before publication");
    this.published.state = staged;
    if (this.failure === "after-publish") throw new Error("completion signal lost after publication");
    return result;
  }

  async releaseResult(result) {
    this.calls.release += 1;
    return result;
  }
}

const compound = {
  scope: "guild-1/board-1/actor-1",
  lineage: "lineage-1",
  operation: "compound-1",
  digest: "digest-1",
  base: 4n,
  changes: [
    { id: "live", expected: 2n, op: "update", value: "after" },
    { id: "new", expected: 0n, op: "create", value: "created" },
  ],
};

const assertPublishedCompound = (state) => {
  assert.equal(state.revision, 5n);
  assert.deepEqual(state.elements.get("live"), { revision: 3n, deleted: false, value: "after" });
  assert.deepEqual(state.elements.get("new"), { revision: 1n, deleted: false, value: "created" });
  assert.deepEqual(state.elements.get("tombstone"), { revision: 3n, deleted: true, value: "" });
  assert.equal(state.receipts.size, 1);
  assert.deepEqual([...state.receipts.values()], [{ digest: compound.digest, revision: 5n }]);
};

test("retry distinguishes pre-publication rejection from post-publication uncertainty", async () => {
  const rejectedPublished = { state: initialState() };
  const rejectedStore = new StagedMapStore(rejectedPublished, "before-publish");
  assert.deepEqual(await sequence(rejectedStore, compound), { status: "unavailable" });
  assert.equal(rejectedStore.calls.commit, 1);
  assert.equal(rejectedStore.calls.release, 0);
  assert.deepEqual(rejectedPublished.state, initialState());

  const rejectedRetry = new StagedMapStore(rejectedPublished);
  assert.deepEqual(await sequence(rejectedRetry, compound), { status: "accepted", revision: 5n });
  assert.deepEqual(rejectedRetry.calls, { transact: 1, commit: 1, release: 1 });
  assertPublishedCompound(rejectedPublished.state);

  const uncertainPublished = { state: initialState() };
  const uncertainStore = new StagedMapStore(uncertainPublished, "after-publish");
  assert.deepEqual(await sequence(uncertainStore, compound), { status: "unavailable" });
  assert.deepEqual(uncertainStore.calls, { transact: 1, commit: 1, release: 0 });
  assertPublishedCompound(uncertainPublished.state);

  const uncertainRetry = new StagedMapStore(uncertainPublished);
  assert.deepEqual(await sequence(uncertainRetry, compound), { status: "accepted", revision: 5n });
  assert.deepEqual(uncertainRetry.calls, { transact: 1, commit: 0, release: 1 });
  assertPublishedCompound(uncertainPublished.state);

  const changedDigestRetry = new StagedMapStore(uncertainPublished);
  assert.deepEqual(
    await sequence(changedDigestRetry, { ...compound, digest: "digest-changed" }),
    { status: "idempotency_conflict" },
  );
  assert.deepEqual(changedDigestRetry.calls, { transact: 1, commit: 0, release: 1 });
  assertPublishedCompound(uncertainPublished.state);
});
