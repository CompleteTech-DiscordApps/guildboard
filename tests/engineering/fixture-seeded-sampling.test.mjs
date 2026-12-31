import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { createFixtureSeededSampling } from "../support/fixture-seeded-sampling.mjs";

test("named streams have stable golden integer vectors", () => {
  const sampler = createFixtureSeededSampling(42);
  const alpha = sampler.stream("alpha");
  const beta = sampler.stream("beta");

  // Golden vectors pin FNV-1a name derivation, SplitMix64 draws and rejection mapping.
  assert.deepEqual(
    Array.from({ length: 8 }, () => alpha.integer(0, 99)),
    [61, 7, 47, 22, 24, 82, 61, 74],
  );
  assert.deepEqual(
    Array.from({ length: 6 }, () => beta.integer(-20, 20)),
    [11, -7, -3, 7, 1, -1],
  );
});

test("named streams are independent under interleaved worker use", () => {
  const sampler = createFixtureSeededSampling(2026);
  const baselineA = sampler.stream("worker-a");
  const baselineB = sampler.stream("worker-b");
  const expectedA = Array.from({ length: 20 }, () => baselineA.integer(0, 1_000_000));
  const expectedB = Array.from({ length: 20 }, () => baselineB.integer(0, 1_000_000));

  const interleaved = createFixtureSeededSampling(2026);
  const workerA = interleaved.stream("worker-a");
  const workerB = interleaved.stream("worker-b");
  const actualA = [];
  const actualB = [];
  for (let index = 0; index < 20; index++) {
    actualB.push(workerB.integer(0, 1_000_000));
    actualA.push(workerA.integer(0, 1_000_000));
  }
  assert.deepEqual(actualA, expectedA);
  assert.deepEqual(actualB, expectedB);
  const freshA = interleaved.stream("worker-a");
  const freshB = createFixtureSeededSampling(2026).stream("worker-a");
  assert.deepEqual(
    Array.from({ length: 20 }, () => freshA.integer(0, 1_000_000)),
    Array.from({ length: 20 }, () => freshB.integer(0, 1_000_000)),
  );
});

test("fresh processes replay the same named stream", () => {
  const script = `import { createFixtureSeededSampling } from ${JSON.stringify(new URL("../support/fixture-seeded-sampling.mjs", import.meta.url).href)};\n` +
    `const stream = createFixtureSeededSampling(9007199254740991n).stream("process-replay");\n` +
    `console.log(JSON.stringify(Array.from({ length: 32 }, () => stream.integer(-500, 500))));`;
  const run = () => spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  const first = run();
  const second = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(first.stdout, second.stdout);
});

test("sampling is without replacement and does not mutate caller fixtures", () => {
  const fixtures = Object.freeze(["a", "b", "c", "d", "e"]);
  const sample = createFixtureSeededSampling(8).stream("fixtures").sampleWithoutReplacement(fixtures, 4);
  assert.equal(sample.length, 4);
  assert.equal(new Set(sample).size, sample.length);
  assert.ok(sample.every((item) => fixtures.includes(item)));
  assert.deepEqual(fixtures, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(createFixtureSeededSampling(8).stream("fixtures").sampleWithoutReplacement([], 0), []);
});

test("inclusive integer bounds and the upper 64-bit seed are supported", () => {
  const sampler = createFixtureSeededSampling((1n << 64n) - 1n);
  const stream = sampler.stream("upper-bound");
  assert.equal(stream.integer(7, 7), 7);
  for (let index = 0; index < 100; index++) {
    const value = stream.integer(-9, 12);
    assert.ok(value >= -9 && value <= 12);
  }
  assert.ok(Number.isSafeInteger(stream.integer(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)));
});

test("invalid seeds, stream names, integer bounds and impossible samples fail closed", () => {
  for (const seed of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1n << 64n, -1n, "42", null]) {
    assert.throws(() => createFixtureSeededSampling(seed), RangeError);
  }
  const sampler = createFixtureSeededSampling(1);
  for (const name of ["", "has space", "x".repeat(129), "é"]) {
    assert.throws(() => sampler.stream(name), RangeError);
  }
  const stream = sampler.stream("valid");
  for (const [minimum, maximum] of [[1, 0], [1.1, 3], [0, Number.MAX_SAFE_INTEGER + 1], [NaN, 4]]) {
    assert.throws(() => stream.integer(minimum, maximum), RangeError);
  }
  assert.throws(() => stream.sampleWithoutReplacement([], 1), RangeError);
  assert.throws(() => stream.sampleWithoutReplacement([1], -1), RangeError);
  assert.throws(() => stream.sampleWithoutReplacement([1], 1.5), RangeError);
  assert.throws(() => stream.sampleWithoutReplacement(null, 0), TypeError);
});
