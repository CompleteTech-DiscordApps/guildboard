import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticProbeWindowV1 } from "../../scripts/engineering/t11-synthetic-probe-window.mjs";

// Times are integer UTC epoch milliseconds; the end is exclusive.
const minute = 60_000;
const sample = (offset, outcome) => ({ minute: offset * minute, outcome });
const windowFor = (count) => ({
  start: 0,
  end: count * minute,
  schedule: Array.from({ length: count }, (_, index) => index * minute),
});

test("counts each scheduled minute, including failures and missing observations", () => {
  const input = windowFor(4);
  const observations = [sample(2, "failed"), sample(0, "good"), sample(3, "good")];
  const before = structuredClone({ input, observations });
  assert.deepEqual(evaluateSyntheticProbeWindowV1(input, observations), {
    scope: "synthetic",
    good: 2,
    failed: 1,
    missing: 1,
    denominator: 4,
    coverageComplete: false,
  });
  assert.deepEqual({ input, observations }, before);
  assert.deepEqual(
    evaluateSyntheticProbeWindowV1(windowFor(2), [sample(0, "failed"), sample(1, "good")]),
    {
      scope: "synthetic",
      good: 1,
      failed: 1,
      missing: 0,
      denominator: 2,
      coverageComplete: true,
    },
  );
});

test("empty observations and an empty window cannot claim complete coverage", () => {
  assert.deepEqual(evaluateSyntheticProbeWindowV1(windowFor(2), []), {
    scope: "synthetic",
    good: 0,
    failed: 0,
    missing: 2,
    denominator: 2,
    coverageComplete: false,
  });
  assert.deepEqual(evaluateSyntheticProbeWindowV1(windowFor(0), []), {
    scope: "synthetic",
    good: 0,
    failed: 0,
    missing: 0,
    denominator: 0,
    coverageComplete: false,
  });
});

test("a custom schedule iterator cannot hide a scheduled minute", () => {
  const input = windowFor(2);
  input.schedule[Symbol.iterator] = function* () {
    yield this[0];
  };
  assert.deepEqual(evaluateSyntheticProbeWindowV1(input, [sample(0, "good")]), {
    scope: "synthetic",
    good: 1,
    failed: 0,
    missing: 1,
    denominator: 2,
    coverageComplete: false,
  });
});

test("a custom observation iterator cannot hide an invalid outcome", () => {
  const observations = [sample(0, "good"), sample(1, "invalid")];
  observations[Symbol.iterator] = function* () {
    yield this[0];
  };
  assert.equal(evaluateSyntheticProbeWindowV1(windowFor(2), observations), undefined);
});

test("rejects proxy-wrapped arrays before reading their lengths", () => {
  const hideLength = { get: (target, key) => (key === "length" ? 1 : target[key]) };
  const observations = new Proxy([sample(0, "good"), sample(1, "invalid")], hideLength);
  assert.equal(evaluateSyntheticProbeWindowV1(windowFor(2), observations), undefined);

  const input = windowFor(1);
  input.schedule = new Proxy([0, 0], hideLength);
  assert.equal(evaluateSyntheticProbeWindowV1(input, []), undefined);

  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  assert.equal(evaluateSyntheticProbeWindowV1(windowFor(0), revoked.proxy), undefined);
  assert.equal(
    evaluateSyntheticProbeWindowV1({ ...windowFor(0), schedule: revoked.proxy }, []),
    undefined,
  );
});

test("rejects duplicate, contradictory, unsolicited, misaligned and invalid observations", () => {
  for (const observations of [
    [sample(0, "good"), sample(0, "good")],
    [sample(0, "good"), sample(0, "failed")],
    [sample(2, "good")],
    [sample(-1, "failed")],
    [{ minute: 1, outcome: "good" }],
    [sample(0, "unknown")],
    [{ minute: NaN, outcome: "good" }],
    [null],
    null,
  ])
    assert.equal(evaluateSyntheticProbeWindowV1(windowFor(2), observations), undefined);
});

test("rejects malformed windows, incomplete or duplicated schedules and unsafe arithmetic", () => {
  for (const input of [
    null,
    {},
    { ...windowFor(2), start: 1 },
    { ...windowFor(2), end: 1 },
    { ...windowFor(2), end: -minute },
    { ...windowFor(2), start: Infinity },
    { ...windowFor(2), end: Number.MAX_SAFE_INTEGER },
    { ...windowFor(2), schedule: [0] },
    { ...windowFor(2), schedule: [0, 0] },
    { ...windowFor(2), schedule: [0, 2 * minute] },
    { ...windowFor(2), schedule: [0, minute + 1] },
    { start: 0, end: 525_601 * minute, schedule: [] },
  ])
    assert.equal(evaluateSyntheticProbeWindowV1(input, []), undefined);
});

test("declared 30-day fixture exercises 216 versus 217 bad minutes", () => {
  const input = windowFor(43_200);
  for (const bad of [216, 217]) {
    const observations = input.schedule.map((time, index) => ({
      minute: time,
      outcome: index < bad ? "failed" : "good",
    }));
    const result = evaluateSyntheticProbeWindowV1(input, observations);
    assert.equal(result.denominator, 43_200);
    assert.equal(result.failed, bad);
    assert.equal(result.good, 43_200 - bad);
    assert.equal(result.coverageComplete, true);
    assert.equal(result.good * 1000 >= result.denominator * 995, bad === 216);
  }
});

for (const position of ["window", "observation"]) {
  const evaluate = (record) =>
    position === "window"
      ? evaluateSyntheticProbeWindowV1(record, [])
      : evaluateSyntheticProbeWindowV1(windowFor(1), [record]);

  test(`rejects a revoked ${position} proxy`, () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    assert.equal(evaluate(proxy), undefined);
  });

  test(`rejects a ${position} proxy that hides invalid data without invoking traps`, () => {
    const valid = position === "window" ? windowFor(1) : sample(0, "good");
    const invalid = position === "window" ? { ...valid, start: 1 } : sample(0, "invalid");
    let reads = 0;
    const proxy = new Proxy(invalid, {
      get(target, key) {
        reads++;
        return valid[key];
      },
      getOwnPropertyDescriptor(target, key) {
        reads++;
        return Object.getOwnPropertyDescriptor(valid, key);
      },
    });
    assert.equal(evaluate(proxy), undefined);
    assert.equal(reads, 0);
  });
}

for (const [name, select, key] of [
  ["window start", (input) => input, "start"],
  ["window end", (input) => input, "end"],
  ["schedule", (input) => input, "schedule"],
  ["scheduled minute", (input) => input.schedule, 0],
  ["observation", (_, observations) => observations, 0],
  ["minute", (_, observations) => observations[0], "minute"],
  ["outcome", (_, observations) => observations[0], "outcome"],
]) {
  test(`rejects a ${name} getter without letting it change a later outcome`, () => {
    const input = windowFor(2);
    const observations = [sample(0, "good"), sample(1, "invalid")];
    const target = select(input, observations);
    const value = target[key];
    Object.defineProperty(target, key, {
      get() {
        observations[1].outcome = "good";
        return value;
      },
    });
    assert.equal(evaluateSyntheticProbeWindowV1(input, observations), undefined);
    assert.equal(observations[1].outcome, "invalid");
  });

  test(`rejects inherited data for ${name}`, () => {
    const input = windowFor(1);
    const observations = [sample(0, "good")];
    const target = select(input, observations);
    Object.setPrototypeOf(target, { [key]: target[key] });
    delete target[key];
    assert.equal(evaluateSyntheticProbeWindowV1(input, observations), undefined);
  });
}
