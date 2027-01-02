import assert from "node:assert/strict";
import { test } from "node:test";
import { createSettingsReview } from "./settings-review.mjs";

const scope = { boardId: "board-sample", guildId: "guild-sample" };
const settings = () => [
  { id: "theme", label: "Canvas theme", current: "light", choices: ["light", "dark"], editable: true },
  { id: "grid", label: "Grid display", current: "shown", choices: ["shown", "hidden"], editable: true },
  { id: "role-hint", label: "Role hint", current: "reader", choices: ["reader", "editor"], editable: false },
];

test("no changes leave immediately and read-only settings cannot be edited", () => {
  const review = createSettingsReview(scope, settings());
  assert.equal(review.change("role-hint", "editor"), false);
  assert.deepEqual(review.requestLeave("close"), { allowed: true, destination: "close" });
  assert.deepEqual(review.getSnapshot().changes, []);
});

test("reverting one choice removes it from the change summary", () => {
  const review = createSettingsReview(scope, settings());
  review.change("theme", "dark");
  assert.deepEqual(review.getSnapshot().changes, [
    { id: "theme", label: "Canvas theme", from: "light", to: "dark" },
  ]);
  review.change("theme", "light");
  assert.deepEqual(review.getSnapshot().changes, []);
  assert.deepEqual(review.requestLeave("close"), { allowed: true, destination: "close" });
});

test("external updates refresh baselines while preserving a valid local draft", () => {
  const review = createSettingsReview(scope, settings());
  review.change("theme", "dark");
  review.update(scope, [
    { ...settings()[0], current: "system", choices: ["light", "dark", "system"] },
    ...settings().slice(1),
  ]);
  assert.deepEqual(review.getSnapshot().changes, [
    { id: "theme", label: "Canvas theme", from: "system", to: "dark" },
  ]);
  review.update(scope, [
    { ...settings()[0], current: "dark", choices: ["light", "dark", "system"] },
    ...settings().slice(1),
  ]);
  assert.deepEqual(review.getSnapshot().changes, []);
});

test("disappearing controls are removed and focus moves to a surviving control", () => {
  const review = createSettingsReview(scope, settings());
  review.focus("grid");
  review.change("grid", "hidden");
  review.update(scope, [settings()[0], settings()[2]]);
  assert.deepEqual(review.getSnapshot().changes, []);
  assert.equal(review.getSnapshot().focusedId, "theme");
});

test("cancelled navigation supports keep editing or discard and return to the control", () => {
  const review = createSettingsReview(scope, settings());
  review.focus("theme");
  review.change("theme", "dark");
  assert.deepEqual(review.requestLeave("navigate-away"), {
    allowed: false,
    destination: "navigate-away",
    changes: [{ id: "theme", label: "Canvas theme", from: "light", to: "dark" }],
  });
  assert.equal(review.keepEditing(), "theme");
  assert.equal(review.getSnapshot().pendingDestination, null);
  review.change("theme", "light");
  review.change("theme", "dark");
  review.requestLeave("navigate-away");
  assert.deepEqual(review.discardAndLeave(), { allowed: true, destination: "navigate-away" });
  assert.deepEqual(review.getSnapshot().changes, []);
});

test("withdrawn values disappear immediately and cannot survive a scope change", () => {
  const review = createSettingsReview(scope, settings());
  review.change("theme", "dark");
  review.update(scope, [
    { ...settings()[0], choices: ["light"] },
    ...settings().slice(1),
  ]);
  assert.deepEqual(review.getSnapshot().changes, []);
  assert.equal(review.getSnapshot().values.theme, "light");
  review.change("theme", "light");
  review.update({ boardId: "other-board", guildId: "guild-sample" }, settings());
  assert.deepEqual(review.getSnapshot().changes, []);
  assert.deepEqual(review.getSnapshot().values, { theme: "light", grid: "shown", "role-hint": "reader" });
});

test("read-only reopening uses current visible values and starts without stale drafts", () => {
  const review = createSettingsReview(scope, settings());
  review.change("theme", "dark");
  review.update(scope, settings().map((item) => ({ ...item, editable: false })));
  assert.deepEqual(review.getSnapshot().changes, []);
  assert.equal(review.getSnapshot().values.theme, "light");
  assert.equal(review.change("theme", "dark"), false);
});
