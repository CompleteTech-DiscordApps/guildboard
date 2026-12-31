import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraftComparison, researchScope } from "./accessible-draft-comparison.mjs";

const note = (text, x) => ({ text, x });

test("the fixture is scoped as prerequisite research, not progress on blocked #239", () => {
  assert.equal(researchScope.purpose, "offline prerequisite research");
  assert.deepEqual(researchScope.issues, ["GB-T7.S1 (#229)", "GB-T7.S0 (#228)"]);
  assert.match(researchScope.excludes, /readiness progress for GB-T7\.02\.01\.T1 \(#239\)/);
});

test("an unchanged note has no differences or navigation targets", () => {
  const comparison = createDraftComparison({
    original: note("Planning", 20),
    current: note("Planning", 20),
    local: note("Planning", 20),
  });

  assert.equal(comparison.snapshot().differenceCount, 0);
  assert.equal(comparison.snapshot().announcement, "No differences.");
  assert.equal(comparison.nextDifference(), "No differences to navigate.");
  assert.deepEqual(comparison.snapshot().fields.map(({ status }) => status), ["unchanged", "unchanged"]);
});

test("separate local and remote edits are identified and navigated by name", () => {
  const comparison = createDraftComparison({
    original: note("Planning", 20),
    current: note("Planning", 31),
    local: note("Revised plan", 20),
  });

  const snapshot = comparison.snapshot();
  assert.equal(snapshot.differenceCount, 2);
  assert.deepEqual(snapshot.fields.map(({ status }) => status), ["local-change", "remote-change"]);
  assert.equal(snapshot.fields[0].label, "Note text");
  assert.equal(snapshot.fields[1].label, "Horizontal position");
  assert.equal(comparison.previousDifference(), "Difference 2 of 2: Horizontal position, remote change.");
  assert.equal(comparison.nextDifference(), "Difference 1 of 2: Note text, local change.");
  assert.equal(comparison.nextDifference(), "Difference 2 of 2: Horizontal position, remote change.");
  assert.equal(comparison.nextDifference(), "Difference 1 of 2: Note text, local change.");
  assert.equal(comparison.previousDifference(), "Difference 2 of 2: Horizontal position, remote change.");
  assert.doesNotMatch(snapshot.announcement, /Planning|Revised plan|31/);
});

test("identical concurrent changes and conflicting position changes are distinct", () => {
  const identical = createDraftComparison({
    original: note("Planning", 20),
    current: note("Agreed", 20),
    local: note("Agreed", 20),
  });
  assert.equal(identical.snapshot().fields[0].status, "identical-concurrent-change");
  assert.equal(identical.snapshot().differenceCount, 1);

  const conflict = createDraftComparison({
    original: note("Planning", 20),
    current: note("Planning", 35),
    local: note("Planning", 42),
  });
  assert.equal(conflict.snapshot().fields[1].status, "conflict");
  assert.equal(conflict.nextDifference(), "Difference 1 of 1: Horizontal position, conflict.");
});

test("empty text remains a comparable value", () => {
  const comparison = createDraftComparison({
    original: note("Planning", 20),
    current: note("Planning", 20),
    local: note("", 20),
  });
  const text = comparison.snapshot().fields[0];
  assert.equal(text.status, "local-change");
  assert.equal(text.local, "");
  assert.equal(comparison.nextDifference(), "Difference 1 of 1: Note text, local change.");
});

test("a disappearing target withdraws its comparison and navigation", () => {
  const comparison = createDraftComparison({
    original: note("Planning", 20),
    current: note("Updated", 20),
    local: note("My edit", 20),
  });
  assert.equal(comparison.snapshot().differenceCount, 1);

  comparison.setTargetAvailable(false);
  assert.deepEqual(comparison.snapshot(), {
    available: false,
    fields: [],
    differenceCount: 0,
    announcement: "Comparison unavailable.",
  });
  assert.equal(comparison.nextDifference(), "Comparison unavailable.");
});

test("lost read access immediately removes all comparison data", () => {
  const comparison = createDraftComparison({
    original: note("Private original", 20),
    current: note("Private accepted", 31),
    local: note("Private draft", 42),
  });
  assert.equal(comparison.snapshot().fields.length, 2);

  comparison.setReadAccess(false);
  const withdrawn = comparison.snapshot();
  assert.deepEqual(withdrawn, {
    available: false,
    fields: [],
    differenceCount: 0,
    announcement: "Comparison unavailable.",
  });
  assert.equal(comparison.nextDifference(), "Comparison unavailable.");
  assert.doesNotMatch(JSON.stringify(withdrawn), /Private original|Private accepted|Private draft/);
});
