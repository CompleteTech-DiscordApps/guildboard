import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "@guildboard/collaboration";

const compoundKey = JSON.stringify(["guild/board/actor", "original", "compound"]);
const priorKey = JSON.stringify(["guild/board/actor", "original", "prior"]);
const start = ["transact", "authorizeRead", ["receipt", compoundKey], "head", "authorizeWrite"];

function initialState() {
  return {
    lineage: "original",
    revision: 12n,
    elements: new Map([
      ["edit", { revision: 3n, deleted: false, value: "before" }],
      ["remove", { revision: 7n, deleted: false, value: "old" }],
      ["untouched", { revision: 2n, deleted: false, value: "keep" }],
    ]),
    receipts: new Map([[priorKey, { digest: "prior", revision: 11n }]]),
  };
}

function compound(size) {
  const additions = Array.from({ length: size - 2 }, (_, i) => ({
    id: `new-${i}`,
    value: `created-${i}`,
  }));
  const command = {
    scope: "guild/board/actor",
    lineage: "original",
    operation: "compound",
    digest: `digest-${size}`,
    base: 12n,
    changes: [
      ...additions.map((item) => ({ ...item, op: "create", expected: 0n })),
      { id: "edit", op: "update", expected: 3n, value: "after" },
      { id: "remove", op: "delete", expected: 7n, value: "discard" },
    ],
  };
  const candidate = [
    ...additions.map((item) => ({ ...item, revision: 1n, deleted: false })),
    { id: "edit", revision: 4n, deleted: false, value: "after" },
    { id: "remove", revision: 8n, deleted: true, value: "" },
  ];
  const reads = command.changes.map(({ id }) => ["element", id]);
  return { command, candidate, reads };
}

function memoryStore(state, { rejectRead, validator, denyRelease } = {}) {
  // Keep observations outside the draft so rollback cannot hide an attempted commit.
  const calls = [];
  async function fail(dependency) {
    await Promise.resolve();
    calls.push(["reject", dependency]);
    throw new Error(`synthetic private detail from ${dependency}`);
  }

  return {
    calls,
    async transact(run) {
      calls.push("transact");
      const draft = structuredClone(state);
      let reads = 0;
      const result = await run({
        async authorizeRead() {
          calls.push("authorizeRead");
          return true;
        },
        async receipt(key) {
          calls.push(["receipt", key]);
          return draft.receipts.get(key);
        },
        async head() {
          calls.push("head");
          return { lineage: draft.lineage, revision: draft.revision };
        },
        async authorizeWrite() {
          calls.push("authorizeWrite");
          return true;
        },
        async element(id) {
          calls.push(["element", id]);
          if (++reads === rejectRead) return fail("element");
          return draft.elements.get(id);
        },
        async validateCandidate(changes) {
          calls.push(["validateCandidate", structuredClone(changes)]);
          if (validator === "reject") return fail("validateCandidate");
          return validator !== "refuse";
        },
        async commit(key, digest, revision, changes) {
          calls.push(["commit", key, digest, revision, structuredClone(changes)]);
          draft.revision = revision;
          draft.receipts.set(key, { digest, revision });
          for (const { id, ...record } of changes) draft.elements.set(id, record);
        },
      });
      Object.assign(state, draft);
      return result;
    },
    async releaseResult(result) {
      calls.push(["releaseResult", structuredClone(result)]);
      return denyRelease ? { status: "denied" } : result;
    },
  };
}

async function checkFailureAndRetry(fixture, fault, expectedCalls, status = "unavailable") {
  const { command, candidate, reads } = fixture;
  const state = initialState();
  const before = structuredClone(state);
  const store = memoryStore(state, fault);
  const result = await sequence(store, structuredClone(command));
  assert.deepEqual(store.calls, [...start, ...expectedCalls]);
  assert.deepEqual(state, before);
  assert.deepEqual(result, { status });
  assert.deepEqual(Reflect.ownKeys(result), ["status"]);

  // Use the same board and operation identity with a fresh, fault-free transaction.
  const retry = memoryStore(state);
  const accepted = { status: "accepted", revision: 13n };
  assert.deepEqual(await sequence(retry, structuredClone(command)), accepted);
  assert.deepEqual(retry.calls, [
    ...start,
    ...reads,
    ["validateCandidate", candidate],
    ["commit", compoundKey, command.digest, 13n, candidate],
    ["releaseResult", accepted],
  ]);
  const expected = initialState();
  expected.revision = 13n;
  expected.receipts.set(compoundKey, { digest: command.digest, revision: 13n });
  for (const { id, ...record } of candidate) expected.elements.set(id, record);
  assert.deepEqual(state, expected);
}

for (const size of [3, 100]) {
  const fixture = compound(size);
  const { reads, candidate } = fixture;
  for (let position = 1; position <= size; position++) {
    test(`element rejection at read ${position} of ${size} stops the compound before validation`, async () => {
      await checkFailureAndRetry(fixture, { rejectRead: position }, [
        ...reads.slice(0, position),
        ["reject", "element"],
      ]);
    });
  }

  test(`validator rejection after ${size} reads skips commit and release`, async () => {
    await checkFailureAndRetry(fixture, { validator: "reject" }, [
      ...reads,
      ["validateCandidate", candidate],
      ["reject", "validateCandidate"],
    ]);
  });
}

for (const denyRelease of [false, true]) {
  const status = denyRelease ? "denied" : "conflict";
  test(`validator refusal submits the conflict to releaseResult and returns ${status}`, async () => {
    const fixture = compound(3);
    await checkFailureAndRetry(
      fixture,
      { validator: "refuse", denyRelease },
      [
        ...fixture.reads,
        ["validateCandidate", fixture.candidate],
        ["releaseResult", { status: "conflict" }],
      ],
      status,
    );
  });
}
