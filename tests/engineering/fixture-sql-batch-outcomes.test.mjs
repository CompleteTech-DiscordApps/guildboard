import assert from "node:assert/strict";
import test from "node:test";

import { runFixtureSqlBatchOutcomes } from "../support/fixture-sql-batch-outcomes.mjs";

function batch(failureIndex, rollback = "observed") {
  const statements = ["first", "second", "third"].map((label, index) => ({
    label,
    kind: "prepared",
    sql: `statement ${index + 1}`,
    params: [`private-bind-${index + 1}`],
  }));
  const prepared = statements.map(({ sql, params }, index) => ({
    sql,
    params,
    ...(index === failureIndex
      ? { error: new Error("private-bind-secret failed") }
      : { result: { ok: true } }),
  }));
  return runFixtureSqlBatchOutcomes({ statements, prepared, rollback });
}

test("stops on failure at each statement position and records attempted versus observed", async () => {
  for (const failureIndex of [0, 1, 2]) {
    const result = await batch(failureIndex);
    assert.deepEqual(result.attempted, ["first", "second", "third"].slice(0, failureIndex + 1));
    assert.deepEqual(result.observed, ["first", "second", "third"].slice(0, failureIndex));
    assert.equal(result.failedAt, ["first", "second", "third"][failureIndex]);
    assert.equal(result.rollbackObserved, true);
    assert.equal(result.rollbackFailed, false);
  }
});

test("a lost final result is attempted but not observed and rollback is recorded separately", async () => {
  const result = await batch(2, "lost");

  assert.deepEqual(result.attempted, ["first", "second", "third"]);
  assert.deepEqual(result.observed, ["first", "second"]);
  assert.equal(result.failedAt, "third");
  assert.equal(result.rollbackObserved, false);
  assert.equal(result.rollbackFailed, false);
});

test("reports rollback failure separately from the primary statement failure", async () => {
  const result = await batch(1, "failed");

  assert.deepEqual(result.attempted, ["first", "second"]);
  assert.deepEqual(result.observed, ["first"]);
  assert.equal(result.failedAt, "second");
  assert.equal(result.rollbackObserved, false);
  assert.equal(result.rollbackFailed, true);
});

test("does not expose bind values or error messages in diagnostics", async () => {
  const result = await batch(0);
  const diagnostic = JSON.stringify(result);

  assert.doesNotMatch(diagnostic, /private-bind/);
  assert.doesNotMatch(diagnostic, /private-bind-secret failed/);
});

test("independent batches may reuse labels without sharing outcomes", async () => {
  const statements = [{ label: "same", kind: "static", sql: "fixture call" }];
  const [success, failure] = await Promise.all([
    runFixtureSqlBatchOutcomes({ statements, static: [{ sql: "fixture call", result: 1 }] }),
    runFixtureSqlBatchOutcomes({
      statements,
      static: [{ sql: "fixture call", error: new Error("private-bind-secret") }],
    }),
  ]);

  assert.deepEqual(success.attempted, ["same"]);
  assert.deepEqual(success.observed, ["same"]);
  assert.equal(success.failedAt, undefined);
  assert.equal(success.rollbackObserved, undefined);
  assert.deepEqual(failure.attempted, ["same"]);
  assert.deepEqual(failure.observed, []);
  assert.equal(failure.failedAt, "same");
  assert.equal(failure.rollbackObserved, true);
});

test("rejects prepared and static script mismatches without recording a statement failure", async () => {
  const cases = [
    {
      statements: [{ label: "prepared", kind: "prepared", sql: "expected", params: ["private"] }],
      prepared: [{ sql: "actual", params: ["private"], result: true }],
      code: "SCRIPT_MISMATCH",
    },
    {
      statements: [{ label: "static", kind: "static", sql: "expected" }],
      static: [{ sql: "actual", result: true }],
      code: "SCRIPT_MISMATCH",
    },
  ];

  for (const fixture of cases) {
    await assert.rejects(
      runFixtureSqlBatchOutcomes(fixture),
      (error) => error.code === fixture.code && !error.message.includes("private"),
    );
  }
});

test("rejects missing prepared and static script steps instead of reporting injected failures", async () => {
  const statements = [
    { label: "prepared", kind: "prepared", sql: "prepared call" },
    { label: "static", kind: "static", sql: "static call" },
  ];

  for (const statement of statements) {
    await assert.rejects(
      runFixtureSqlBatchOutcomes({ statements: [statement] }),
      (error) => error.code === "UNEXPECTED_CALL",
    );
  }
});

test("records a scripted executor error when its step matched", async () => {
  const result = await runFixtureSqlBatchOutcomes({
    statements: [{ label: "first", kind: "prepared", sql: "expected" }],
    prepared: [
      {
        sql: "expected",
        error: Object.assign(new Error("scripted failure"), { code: "SCRIPT_MISMATCH" }),
      },
    ],
  });

  assert.deepEqual(result.attempted, ["first"]);
  assert.deepEqual(result.observed, []);
  assert.equal(result.failedAt, "first");
  assert.equal(result.rollbackObserved, true);
});

test("rejects unbounded or malformed batches before execution", async () => {
  await assert.rejects(runFixtureSqlBatchOutcomes({ statements: [] }), TypeError);
  await assert.rejects(
    runFixtureSqlBatchOutcomes({
      statements: Array.from({ length: 33 }, (_, index) => ({
        label: String(index),
        kind: "static",
        sql: "fixture call",
      })),
    }),
    TypeError,
  );
});
