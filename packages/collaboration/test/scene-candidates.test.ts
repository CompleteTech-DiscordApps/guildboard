import assert from "node:assert/strict";
import test from "node:test";
import { validateElementSceneV1 } from "@guildboard/contracts/element";
import { sequence } from "../src/sequencer.js";
import type { Change, Command, RecordValue, Result, Store, Transaction } from "../src/sequencer.js";

type Element = Record<string, unknown> & { id: string; elementRevision: string };
type State = {
  revision: bigint;
  elements: Map<string, RecordValue>;
  receipts: Map<string, { digest: string; revision: bigint }>;
};

const rectId = "00000000-0000-4000-8000-000000000001";
const textId = "00000000-0000-4000-8000-000000000002";
const neighborId = "00000000-0000-4000-8000-000000000003";

const rectangle = (
  id: string,
  elementRevision: string,
  boundTextId: string | null = null,
): Element => ({
  schemaVersion: 1,
  id,
  elementRevision,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 20,
  height: 10,
  angle: 0,
  strokeColor: "#000000",
  backgroundColor: "transparent",
  strokeWidth: 1,
  opacity: 100,
  index: "a0",
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId,
});
const text = (id: string, elementRevision: string, containerId: string | null): Element => ({
  schemaVersion: 1,
  id,
  elementRevision,
  type: "text",
  x: 2,
  y: 2,
  width: 8,
  height: 4,
  angle: 0,
  strokeColor: "#000000",
  backgroundColor: "transparent",
  strokeWidth: 1,
  opacity: 100,
  index: "a1",
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  text: "label",
  containerId,
});
const encode = (value: Element): string => JSON.stringify(value);
const create = (value: Element): Change => ({
  id: value.id,
  expected: 0n,
  op: "create",
  value: encode(value),
});
const update = (value: Element, expected: bigint): Change => ({
  id: value.id,
  expected,
  op: "update",
  value: encode(value),
});
const remove = (id: string, expected: bigint): Change => ({
  id,
  expected,
  op: "delete",
  value: "",
});
const command = (operation: string, changes: Change[]): Command => ({
  scope: "guild/board/actor",
  lineage: "lineage",
  operation,
  digest: operation,
  base: 0n,
  changes,
});

class SceneStore implements Store {
  state: State = { revision: 0n, elements: new Map(), receipts: new Map() };
  commits = 0;

  async transact<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    const draft: State = structuredClone(this.state);
    const result = await fn({
      authorizeRead: async () => true,
      authorizeWrite: async () => true,
      receipt: async (key) => draft.receipts.get(key),
      head: async () => ({ revision: draft.revision, lineage: "lineage" }),
      element: async (id) => draft.elements.get(id),
      validateCandidate: async (changes) => {
        const records = new Map(draft.elements);
        for (const change of changes) records.set(change.id, change);
        const scene: unknown[] = [];
        for (const [id, record] of records) {
          if (record.deleted) {
            // The sequencer stores cleared tombstones with value ""; they are absent from the scene.
            assert.equal(record.value, "");
            continue;
          }
          let decoded: unknown;
          try {
            decoded = JSON.parse(record.value);
          } catch {
            return false;
          }
          if (
            typeof decoded !== "object" ||
            decoded === null ||
            (decoded as Record<string, unknown>).id !== id ||
            (decoded as Record<string, unknown>).elementRevision !== record.revision.toString()
          )
            return false;
          scene.push(decoded);
        }
        return validateElementSceneV1(scene);
      },
      commit: async (key, digest, revision, changes) => {
        draft.revision = revision;
        for (const change of changes)
          draft.elements.set(change.id, {
            revision: change.revision,
            deleted: change.deleted,
            value: change.value,
          });
        draft.receipts.set(key, { digest, revision });
        this.commits++;
      },
    });
    this.state = draft;
    return result;
  }

  async releaseResult(result: Result): Promise<Result> {
    return result;
  }

  seed(...values: Element[]): void {
    for (const value of values) {
      const revision = BigInt(value.elementRevision);
      this.state.elements.set(value.id, {
        revision,
        deleted: false,
        value: encode(value),
      });
    }
  }
}

const pairedScene = (withNeighbor = false): SceneStore => {
  const store = new SceneStore();
  store.seed(rectangle(rectId, "1", textId), text(textId, "1", rectId));
  if (withNeighbor) store.seed(rectangle(neighborId, "1"));
  return store;
};

test("paired creation is atomic in either compound order", async () => {
  for (const changes of [
    [create(rectangle(rectId, "1", textId)), create(text(textId, "1", rectId))],
    [create(text(textId, "1", rectId)), create(rectangle(rectId, "1", textId))],
  ]) {
    const store = new SceneStore();
    assert.deepEqual(await sequence(store, command("create-pair", changes)), {
      status: "accepted",
      revision: 1n,
    });
    assert.equal(store.commits, 1);
    assert.equal(store.state.revision, 1n);
    assert.equal(store.state.elements.size, 2);
    assert.equal(store.state.receipts.size, 1);
  }
});

test("a bound text replacement sees the unchanged container and unrelated neighbor", async () => {
  const store = pairedScene(true);
  const replacement = { ...text(textId, "2", rectId), text: "replacement" };
  assert.deepEqual(await sequence(store, command("replace-text", [update(replacement, 1n)])), {
    status: "accepted",
    revision: 1n,
  });
  assert.equal(store.commits, 1);
  assert.equal(store.state.elements.get(neighborId)?.revision, 1n);
});

test("deleting only one side of a bound pair refuses without changing head, records, or receipts", async () => {
  const store = pairedScene(true);
  const before = structuredClone(store.state);
  assert.deepEqual(await sequence(store, command("delete-text-only", [remove(textId, 1n)])), {
    status: "conflict",
  });
  assert.deepEqual(store.state, before);
  assert.equal(store.commits, 0);
});

test("unbinding and deleting the text together succeeds in either compound order", async () => {
  for (const changes of [
    [update(rectangle(rectId, "2"), 1n), remove(textId, 1n)],
    [remove(textId, 1n), update(rectangle(rectId, "2"), 1n)],
  ]) {
    const store = pairedScene(true);
    assert.deepEqual(await sequence(store, command("unbind-and-delete", changes)), {
      status: "accepted",
      revision: 1n,
    });
    assert.equal(store.commits, 1);
    assert.deepEqual(store.state.elements.get(textId), {
      revision: 2n,
      deleted: true,
      value: "",
    });
    assert.equal(store.state.elements.get(neighborId)?.revision, 1n);
  }
});

test("a final staged record that breaks an existing pair refuses the whole compound", async () => {
  const store = pairedScene(true);
  const before = structuredClone(store.state);
  const changes = [
    update(text(textId, "2", rectId), 1n),
    update(rectangle(rectId, "2"), 1n), // The final record leaves the text pointing at an unbound container.
  ];
  assert.deepEqual(await sequence(store, command("break-pair", changes)), { status: "conflict" });
  assert.deepEqual(store.state, before);
  assert.equal(store.commits, 0);
});

test("staged identities and revisions must match their decoded values", async () => {
  const store = new SceneStore();
  const mismatchedChange: Change = {
    id: neighborId,
    expected: 0n,
    op: "create",
    value: encode(rectangle(rectId, "1")),
  };
  assert.deepEqual(await sequence(store, command("wrong-id", [mismatchedChange])), {
    status: "conflict",
  });
  const wrongRevision = { ...rectangle(rectId, "2") };
  assert.deepEqual(await sequence(store, command("wrong-revision", [create(wrongRevision)])), {
    status: "conflict",
  });
  assert.equal(store.state.revision, 0n);
  assert.equal(store.state.elements.size, 0);
  assert.equal(store.state.receipts.size, 0);
  assert.equal(store.commits, 0);
});
