import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";

// GB-T4.04.02.T1 / GB-T12.03.01.T1, synthetic serial histories only.
// Board has no create operation. Its existing records start at version zero,
// whereas sequence creates live records at one. Shift element versions only.
// Board uses integer scalars and null. Compare both the flag and cleared value
// of a sequencer tombstone so a retained value cannot hide behind the flag.
const elementVersion = (version) => BigInt(version) + 1n;
const scalar = (value) => (value === null ? "" : String(value));

function records(elements) {
  return new Map(
    Object.entries(elements).map(([id, [version, value]]) => [
      id,
      { revision: elementVersion(version), deleted: value === null, value: scalar(value) },
    ]),
  );
}

// One authorized guild/board and lineage, multiple actors. The caller supplies
// an opaque digest. Reuse Command.digest() for equality, without testing a wire
// codec. Keep lineage and operation separate from the sequencer's scope.
const scope = (guild, board, actor) => JSON.stringify([guild, board, actor]);

function toCommand({ actor, command, digest }) {
  return {
    scope: scope(command.guild, command.board, actor),
    lineage: command.lineage,
    operation: command.operation,
    base: BigInt(command.base),
    digest,
    changes: command.changes.map(({ element, expected, value }) => ({
      id: element,
      expected: elementVersion(expected),
      op: value === null ? "delete" : "update",
      value: scalar(value),
    })),
  };
}

// Exclude future bases (Board INVALID, sequence conflict), malformed input,
// authorization, policy changes, restore, counter exhaustion, scene validation,
// crashes and replica delivery. Neither store here demonstrates SQL durability.
const statuses = new Map([
  ["ACCEPTED", "accepted"],
  ["CONFLICT", "conflict"],
  ["IDEMPOTENCY_CONFLICT", "idempotency_conflict"],
]);

function expectedObservation({ status, receipt, state }) {
  assert.ok(statuses.has(status), `outside shared vocabulary: ${status}`);
  assert.equal(receipt !== null, status === "ACCEPTED");
  const result = { status: statuses.get(status) };
  if (receipt !== null) result.revision = BigInt(receipt);
  return {
    result,
    revision: BigInt(state.revision),
    elements: records(state.elements),
    receipts: new Map(
      state.receipts.map(([[guild, board, lineage, actor, operation], digest, revision]) => [
        JSON.stringify([scope(guild, board, actor), lineage, operation]),
        { digest, revision: BigInt(revision) },
      ]),
    ),
    events: state.events.map(({ lineage, revision, changes }) => ({
      lineage,
      revision: BigInt(revision),
      changes: records(changes),
    })),
  };
}

async function replay({ initial, steps }) {
  const state = {
    revision: BigInt(initial.revision),
    elements: records(initial.elements),
    receipts: new Map(),
    events: [],
  };
  const store = {
    releaseResult: async (result) => result,
    transact: async (run) =>
      run({
        authorizeRead: async () => true,
        authorizeWrite: async () => true,
        head: async () => ({ lineage: initial.lineage, revision: state.revision }),
        receipt: async (key) => state.receipts.get(key),
        element: async (id) => state.elements.get(id),
        validateCandidate: async () => true,
        commit: async (key, digest, revision, changes) => {
          const changed = new Map(changes.map(({ id, ...record }) => [id, record]));
          assert.equal(changed.size, changes.length);
          state.events.push({ lineage: initial.lineage, revision, changes: changed });
          state.revision = revision;
          state.receipts.set(key, { digest, revision });
          for (const [id, record] of changed) state.elements.set(id, record);
        },
      }),
  };

  const observations = [];
  for (const step of steps) {
    const result = await sequence(store, toCommand(step));
    observations.push(structuredClone({ result, ...state }));
  }
  return observations;
}

function compare({ name, steps }, observations) {
  assert.equal(observations.length, steps.length, name);
  steps.forEach((step, index) => {
    assert.deepEqual(observations[index], expectedObservation(step), `${name} step ${index + 1}`);
  });
}

const driver = fileURLToPath(new URL("./model_vectors.py", import.meta.url));
const histories = JSON.parse(
  execFileSync("python3", ["-I", "-B", driver], {
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 512 * 1024,
  }),
);

test("all disjoint and overlapping orders exercise the shared outcomes", () => {
  for (const { initial } of histories) {
    assert.equal(initial.revision, 0);
    assert.deepEqual(initial.elements, { A: [0, 0], B: [0, 0], C: [0, 0] });
  }
  const disjoint = histories.filter(({ name }) => name.startsWith("disjoint-"));
  const overlapping = histories.filter(({ name }) => name.startsWith("overlap-"));
  assert.equal(histories.length, 8);
  assert.equal(new Set(disjoint.map(({ name }) => name)).size, 6);
  assert.equal(new Set(overlapping.map(({ name }) => name)).size, 2);
  for (const { steps } of disjoint) {
    assert.deepEqual(steps.slice(0, 3).map(({ command }) => command.base), [0, 0, 0]);
    // The retry returns revision one after the head has advanced to three.
    assert.deepEqual(
      steps.map((step) => step.receipt),
      [1, 2, 3, 1, null, null, null, 4, 4, null],
    );
    assert.equal(steps[4].status, "IDEMPOTENCY_CONFLICT");
    for (const index of [5, 6, 9]) assert.equal(steps[index].status, "CONFLICT");
  }
  for (const { steps } of overlapping) {
    assert.deepEqual(
      steps.map((step) => step.status),
      ["ACCEPTED", "CONFLICT"],
    );
    assert.deepEqual(steps[1].state, steps[0].state);
  }
});

for (const history of histories) {
  test(`Board and sequence agree after every step of ${history.name}`, async () => {
    compare(history, await replay(history));
  });
}

test("the comparison detects an incorrect retry receipt despite identical final state", async () => {
  const history = histories.find(({ name }) => name.startsWith("disjoint-"));
  const observed = await replay(history);
  compare(history, observed);
  const perturbed = structuredClone(observed);
  perturbed[3].result.revision = perturbed[3].revision;
  assert.deepEqual(perturbed.at(-1), observed.at(-1));
  assert.throws(() => compare(history, perturbed), {
    code: "ERR_ASSERTION",
    message: new RegExp(`^${history.name} step 4`),
  });
});
