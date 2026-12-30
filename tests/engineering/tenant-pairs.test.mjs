import assert from "node:assert/strict";
import { test } from "node:test";
import { createTenantPairs } from "../support/tenant-pairs.mjs";

const names = ["subject", "secondBoard", "foreign"];

test("tenant pairs keep deliberate selector collisions and separate synthetic identities", () => {
  const pairs = createTenantPairs({ seed: 42 });

  assert.equal(pairs.subject.boardId, pairs.foreign.boardId);
  assert.equal(pairs.subject.assetId, pairs.foreign.assetId);
  assert.equal(pairs.subject.receiptId, pairs.foreign.receiptId);
  assert.equal(pairs.subject.lineageId, pairs.foreign.lineageId);
  assert.notEqual(pairs.subject.guildId, pairs.foreign.guildId);
  assert.notEqual(pairs.subject.boardId, pairs.secondBoard.boardId);
  assert.equal(new Set(names.map((name) => pairs[name].operationId)).size, names.length);
  assert.deepEqual(pairs.subject.actorObservation, { id: "actor-viewer", role: "viewer" });
});

test("same seed reproduces detached contexts and namespace changes separate identities", () => {
  const first = createTenantPairs({ seed: "repeatable" });
  const second = createTenantPairs({ seed: "repeatable" });
  const otherNamespace = createTenantPairs({ seed: "repeatable", namespace: "other" });

  assert.deepEqual(first, second);
  assert.notStrictEqual(first.subject, second.subject);
  assert.notStrictEqual(first.subject.actorObservation, second.subject.actorObservation);
  for (const name of names) {
    assert.notEqual(first[name].operationId, otherNamespace[name].operationId);
  }
});

test("context generation does not depend on the order callers inspect contexts", () => {
  const forward = createTenantPairs({ seed: 17 });
  const reverse = createTenantPairs({ seed: 17 });
  const forwardByName = Object.fromEntries(names.map((name) => [name, forward[name]]));
  const reverseByName = Object.fromEntries([...names].reverse().map((name) => [name, reverse[name]]));

  assert.deepEqual(forwardByName, reverseByName);
});

test("returned records are immutable and cannot contaminate an independent run", () => {
  const expected = createTenantPairs({ seed: 91 });
  const returned = createTenantPairs({ seed: 91 });

  assert.throws(() => {
    returned.subject.boardId = "changed";
  }, TypeError);
  assert.deepEqual(createTenantPairs({ seed: 91 }), expected);
});

test("a bounded ID source that cannot finish the pair set fails without partial output", () => {
  assert.throws(
    () => createTenantPairs({ seed: 3, maxIssued: 2 }),
    { name: "RangeError", message: "ID source exhausted" },
  );
});
