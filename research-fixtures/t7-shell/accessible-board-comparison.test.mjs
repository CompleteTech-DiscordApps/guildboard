import assert from "node:assert/strict";
import test from "node:test";
import {
  changeGuild,
  createBoardComparison,
  getBoardComparisonView,
  markEntry,
  refreshEntries,
  removeEntry,
  returnToOrigin,
  reviewSelection,
} from "./accessible-board-comparison.mjs";

const entry = (guildId, boardId, overrides = {}) => ({
  guildId,
  boardId,
  title: "Workshop",
  summary: "Planning board",
  details: { owner: "Ari", updated: "2026-12-30" },
  ...overrides,
});

function fixture(overrides = {}) {
  return createBoardComparison({
    guildId: "guild-a",
    entries: [entry("guild-a", "one"), entry("guild-a", "two", { title: "Workshop — 2" })],
    originChoice: "board-choice",
    canWrite: false,
    ...overrides,
  });
}

test("duplicate titles use caller-visible summaries and supported fields to distinguish entries", () => {
  const model = fixture({
    entries: [
      entry("guild-a", "one", { details: { owner: "Ari", updated: "today" } }),
      entry("guild-a", "two", { details: { owner: "Bo", updated: "yesterday" } }),
    ],
  });
  const view = getBoardComparisonView(model);
  assert.deepEqual(view.entries.map((item) => item.title), ["Workshop", "Workshop"]);
  assert.equal(view.entries[0].identity, JSON.stringify(["guild-a", "one"]));
  assert.deepEqual(view.entries[0].details, { owner: "Ari", updated: "today" });
  assert.equal(view.ambiguous, false);
  assert.equal(view.canWrite, false);
  assert.equal(view.writeControls, false);
});

test("identical available details explicitly report ambiguity; absent optional fields stay absent", () => {
  const model = fixture({
    entries: [
      entry("guild-a", "one", { details: { owner: "Ari" } }),
      entry("guild-a", "two", { details: { owner: "Ari" } }),
    ],
  });
  markEntry(model, JSON.stringify(["guild-a", "one"]));
  markEntry(model, JSON.stringify(["guild-a", "two"]));
  const view = getBoardComparisonView(model);
  assert.equal(view.ambiguous, true);
  assert.match(view.ambiguityMessage, /identical/);
  assert.deepEqual(view.entries[0].details, { owner: "Ari" });
  assert.equal(Object.hasOwn(view.entries[0].details, "updated"), false);
});

test("special characters remain literal caller data", () => {
  const text = `Board <script>alert("x")</script> & "quoted"`;
  const model = fixture({ entries: [entry("guild-a", "one", { title: text, summary: `A&B < > ' "` })] });
  const view = getBoardComparisonView(model);
  assert.equal(view.entries[0].title, text);
  assert.equal(view.entries[0].summary, `A&B < > ' "`);
});

test("selection follows scoped identities through sorting", () => {
  const model = fixture({
    entries: [entry("guild-a", "zulu", { title: "Zulu" }), entry("guild-a", "alpha", { title: "Alpha" })],
  });
  const scopedA = JSON.stringify(["guild-a", "zulu"]);
  const scopedB = JSON.stringify(["guild-a", "alpha"]);
  markEntry(model, scopedA);
  markEntry(model, scopedB);
  const sorted = getBoardComparisonView(model, { sortBy: "title" });
  assert.deepEqual(sorted.entries.map((item) => item.identity), [scopedB, scopedA]);
  assert.deepEqual(sorted.selected, [scopedA, scopedB]);
});

test("same local ID in another guild is a fresh scoped identity", () => {
  const model = fixture({ entries: [entry("guild-a", "same", { details: { owner: "Private A" } })] });
  const oldIdentity = JSON.stringify(["guild-a", "same"]);
  markEntry(model, oldIdentity);
  const view = changeGuild(model, "guild-b", [entry("guild-b", "same", { details: { owner: "Visible B" } })]);
  assert.deepEqual(view.selected, []);
  assert.equal(view.activeIdentity, null);
  assert.equal(view.entries[0].identity, JSON.stringify(["guild-b", "same"]));
  assert.deepEqual(view.entries[0].details, { owner: "Visible B" });
  assert.equal(view.entries.some((item) => JSON.stringify(item.details).includes("Private A")), false);
});

test("review can be entered by keyboard and returns focus to the originating choice", () => {
  const model = fixture();
  markEntry(model, JSON.stringify(["guild-a", "one"]), { key: "Enter" });
  markEntry(model, JSON.stringify(["guild-a", "two"]), { key: " " });
  const review = reviewSelection(model, { key: "Enter" });
  assert.equal(review.view.reviewing, true);
  assert.equal(review.view.focusTarget, "comparison-review-heading");
  const returned = returnToOrigin(model, { key: "Escape" });
  assert.equal(returned.focusTarget, "board-choice");
  assert.equal(returned.reviewing, false);
});

test("refresh clears unavailable details and stale selections and safely handles active removal", () => {
  const model = fixture();
  const removedKey = JSON.stringify(["guild-a", "one"]);
  markEntry(model, removedKey);
  markEntry(model, JSON.stringify(["guild-a", "two"]));
  model.activeIdentity = removedKey;
  const view = refreshEntries(model, [entry("guild-a", "two", { details: undefined })]);
  assert.deepEqual(view.selected, [JSON.stringify(["guild-a", "two"])]);
  assert.equal(view.activeIdentity, null);
  assert.deepEqual(view.entries[0].details, {});
  assert.equal(view.focusTarget, "comparison-list");
  assert.equal(view.reviewing, false);
});

test("guild change clears prior details and references even when local IDs collide", () => {
  const model = fixture({ entries: [entry("guild-a", "same", { details: { owner: "Private A" } })] });
  const oldIdentity = JSON.stringify(["guild-a", "same"]);
  markEntry(model, oldIdentity);
  const view = changeGuild(model, "guild-b", [entry("guild-b", "same", { details: { owner: "Visible B" } })]);
  assert.deepEqual(view.selected, []);
  assert.equal(view.activeIdentity, null);
  assert.equal(view.entries[0].identity, JSON.stringify(["guild-b", "same"]));
  assert.deepEqual(view.entries[0].details, { owner: "Visible B" });
  assert.equal(view.entries.some((item) => JSON.stringify(item.details).includes("Private A")), false);
});

test("viewer cannot use a comparison action to create write controls", () => {
  const model = fixture({ canWrite: false });
  const view = getBoardComparisonView(model);
  assert.equal(view.canWrite, false);
  assert.equal(view.writeControls, false);
  assert.equal(Object.hasOwn(view, "create"), false);
  assert.equal(Object.hasOwn(view, "save"), false);
});

test("malformed entries, unsupported keys and excess selections fail closed", () => {
  assert.throws(() => fixture({ entries: [entry("guild-x", "foreign")] }), /current guild/);
  assert.throws(() => fixture({ entries: [entry("guild-a", "one"), entry("guild-a", "one")] }), /unique/);
  const model = fixture();
  assert.throws(() => markEntry(model, JSON.stringify(["guild-a", "one"]), { key: "x" }), /Enter or Space/);
  markEntry(model, JSON.stringify(["guild-a", "one"]));
  markEntry(model, JSON.stringify(["guild-a", "two"]));
  refreshEntries(model, [
    entry("guild-a", "one"),
    entry("guild-a", "two", { title: "Workshop — 2" }),
    entry("guild-a", "three", { title: "Workshop — 3" }),
  ]);
  assert.throws(() => markEntry(model, JSON.stringify(["guild-a", "three"])), /two entries/);
});

test("removeEntry clears active and selected references without retaining removed details", () => {
  const model = fixture();
  const key = JSON.stringify(["guild-a", "one"]);
  markEntry(model, key);
  model.activeIdentity = key;
  const view = removeEntry(model, key);
  assert.equal(view.entries.length, 1);
  assert.deepEqual(view.selected, []);
  assert.equal(view.activeIdentity, null);
  assert.equal(view.focusTarget, "comparison-list");
});
