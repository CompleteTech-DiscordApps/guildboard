import assert from "node:assert/strict";
import { test } from "node:test";

import { auditOutlineDescriptions } from "./outline-description-gaps.mjs";

function snapshot(objects, revision = "1") {
  return { readAccess: true, guildId: "g", boardId: "b", lineageId: "l", revision, objects };
}

function item(id, kind = "image", description) {
  return { id, kind, name: "Same name", visible: true, contentRevision: "1", description };
}

const authored = { source: "authored", text: "Synthetic route across the park" };
const generated = { ...authored, source: "generated" };

test("coverage follows explicit provenance even when the words are identical", () => {
  const current = snapshot([
    item("a"), item("b", "freehand", null),
    item("c", "image", { ...authored, text: "" }),
    item("d", "freedraw", { ...generated, text: " \t\n\u00a0" }),
    item("e", "image", generated), item("f", "freehand", authored),
    { id: "note", visible: true, kind: "text" },
  ]);
  const result = auditOutlineDescriptions({ current });
  assert.deepEqual(result.findings.map(({ id, coverage }) => [id, coverage]), [
    ["a", "absent"], ["b", "absent"], ["c", "absent"], ["d", "whitespace-only"],
    ["e", "generated-fallback"], ["f", "authored-needs-review"],
  ]);
  assert.ok(result.findings.every(row => row.change === "initial" && !row.possiblyStale));
  assert.equal(result.omitted, 0);
});

test("reordered same-name objects match by ID across image replacement and ink edits", () => {
  const photo = item("photo", "image", authored);
  const ink = item("ink", "freehand", authored);
  const still = item("still", "image", authored);
  const previous = snapshot([photo, still, ink], "9007199254740992");
  const current = snapshot([
    { ...ink, contentRevision: "4" },
    { ...photo, name: "Renamed", contentRevision: "2" },
    { ...still, revision: "7" },
    { ...photo, id: "new", contentRevision: "5" },
  ], "9007199254740993");
  const before = structuredClone({ previous, current });
  const { findings } = auditOutlineDescriptions({ previous, current });
  assert.deepEqual(findings.map(row => [row.id, row.change, row.possiblyStale]), [
    ["ink", "content-only", true], ["photo", "content-only", true],
    ["still", "unchanged", false], ["new", "added", false],
  ]);
  assert.deepEqual({ previous, current }, before);
});

test("updated descriptions, provenance changes and empty alternatives stay distinct", () => {
  const previous = snapshot([
    item("a", "image", authored), item("b", "freehand", generated), item("c"),
  ]);
  const current = snapshot([
    { ...item("a", "image", { ...authored, text: "New route" }), contentRevision: "2" },
    item("b", "freehand", authored),
    { ...item("c"), contentRevision: "2" },
  ], "2");
  const { findings } = auditOutlineDescriptions({ previous, current });
  assert.deepEqual(findings.map(row => [row.change, row.coverage, row.possiblyStale]), [
    ["both", "authored-needs-review", false],
    ["description-only", "authored-needs-review", false],
    ["content-only", "absent", false],
  ]);
});

test("a provenance change alone cannot refresh retained words after a content edit", () => {
  const previous = snapshot([item("a", "image", generated), item("b", "freedraw", generated)]);
  const current = snapshot([
    { ...item("a", "image", authored), contentRevision: "2" },
    { ...item("b", "freedraw", generated), contentRevision: "2" },
  ], "2");
  const { findings, counts } = auditOutlineDescriptions({ previous, current });
  assert.deepEqual(findings.map(row => [row.coverage, row.possiblyStale]), [
    ["authored-needs-review", true], ["generated-fallback", true],
  ]);
  assert.equal(counts.possiblyStale, 2);
});

test("hidden and deleted rows do not contribute details, counts or comparison history", () => {
  const hidden = { visible: false, get id() { assert.fail("read hidden identity"); } };
  const deleted = { deleted: true, get description() { assert.fail("read tombstone"); } };
  const previous = snapshot([
    item("removed"), item("withdrawn"), hidden, deleted,
    { ...item("revealed", "image", authored), visible: false },
  ]);
  const current = snapshot([
    { ...item("withdrawn"), visible: false }, deleted, hidden,
    { ...item("revealed", "image", authored), contentRevision: "2" },
  ], "2");
  const result = auditOutlineDescriptions({ previous, current });
  assert.deepEqual(result.findings, [{
    id: "revealed", kind: "image", coverage: "authored-needs-review", change: "added", possiblyStale: false,
  }]);
  assert.equal(result.omitted, 0);
  assert.equal(result.counts.absent, 0);
  assert.deepEqual(auditOutlineDescriptions({ previous, current: snapshot([], "2") }).findings, []);
});

test("denied, mismatched and stale snapshots are refused before reading either outline", () => {
  let reads = 0;
  function guarded(revision, overrides) {
    return { ...snapshot([], revision), ...overrides, get objects() { reads++; return []; } };
  }
  for (const overrides of [
    { readAccess: false }, { readAccess: "true" }, { readAccess: undefined },
    { guildId: "other" }, { boardId: "other" }, { lineageId: "other" }, { boardId: "" },
  ]) {
    for (const pair of [
      { previous: guarded("1", overrides), current: guarded("2") },
      { previous: guarded("1"), current: guarded("2", overrides) },
    ]) assert.throws(() => auditOutlineDescriptions(pair), /unavailable/);
  }
  for (const revision of ["0", "1", "02", "18446744073709551616"]) {
    assert.throws(() => auditOutlineDescriptions({
      previous: guarded("1"), current: guarded(revision),
    }), /unavailable/);
  }
  assert.equal(reads, 0);
});

test("malformed evidence and ambiguous IDs fail without echoing input or partial results", () => {
  const valid = item("first");
  for (const bad of [
    null, valid, { ...valid, id: " " }, { ...valid, id: "x".repeat(129) },
    ...[
      { visible: undefined }, { visible: 1 }, { deleted: "false" }, { contentRevision: "01" },
      { contentRevision: undefined }, { description: { text: "private" } },
      { description: { source: "private", text: "private" } },
      { description: { ...authored, text: 1 } }, { description: { ...authored, text: "x".repeat(4097) } },
    ].map(fields => ({ ...item("second"), ...fields })),
  ]) {
    const malformed = snapshot([valid, bad]);
    for (const pair of [{ current: malformed }, { previous: malformed, current: snapshot([], "2") }]) {
      assert.throws(() => auditOutlineDescriptions(pair), { name: "TypeError", message: "Invalid outline" });
    }
  }
});

test("findings contain only bounded metadata and never inspect assets or geometry", () => {
  const current = snapshot([{
    ...item("one", "image", authored),
    get imageData() { assert.fail("read image data"); },
    get points() { assert.fail("read points"); },
    get name() { assert.fail("read display name"); },
  }]);
  assert.deepEqual(auditOutlineDescriptions({ current }), {
    findings: [{
      id: "one", kind: "image", coverage: "authored-needs-review", change: "initial", possiblyStale: false,
    }],
    omitted: 0,
    counts: { absent: 0, "whitespace-only": 0, "generated-fallback": 0, "authored-needs-review": 1, possiblyStale: 0 },
  });
});

test("detail limit preserves order, complete totals and validation beyond the cutoff", () => {
  const objects = Array.from({ length: 101 }, (_, i) => item(String(i), "image", authored));
  const previous = snapshot(objects);
  const current = snapshot([...objects.slice(0, 100), { ...objects[100], contentRevision: "2" }], "2");
  const result = auditOutlineDescriptions({ previous, current });
  assert.equal(result.findings.length, 100);
  assert.equal(result.findings.at(-1).id, "99");
  assert.equal(result.omitted, 1);
  assert.equal(result.counts["authored-needs-review"], 101);
  assert.equal(result.counts.possiblyStale, 1);
  current.objects.push(objects[0]);
  assert.throws(() => auditOutlineDescriptions({ current }), /Invalid outline/);
  const oversized = new Array(10_001);
  Object.defineProperty(oversized, 0, { get() { assert.fail("inspected oversized input"); } });
  assert.throws(() => auditOutlineDescriptions({ current: snapshot(oversized) }), /Invalid outline/);
});
