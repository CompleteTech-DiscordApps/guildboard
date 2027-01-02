import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestClock, createTestIdSource } from "../../tests/support/index.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = fileURLToPath(import.meta.url);
const SUITE = path.join(ROOT, "tests/engineering/t12-test-clock-ids.test.mjs");
const TIMEOUT_MS = 60_000;

export const ZONES = Object.freeze([
  Object.freeze({ name: "UTC", hour: 7, minute: 30, offset: 0 }),
  Object.freeze({ name: "America/New_York", hour: 3, minute: 30, offset: 240 }),
  Object.freeze({ name: "Asia/Kathmandu", hour: 13, minute: 15, offset: -345 }),
]);

function fixtureSample() {
  const clock = createTestClock({ initialTime: "2026-03-08T06:59:59.500Z" });
  const ids = createTestIdSource({ seed: 20260308, namespace: "clock-portability" });
  const events = [];
  clock.setTimeout(() => events.push(["transition", clock.nowIso()]), 500);
  clock.setTimeout(() => events.push(["after", clock.nowIso()]), 1_000);
  const start = clock.nowIso();
  const count = clock.advanceBy(1_500);
  const local = new Date("2026-03-08T07:30:00.000Z");

  return {
    start,
    end: clock.nowIso(),
    count,
    events,
    ids: [ids.nextUuid(), ids.nextDecimalId(), ids.nextPrefixed("clock")],
    local: {
      hour: local.getHours(),
      minute: local.getMinutes(),
      offset: local.getTimezoneOffset(),
    },
  };
}

function invoke(launcher, args, zone, cwd) {
  const result = launcher(process.execPath, args, {
    cwd,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, TZ: zone },
  });
  if (result.error) {
    throw new Error(`clock-portability: child could not start for ${zone}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? "").trim();
    throw new Error(`clock-portability: child failed for ${zone}${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

export function verify({ launcher = spawnSync, cwd = ROOT, suitePath = SUITE, scriptPath = SCRIPT } = {}) {
  let baseline;
  for (const zone of ZONES) {
    invoke(launcher, ["--test", suitePath], zone.name, cwd);
    const result = invoke(launcher, [scriptPath, "--sample"], zone.name, cwd);
    let sample;
    try {
      sample = JSON.parse(String(result.stdout).trim());
    } catch {
      throw new Error(`clock-portability: invalid sample from ${zone.name}`);
    }

    if (
      sample.local?.hour !== zone.hour ||
      sample.local?.minute !== zone.minute ||
      sample.local?.offset !== zone.offset
    ) {
      throw new Error(`clock-portability: local time did not match ${zone.name}`);
    }

    const portable = {
      start: sample.start,
      end: sample.end,
      count: sample.count,
      events: sample.events,
      ids: sample.ids,
    };
    if (baseline === undefined) baseline = portable;
    else if (JSON.stringify(portable) !== JSON.stringify(baseline)) {
      throw new Error(`clock-portability: deterministic samples diverged in ${zone.name}`);
    }
  }
  return { zones: ZONES.map(({ name }) => name), sample: baseline };
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT) {
  if (process.argv[2] === "--sample") {
    process.stdout.write(`${JSON.stringify(fixtureSample())}\n`);
  } else {
    try {
      const result = verify();
      process.stdout.write(`Clock portability passed in ${result.zones.join(", ")}\n`);
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}
