import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-restore-edges-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { DELETION_MAX_RESTORE_MARKERS, canReleaseIsolatedRestore } = await import(
  pathToFileURL(path.join(output, "deletion-job.js"))
);

const maxUint64 = (1n << 64n) - 1n;
const ref = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function evidence(count, highWater = maxUint64) {
  const scope = { guildRef: ref(1), restoreRef: ref(2) };
  const restore = { ...scope, appliedCut: highWater - BigInt(count) };
  const fence = { ...scope, fenceRef: ref(3) };
  const markers = Array.from({ length: count }, (_, index) => ({
    sequence: restore.appliedCut + BigInt(index) + 1n,
    markerRef: ref(index + 4),
  }));
  const current = { ...fence, highWater, markers };
  const reconciliation = {
    ...fence,
    through: highWater,
    applied: markers.map((marker) => ({
      ...marker,
      contentHidden: true,
      assetsHidden: true,
      exportsHidden: true,
      referencesHidden: true,
    })),
    revocationsReapplied: true,
    currentAuthorityVerified: true,
    lineageVerified: true,
    receiptsVerified: true,
  };
  return { restore, fence, current, reconciliation };
}

function release({ restore, fence, current, reconciliation }) {
  return canReleaseIsolatedRestore(restore, fence, current, reconciliation);
}

test("accepts a complete bounded window and rejects one marker beyond the limit", () => {
  const bounded = evidence(DELETION_MAX_RESTORE_MARKERS);
  const oversize = evidence(DELETION_MAX_RESTORE_MARKERS + 1);
  for (const sample of [bounded, oversize]) {
    const { restore, current, reconciliation } = sample;
    assert.equal(current.markers.length, Number(current.highWater - restore.appliedCut));
    assert.equal(reconciliation.applied.length, current.markers.length);
    assert.equal(current.markers.at(-1).sequence, maxUint64);
    assert.equal(current.markers.at(-2).sequence, maxUint64 - 1n);
    assert.equal(current.markers[0].sequence, restore.appliedCut + 1n);
  }
  assert.equal(release(bounded), true);
  assert.equal(release(oversize), false);
});

test("rejects independent defects near the end of a full window", () => {
  const control = evidence(DELETION_MAX_RESTORE_MARKERS);
  assert.equal(release(control), true);
  const last = control.current.markers.length - 1;

  const gapMarkers = control.current.markers.map((marker, index) =>
    index === last - 1 ? { ...marker, sequence: marker.sequence + 1n } : marker,
  );
  const gapApplied = control.reconciliation.applied.map((entry, index) =>
    index === last - 1 ? { ...entry, sequence: entry.sequence + 1n } : entry,
  );
  assert.equal(
    release({
      ...control,
      current: { ...control.current, markers: gapMarkers },
      reconciliation: { ...control.reconciliation, applied: gapApplied },
    }),
    false,
  );

  const repeatedRef = control.current.markers[0].markerRef;
  const duplicateMarkers = control.current.markers.map((marker, index) =>
    index === last ? { ...marker, markerRef: repeatedRef } : marker,
  );
  const duplicateApplied = control.reconciliation.applied.map((entry, index) =>
    index === last ? { ...entry, markerRef: repeatedRef } : entry,
  );
  assert.equal(
    release({
      ...control,
      current: { ...control.current, markers: duplicateMarkers },
      reconciliation: { ...control.reconciliation, applied: duplicateApplied },
    }),
    false,
  );

  for (const flag of ["exportsHidden", "assetsHidden"]) {
    const applied = control.reconciliation.applied.map((entry, index) =>
      index === last ? { ...entry, [flag]: false } : entry,
    );
    assert.equal(
      release({ ...control, reconciliation: { ...control.reconciliation, applied } }),
      false,
    );
  }
  assert.equal(release(control), true);
});
