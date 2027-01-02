import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { setTimeout as delay } from "node:timers/promises";
import { collectWorkerObservations } from "../support/fixture-worker-observations.mjs";

function producer(name, body) {
  return {
    name,
    start(port) {
      const worker = new Worker(
        `import("node:worker_threads").then(({ parentPort }) => parentPort.once("message", async ({ port }) => {\n${body}\n}));`,
        { eval: true },
      );
      worker.postMessage({ port }, [port]);
      return worker;
    },
  };
}

const observe = (sequence, value) => `port.postMessage({ type: "observe", sequence: ${sequence}, value: ${JSON.stringify(value)} });`;
const finish = (sequence) => `port.postMessage({ type: "finish", finalSequence: ${sequence} }); port.close();`;

test("collects interleaved worker observations with run, worker and sequence tags", async () => {
  const result = await collectWorkerObservations({
    runId: "run-synthetic-a",
    maxObservations: 4,
    producers: [
      producer("left", `${observe(1, "a1")} await new Promise((r) => setTimeout(r, 5)); ${observe(2, "a2")} ${finish(2)}`),
      producer("right", `${observe(1, "b1")} ${observe(2, "b2")} ${finish(2)}`),
    ],
  });

  assert.equal(result.complete, true, JSON.stringify(result));
  assert.equal(result.portsReleased, true);
  assert.deepEqual(result.observations.map(({ runId, workerId, sequence, value }) => ({ runId, workerId, sequence, value })), [
    { runId: "run-synthetic-a", workerId: "left", sequence: 1, value: "a1" },
    { runId: "run-synthetic-a", workerId: "right", sequence: 1, value: "b1" },
    { runId: "run-synthetic-a", workerId: "right", sequence: 2, value: "b2" },
    { runId: "run-synthetic-a", workerId: "left", sequence: 2, value: "a2" },
  ]);
});

test("reports gaps, duplicate sequences, early close and budget overflow as incomplete", async () => {
  for (const [name, body, expected] of [
    ["gap", `${observe(1, "one")} ${observe(3, "three")} ${finish(3)}`, "sequence_gap"],
    ["duplicate", `${observe(1, "one")} ${observe(1, "again")} ${finish(1)}`, "duplicate_sequence"],
    ["early", `${observe(1, "one")} port.close();`, "early_port_close"],
    ["budget", `${observe(1, "one")} ${observe(2, "two")} ${finish(2)}`, "observation_budget_exceeded"],
  ]) {
    const result = await collectWorkerObservations({
      runId: `run-${name}`,
      producers: [producer(name, body)],
      maxObservations: name === "budget" ? 1 : 4,
    });
    assert.equal(result.complete, false, name);
    assert.ok(result.issues.some((issue) => issue.code === expected), name);
  }
});

test("a failed producer does not erase a healthy producer's observations", async () => {
  const result = await collectWorkerObservations({
    runId: "run-mixed",
    maxObservations: 4,
    producers: [
      producer("broken", `port.postMessage({ type: "fail", code: "synthetic_failure" }); port.close();`),
      producer("healthy", `${observe(1, "kept")} ${finish(1)}`),
    ],
  });

  assert.equal(result.complete, false);
  assert.deepEqual(result.observations.map(({ workerId, value }) => ({ workerId, value })), [
    { workerId: "healthy", value: "kept" },
  ]);
  assert.ok(result.issues.some((issue) => issue.code === "producer_failed"));
  assert.equal(result.portsReleased, true);
  assert.equal(result.workersStopped, true);
});

test("late messages after cleanup are ignored and simultaneous runs isolate reused worker names", async () => {
  let latePort;
  const lateProducer = {
    name: "same",
    start(port) {
      const worker = new Worker(
        `import("node:worker_threads").then(({ parentPort }) => parentPort.once("message", ({ port }) => { port.postMessage({ type: "finish", finalSequence: 0 }); port.postMessage({ type: "observe", sequence: 1, value: "late" }); }));`,
        { eval: true },
      );
      latePort = port;
      worker.postMessage({ port }, [port]);
      return worker;
    },
  };
  const [one, two] = await Promise.all([
    collectWorkerObservations({ runId: "run-one", producers: [lateProducer], maxObservations: 2 }),
    collectWorkerObservations({ runId: "run-two", producers: [producer("same", `${observe(1, "other")} ${finish(1)}`)], maxObservations: 2 }),
  ]);
  assert.equal(one.complete, true);
  assert.equal(two.complete, true);
  assert.equal(two.observations[0].runId, "run-two");
  assert.equal(two.observations[0].value, "other");
  assert.equal(one.portsReleased, true);
  assert.equal(two.portsReleased, true);
  assert.equal(latePort.hasRef(), false);
  await delay(5);
  assert.equal(one.observations.length, 0);
});

test("invalid setup and startup failure reject without leaking worker ports", async () => {
  assert.throws(() => collectWorkerObservations({ runId: "", producers: [], maxObservations: 1 }), TypeError);
  let started;
  let startedWorker;
  await assert.rejects(
    collectWorkerObservations({
      runId: "run-start-failure",
      maxObservations: 1,
      producers: [
        {
          name: "started",
          start(port) {
            started = port;
            startedWorker = new Worker("setInterval(() => {}, 1000)", { eval: true });
            return startedWorker;
          },
        },
        { name: "throws", start() { throw new Error("synthetic start failure"); } },
      ],
    }),
  );
  assert.equal(started.hasRef(), false);
  assert.equal(startedWorker.threadId, -1);
});
