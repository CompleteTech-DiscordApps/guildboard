import assert from "node:assert/strict";
import { test } from "node:test";
import { verify, ZONES } from "../../scripts/engineering/clock-portability.mjs";

function sample(zone, override = {}) {
  return {
    status: 0,
    stdout: JSON.stringify({
      start: "2026-03-08T06:59:59.500Z",
      end: "2026-03-08T07:00:01.000Z",
      count: 2,
      events: [
        ["transition", "2026-03-08T07:00:00.000Z"],
        ["after", "2026-03-08T07:00:00.500Z"],
      ],
      ids: ["id-1", "2", "clock_3"],
      local: { hour: zone.hour, minute: zone.minute, offset: zone.offset },
      ...override,
    }),
    stderr: "",
  };
}

function passingLauncher() {
  return (_command, args, options) => {
    if (args[0] === "--test") return { status: 0, stdout: "", stderr: "" };
    return sample(ZONES.find(({ name }) => name === options.env.TZ));
  };
}

test("runs the existing clock and ID suite and compares seeded samples in each host zone", () => {
  const calls = [];
  const result = verify({
    launcher(command, args, options) {
      calls.push({ command, args, zone: options.env.TZ, timeout: options.timeout });
      return passingLauncher()(command, args, options);
    },
  });

  assert.deepEqual(result.zones, ZONES.map(({ name }) => name));
  assert.equal(calls.length, ZONES.length * 2);
  assert.deepEqual(calls.map(({ zone }) => zone), ZONES.flatMap(({ name }) => [name, name]));
  assert.ok(calls.every(({ timeout }) => timeout === 60_000));
  assert.ok(calls.every(({ args }) => args[0] === "--test" || args[1] === "--sample"));
});

test("rejects a zone whose process local clock does not match its requested zone", () => {
  let sampleIndex = 0;
  assert.throws(
    () =>
      verify({
        launcher(_command, args, options) {
          if (args[0] === "--test") return { status: 0, stdout: "", stderr: "" };
          const zone = ZONES.find(({ name }) => name === options.env.TZ);
          sampleIndex++;
          if (sampleIndex === 2) {
            return sample(zone, { local: { hour: 7, minute: 30, offset: 0 } });
          }
          return sample(zone);
        },
      }),
    /local time did not match America\/New_York/,
  );
});

test("reports a missing clock and ID suite from the child launcher", () => {
  assert.throws(
    () =>
      verify({
        suitePath: "/missing/t12-test-clock-ids.test.mjs",
        launcher(_command, args) {
          if (args[0] === "--test") return { status: 1, stdout: "", stderr: "suite not found" };
          return sample(ZONES[0]);
        },
      }),
    /child failed for UTC: suite not found/,
  );
});

test("reports a failed child suite and does not continue to sample it", () => {
  let calls = 0;
  assert.throws(
    () =>
      verify({
        launcher() {
          calls++;
          return { status: 1, stdout: "", stderr: "suite failed" };
        },
      }),
    /child failed for UTC: suite failed/,
  );
  assert.equal(calls, 1);
});

test("rejects divergent UTC or timer samples across zones", () => {
  let sampleIndex = 0;
  assert.throws(
    () =>
      verify({
        launcher(_command, args, options) {
          if (args[0] === "--test") return { status: 0, stdout: "", stderr: "" };
          sampleIndex++;
          const zone = ZONES.find(({ name }) => name === options.env.TZ);
          const events =
            sampleIndex === 2 ? [["after", "2026-03-08T07:00:00.500Z"]] : undefined;
          return sample(zone, events === undefined ? {} : { events });
        },
      }),
    /deterministic samples diverged in America\/New_York/,
  );
});
