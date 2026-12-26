import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const out = mkdtempSync(path.join(os.tmpdir(), "gb-profile-"));
after(() => rmSync(out, { recursive: true, force: true }));
writeFileSync(path.join(out, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", out],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { LIMITS_V1, resourceProfileFor, evaluateBoardSize } = await import(
  pathToFileURL(path.join(out, "limits-profile.js"))
);
const { evaluateResourceAdmission } = await import(
  pathToFileURL(path.join(out, "resource-admission.js"))
);
const { consumeOperationToken } = await import(
  pathToFileURL(path.join(out, "operation-rate-limit.js"))
);
const unavailable = { ok: false, code: "DEPENDENCY_UNAVAILABLE" };

test("versioned decisions retain approved values and unavailable admission profiles fail closed", () => {
  assert.equal(LIMITS_V1.frameBytes, 256 * 1024);
  assert.equal(LIMITS_V1.commandBytes, 64 * 1024);
  assert.equal(LIMITS_V1.compoundChanges, 100);
  assert.equal(LIMITS_V1.boardElements, 10000);
  assert.equal(resourceProfileFor("elements"), undefined);
  assert.equal(resourceProfileFor("unknown"), undefined);
  const scope = { guildRef: "g", principalRef: "u", boardRef: "b", socketRef: null };
  assert.deepEqual(
    evaluateResourceAdmission(
      resourceProfileFor("elements"),
      { version: 1, resourceClass: "elements", profileRef: "v1", scope, amount: 1 },
      undefined,
    ),
    unavailable,
  );
});

test("board capacity accepts deletion and boundary, rejects growth beyond cap and bad counts", () => {
  assert.deepEqual(evaluateBoardSize(9999, 1), { ok: true });
  assert.deepEqual(evaluateBoardSize(10000, 1), { ok: false, code: "RATE_LIMITED" });
  assert.deepEqual(evaluateBoardSize(10000, -1), { ok: true });
  assert.deepEqual(evaluateBoardSize(10001, -1), { ok: true });
  assert.deepEqual(evaluateBoardSize(0, -1), unavailable);
  assert.deepEqual(evaluateBoardSize(NaN, 0), unavailable);
});

function store() {
  const states = new Map();
  let tail = Promise.resolve();
  return {
    states,
    transact(guild, user, update) {
      const run = tail.then(() => {
        const key = JSON.stringify([guild, user]);
        const result = update(states.get(key));
        if (result.state) states.set(key, result.state);
        return result.decision;
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}
test("shared bucket serializes concurrent sockets and isolates guild and user", async () => {
  const shared = store();
  const clock = () => 1000;
  const results = await Promise.all(
    Array.from({ length: 61 }, () => consumeOperationToken(shared, clock, "g", "u")),
  );
  assert.equal(results.filter((x) => x.ok).length, 60);
  assert.deepEqual(results[60], { ok: false, code: "RATE_LIMITED", retryAfterMs: 34 });
  assert.deepEqual(await consumeOperationToken(shared, () => 1034, "g", "u"), { ok: true });
  assert.deepEqual(await consumeOperationToken(shared, clock, "g2", "u"), { ok: true });
  assert.deepEqual(await consumeOperationToken(shared, clock, "g", "u2"), { ok: true });
});
test("bad scope, clock, store failure and clock regression fail closed", async () => {
  const shared = store();
  assert.deepEqual(await consumeOperationToken(shared, () => 5, "", "u"), unavailable);
  assert.equal(shared.states.size, 0);
  assert.deepEqual(await consumeOperationToken(shared, () => NaN, "g", "u"), unavailable);
  assert.deepEqual(
    await consumeOperationToken(
      {
        transact() {
          throw Error();
        },
      },
      () => 1,
      "g",
      "u",
    ),
    unavailable,
  );
  await consumeOperationToken(shared, () => 10, "g", "u");
  const before = structuredClone([...shared.states]);
  assert.deepEqual(await consumeOperationToken(shared, () => 9, "g", "u"), unavailable);
  assert.deepEqual([...shared.states], before);
  const key = JSON.stringify(["g", "u"]);
  const burstCapacity = LIMITS_V1.operationBurst * 1000;
  shared.states.set(key, { milliTokens: burstCapacity + 1, timestampMs: 10 });
  assert.deepEqual(await consumeOperationToken(shared, () => 10, "g", "u"), unavailable);
  assert.deepEqual(shared.states.get(key), {
    milliTokens: burstCapacity + 1,
    timestampMs: 10,
  });
  shared.states.set(key, { milliTokens: burstCapacity, timestampMs: 10 });
  assert.deepEqual(await consumeOperationToken(shared, () => 10, "g", "u"), { ok: true });
  assert.deepEqual(shared.states.get(key), {
    milliTokens: burstCapacity - 1000,
    timestampMs: 10,
  });
});

test("clock is read in serialized order even when overlapping calls execute in reverse", async () => {
  const pending = [];
  let state;
  let now = 0;
  const shared = {
    transact(_guild, _user, update) {
      return new Promise((resolve) =>
        pending.push(() => {
          const result = update(state);
          if (result.state) state = result.state;
          resolve(result.decision);
        }),
      );
    },
  };
  const first = consumeOperationToken(shared, () => now, "g", "u");
  now = 1;
  const second = consumeOperationToken(shared, () => now, "g", "u");
  pending[1]();
  now = 2;
  pending[0]();
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(state, { milliTokens: 58030, timestampMs: 2 });
});

test("confirmed miss starts full; depleted state and failed lookup do not reset it", async () => {
  const shared = store();
  assert.deepEqual(await consumeOperationToken(shared, () => 10, "g", "u"), { ok: true });
  assert.deepEqual(shared.states.get(JSON.stringify(["g", "u"])), {
    milliTokens: 59000,
    timestampMs: 10,
  });
  shared.states.set(JSON.stringify(["g", "u"]), { milliTokens: 0, timestampMs: 10 });
  assert.deepEqual(await consumeOperationToken(shared, () => 10, "g", "u"), {
    ok: false,
    code: "RATE_LIMITED",
    retryAfterMs: 34,
  });
  assert.deepEqual(shared.states.get(JSON.stringify(["g", "u"])), {
    milliTokens: 0,
    timestampMs: 10,
  });
  assert.deepEqual(
    await consumeOperationToken(
      {
        transact: async () => {
          throw Error();
        },
      },
      () => 10,
      "g",
      "u",
    ),
    unavailable,
  );
});
