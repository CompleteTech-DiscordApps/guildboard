import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createBucketCommitUncertaintyPort } from "../support/bucket-commit-uncertainty.mjs";

const out = mkdtempSync(path.join(os.tmpdir(), "gb-bucket-uncertainty-"));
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

const unavailable = { ok: false, code: "DEPENDENCY_UNAVAILABLE" };
const allowed = { ok: true };
const limited = { ok: false, code: "RATE_LIMITED", retryAfterMs: 34 };
const key = (guildRef, userRef) => JSON.stringify([guildRef, userRef]);
const clock = () => 1000;

test("failures before update and after proposal leave the persisted bucket unchanged", async () => {
  for (const phase of ["before-update", "after-proposal"]) {
    const port = createBucketCommitUncertaintyPort();
    const initial = { milliTokens: 1000, timestampMs: 1000 };
    port.seed("guild", "user", initial);
    port.failNext(phase);

    assert.deepEqual(await consumeOperationToken(port, clock, "guild", "user"), unavailable);
    assert.deepEqual(port.readState("guild", "user"), initial);

    // A retry can still spend the one persisted token after a rolled-back proposal.
    assert.deepEqual(await consumeOperationToken(port, clock, "guild", "user"), allowed);
    assert.deepEqual(port.readState("guild", "user"), { milliTokens: 0, timestampMs: 1000 });
  }
});

test("persisted debit with lost decision remains debited and a different user is isolated", async () => {
  const port = createBucketCommitUncertaintyPort();
  port.seed("guild", "user", { milliTokens: 1000, timestampMs: 1000 });
  port.failNext("after-persist");

  assert.deepEqual(await consumeOperationToken(port, clock, "guild", "user"), unavailable);
  assert.deepEqual(port.readState("guild", "user"), { milliTokens: 0, timestampMs: 1000 });
  assert.deepEqual(await consumeOperationToken(port, clock, "guild", "user"), limited);
  assert.deepEqual(port.readState("guild", "user"), { milliTokens: 0, timestampMs: 1000 });

  assert.deepEqual(await consumeOperationToken(port, clock, "guild", "other-user"), allowed);
  assert.deepEqual(port.readState("guild", "other-user"), { milliTokens: 59000, timestampMs: 1000 });
});

test("a queued request runs after an uncertain persisted debit without refunding it", async () => {
  const port = createBucketCommitUncertaintyPort();
  port.seed("guild", "user", { milliTokens: 1000, timestampMs: 1000 });
  const gate = port.failNext("after-persist", { pause: true });

  const uncertain = consumeOperationToken(port, clock, "guild", "user");
  await gate.paused;
  const queued = consumeOperationToken(port, clock, "guild", "user");
  assert.equal(port.events.filter((event) => event.type === "enqueued").length, 2);
  assert.equal(port.events.filter((event) => event.type === "started").length, 1);
  gate.release();

  assert.deepEqual(await uncertain, unavailable);
  assert.deepEqual(await queued, limited);
  assert.deepEqual(port.readState("guild", "user"), { milliTokens: 0, timestampMs: 1000 });
  assert.deepEqual(
    port.events.filter((event) => event.type === "started").map((event) => event.key),
    [key("guild", "user"), key("guild", "user")],
  );
});
