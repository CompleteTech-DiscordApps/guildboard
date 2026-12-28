import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const out = mkdtempSync(path.join(os.tmpdir(), "gb-refills-"));
after(() => rmSync(out, { recursive: true, force: true }));
writeFileSync(path.join(out, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", out],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { consumeOperationToken } = await import(
  pathToFileURL(path.join(out, "operation-rate-limit.js"))
);

const key = (guild, user) => JSON.stringify([guild, user]);

function serializedStore(initial) {
  const states = new Map(initial);
  const proposals = [];
  let tail = Promise.resolve();
  return {
    states,
    proposals,
    transact(guild, user, update) {
      const run = tail.then(() => {
        const bucket = key(guild, user);
        const result = update(structuredClone(states.get(bucket)));
        proposals.push({ bucket, result: structuredClone(result) });
        if (result.state !== undefined) states.set(bucket, structuredClone(result.state));
        return result.decision;
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}

const initialTime = 1000;
const primary = key("guild", "user");
const second = key("guild", "other");
const allowed = { ok: true };
const denied = (retryAfterMs) => ({ ok: false, code: "RATE_LIMITED", retryAfterMs });

test("fractional refill survives repeated denials and matches sparse successful polling", async () => {
  const initial = { milliTokens: 0, timestampMs: initialTime };
  const other = { milliTokens: 400, timestampMs: initialTime };
  const frequent = serializedStore([
    [primary, initial],
    [second, other],
  ]);
  const sparse = serializedStore([[primary, initial]]);
  let now = initialTime;
  const clock = () => now;
  const cases = [
    [33, denied(1), initial],
    [34, allowed, { milliTokens: 20, timestampMs: initialTime + 34 }],
    [66, denied(1), { milliTokens: 20, timestampMs: initialTime + 34 }],
    [67, allowed, { milliTokens: 10, timestampMs: initialTime + 67 }],
    [99, denied(1), { milliTokens: 10, timestampMs: initialTime + 67 }],
    [100, allowed, { milliTokens: 0, timestampMs: initialTime + 100 }],
  ];
  for (const [offset, decision, state] of cases) {
    now = initialTime + offset;
    const before = structuredClone([...frequent.states]);
    assert.deepEqual(await consumeOperationToken(frequent, clock, "guild", "user"), decision);
    assert.deepEqual(frequent.proposals.at(-1), {
      bucket: primary,
      result: decision.ok ? { state, decision } : { decision },
    });
    assert.deepEqual(frequent.states.get(primary), state);
    assert.deepEqual(frequent.states.get(second), other);
    if (!decision.ok) assert.deepEqual([...frequent.states], before);
    if (decision.ok) {
      assert.deepEqual(await consumeOperationToken(sparse, clock, "guild", "user"), allowed);
      assert.deepEqual(sparse.proposals.at(-1), { bucket: primary, result: { state, decision } });
      assert.deepEqual(sparse.states.get(primary), state);
    }
  }
  assert.equal(frequent.proposals.length, 6);
  assert.equal(sparse.proposals.length, 3);
});

test("long idle saturates safely near the maximum safe timestamp and isolates another bucket", async () => {
  const other = { milliTokens: 1234, timestampMs: 1000 };
  const store = serializedStore([
    [primary, { milliTokens: 0, timestampMs: 1000 }],
    [second, other],
  ]);
  const now = Number.MAX_SAFE_INTEGER - 1;
  assert.deepEqual(await consumeOperationToken(store, () => now, "guild", "user"), allowed);
  const state = { milliTokens: 59000, timestampMs: now };
  assert.deepEqual(store.proposals, [{ bucket: primary, result: { state, decision: allowed } }]);
  assert.deepEqual(store.states.get(primary), state);
  assert.deepEqual(store.states.get(second), other);
  assert.deepEqual(await consumeOperationToken(store, () => now, "guild", "other"), allowed);
  assert.deepEqual(store.states.get(second), state);
  assert.deepEqual(store.states.get(primary), state);
  assert.deepEqual(store.proposals[1], { bucket: second, result: { state, decision: allowed } });
});
