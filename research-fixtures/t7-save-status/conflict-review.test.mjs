import assert from "node:assert/strict";
import { test } from "node:test";
import { createConflictReview, conflictReviewMarkup } from "./conflict-review.mjs";

const initial = () => createConflictReview({
  accepted: "accepted-v1",
  lineageId: "lineage-a",
  revision: "4",
  draft: "retained draft",
});

test("a confirmed conflict presents the draft and accepted value separately without saving", () => {
  const review = initial();

  assert.equal(review.confirmedConflict(), true);
  assert.equal(review.view().phase, "conflict-review");
  assert.equal(review.view().outcome, "confirmed-conflict");
  assert.equal(review.view().dialogOpen, true);
  assert.equal(review.view().draft, "retained draft");
  assert.equal(review.view().accepted, "accepted-v1");
  assert.notEqual(review.view().draft, review.view().accepted);
  assert.equal(review.view().revision, "4");

  const markup = conflictReviewMarkup(review.view());
  assert.match(markup, /Retained draft/);
  assert.match(markup, /Current accepted value/);
  assert.match(markup, /retained draft/);
  assert.match(markup, /accepted-v1/);
  assert.doesNotMatch(markup, /saved/i);
  assert.equal(review.view().outcome, "confirmed-conflict");
});

test("Escape cancels review and restores focus without choosing or resubmitting", () => {
  const review = initial();
  review.confirmedConflict();
  const before = review.view();

  assert.equal(review.keydown({ key: "Escape" }), true);
  assert.equal(review.view().dialogOpen, false);
  assert.equal(review.view().phase, "draft");
  assert.equal(review.view().draft, before.draft);
  assert.equal(review.view().accepted, before.accepted);
  assert.equal(review.view().outcome, null);
  assert.equal(review.view().focusTarget, "conflict-review-trigger");
  assert.equal(review.confirmationToken(), null);
});

test("Enter and Space do not activate either conflict choice", () => {
  const review = initial();
  review.confirmedConflict();
  const token = review.confirmationToken();

  assert.equal(review.keydown({ key: "Enter" }), false);
  assert.equal(review.keydown({ key: " " }), false);
  assert.equal(review.view().dialogOpen, true);
  assert.equal(review.view().draft, "retained draft");
  assert.equal(review.view().outcome, "confirmed-conflict");
  assert.equal(review.confirmationToken(), token);
});

test("return-to-edit keeps the retained draft and discard requires a current deliberate token", () => {
  const editReview = initial();
  editReview.confirmedConflict();
  const editToken = editReview.confirmationToken();
  assert.equal(editReview.returnToEditing(editToken), true);
  assert.equal(editReview.view().phase, "draft");
  assert.equal(editReview.view().dialogOpen, false);
  assert.equal(editReview.view().draft, "retained draft");
  assert.equal(editReview.view().outcome, null);
  assert.equal(editReview.view().focusTarget, "draft-editor");

  const discardReview = initial();
  discardReview.confirmedConflict();
  const token = discardReview.confirmationToken();
  assert.equal(discardReview.discardDraft(token), true);
  assert.equal(discardReview.view().phase, "ready");
  assert.equal(discardReview.view().dialogOpen, false);
  assert.equal(discardReview.view().draft, null);
  assert.equal(discardReview.view().outcome, "discarded");
  assert.equal(discardReview.view().focusTarget, "conflict-review-trigger");
  assert.equal(discardReview.discardDraft(token), false);
});

test("an unknown outcome remains unresolved and never becomes a confirmed conflict", () => {
  const review = initial();
  assert.equal(review.unknownOutcome(), true);

  assert.equal(review.view().phase, "unknown");
  assert.equal(review.view().outcome, "unresolved");
  assert.equal(review.view().dialogOpen, false);
  assert.equal(review.view().accepted, "accepted-v1");
  assert.equal(review.view().draft, "retained draft");
  assert.equal(review.confirmationToken(), null);
  assert.equal(review.view().phase, "unknown");
});

test("a newer accepted value during review invalidates the stale confirmation token", () => {
  const review = initial();
  review.confirmedConflict();
  const stale = review.confirmationToken();

  assert.equal(review.updateAccepted({ accepted: "accepted-v2", lineageId: "lineage-a", revision: "5" }), true);
  assert.equal(review.view().accepted, "accepted-v2");
  assert.equal(review.view().revision, "5");
  assert.notEqual(review.confirmationToken(), stale);
  assert.equal(review.discardDraft(stale), false);
  assert.equal(review.returnToEditing(stale), false);
  assert.equal(review.view().draft, "retained draft");
  assert.equal(review.view().dialogOpen, true);
});

test("read withdrawal hides protected values and makes an open confirmation inert", () => {
  const review = initial();
  review.confirmedConflict();
  const stale = review.confirmationToken();

  review.withdrawRead();
  assert.equal(review.view().dialogOpen, false);
  assert.equal(review.view().accepted, null);
  assert.equal(review.view().draft, null);
  assert.equal(review.view().phase, "unavailable");
  assert.equal(review.discardDraft(stale), false);
  assert.equal(review.returnToEditing(stale), false);
});

test("a lineage change withdraws stale review content and invalidates confirmation", () => {
  const review = initial();
  review.confirmedConflict();
  const stale = review.confirmationToken();

  assert.equal(review.changeLineage({ lineageId: "lineage-b", accepted: "new-lineage-value", revision: "0" }), true);
  assert.equal(review.view().lineageId, "lineage-b");
  assert.equal(review.view().accepted, "new-lineage-value");
  assert.equal(review.view().revision, "0");
  assert.notEqual(review.confirmationToken(), stale);
  assert.equal(review.discardDraft(stale), false);
  assert.equal(review.returnToEditing(stale), false);
  assert.equal(review.view().draft, "retained draft");
  assert.equal(review.view().phase, "lineage-changed");
  assert.equal(review.view().outcome, "unresolved");
  assert.equal(review.view().focusTarget, "save-status");
  assert.equal(review.view().dialogOpen, false);
});

