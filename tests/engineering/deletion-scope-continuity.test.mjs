import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-deletion-scope-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { decideDeletionJobStart, decideDeletionJobTransition } = await import(
  pathToFileURL(path.join(output, "deletion-job.js"))
);

const ref = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scopes = [
  { kind: "guild", target: { guildRef: ref(1) } },
  { kind: "guild", target: { guildRef: ref(2) } },
  { kind: "subject", target: { guildRef: ref(1), subjectRef: ref(3) } },
  { kind: "subject", target: { guildRef: ref(1), subjectRef: ref(4) } },
  { kind: "subject", target: { guildRef: ref(2), subjectRef: ref(3) } },
];
const authority = (scope, action) => ({ current: true, scope, action });
const forbidden = { ok: false, code: "FORBIDDEN" };
const precondition = { ok: false, code: "PRECONDITION_FAILED" };
const proof = (action, job, scope) =>
  action === "finish-live"
    ? {
        action,
        jobId: job.jobId,
        scope,
        liveReferencesReconciled: true,
        liveCopiesRemovedOrUnderApprovedIsolation: true,
      }
    : {
        action,
        jobId: job.jobId,
        scope,
        requiredCopiesReconciled: true,
        remainingExceptionsExpiredOrHaveApprovedDisposition: true,
      };

test("interleaved guild and subject jobs retain their scope through completion", () => {
  const jobs = scopes.map((scope, i) => ({
    version: 1,
    jobId: ref(10 + i),
    ...scope,
    phase: "fenced",
  }));
  const snapshots = [];
  const remember = (job) => {
    const snapshot = structuredClone(job);
    Object.freeze(job.target);
    Object.freeze(job);
    snapshots.push([job, snapshot]);
    return job;
  };
  const intact = () => {
    for (const [job, snapshot] of snapshots) assert.deepEqual(job, snapshot);
  };
  const states = jobs.map((job, i) => {
    remember(job);
    for (const [j, other] of scopes.entries()) {
      if (i === j) continue;
      assert.deepEqual(decideDeletionJobStart(job, authority(other, "start")), forbidden);
      intact();
    }
    const result = decideDeletionJobStart(job, authority(scopes[i], "start"));
    assert.deepEqual(result, { ok: true, job });
    return remember(result.job);
  });

  // Each round advances every job before any job enters the next phase.
  for (const [action, phase, failure] of [
    ["propagate", "propagating", undefined],
    ["interrupt", "propagating", "propagation-interrupted"],
    ["retry", "propagating", undefined],
    ["finish-live", "live_complete", undefined],
    ["finish", "complete", undefined],
  ]) {
    for (const [i, state] of states.entries()) {
      const scope = scopes[i];
      const completion = action === "finish-live" || action === "finish";
      const transition = completion ? proof(action, state, scope) : { action };
      for (const [j, other] of scopes.entries()) {
        if (i === j) continue;
        assert.deepEqual(
          decideDeletionJobTransition(state, authority(other, "advance"), transition),
          forbidden,
        );
        if (completion) {
          assert.deepEqual(
            decideDeletionJobTransition(state, authority(scope, "advance"), {
              ...transition,
              scope: other,
            }),
            precondition,
          );
          assert.deepEqual(
            decideDeletionJobTransition(state, authority(scope, "advance"), {
              ...transition,
              jobId: jobs[j].jobId,
            }),
            precondition,
          );
        }
        intact();
      }
      const result = decideDeletionJobTransition(state, authority(scope, "advance"), transition);
      const expected = { ...jobs[i], phase };
      if (failure) expected.failure = failure;
      assert.deepEqual(result, { ok: true, job: expected });
      states[i] = remember(result.job);
      intact();
    }
  }
});
