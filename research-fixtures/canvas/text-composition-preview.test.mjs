import test from "node:test";
import assert from "node:assert/strict";
import {
  beginTextComposition,
  observeTextComposition,
} from "./text-composition-preview.mjs";

const draft = (text, selectionStart, selectionEnd, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

const observe = (session, currentDraft, draftIdentity, type, text, focused = true, maxLength = 64) =>
  observeTextComposition(session, {
    type,
    text,
    focused,
    draftIdentity,
  }, currentDraft, maxLength);

test("multiple provisional updates always replace the original selected range", () => {
  const source = draft("hello world", 6, 11, { id: "label-1" });
  const identity = { id: "label-1", revision: 4 };
  const begun = beginTextComposition(source, identity);
  const first = observe(begun.session, source, identity, "update", "draft");
  const second = observe(first.session, source, identity, "update", "preview");

  assert.equal(first.draft.text, "hello draft");
  assert.equal(second.draft.text, "hello preview");
  assert.deepEqual(second.draft, draft("hello preview", 13, 13, { id: "label-1" }));
  assert.deepEqual(source, draft("hello world", 6, 11, { id: "label-1" }));
  assert.equal(second.session.baseDraft.text, "hello world");
});

test("completion commits one replacement and a duplicate completion is ignored", () => {
  const source = draft("say hello", 4, 9);
  const identity = "draft-A@3";
  const begun = beginTextComposition(source, identity);
  const completed = observe(begun.session, source, identity, "end", "hi");
  const duplicate = observe(completed.session, completed.draft, identity, "end", "again");

  assert.equal(completed.status, "committed");
  assert.equal(completed.draft.text, "say hi");
  assert.equal(completed.draft.selectionStart, 6);
  assert.equal(duplicate.status, "committed");
  assert.equal(duplicate.ignored, true);
  assert.equal(duplicate.draft, completed.draft);
});

test("an empty replacement deletes the original selection", () => {
  const source = draft("abcdef", 1, 4);
  const identity = "draft-B@1";
  const result = observe(beginTextComposition(source, identity).session, source, identity, "end", "");

  assert.equal(result.status, "committed");
  assert.equal(result.draft.text, "aef");
  assert.deepEqual([result.draft.selectionStart, result.draft.selectionEnd], [1, 1]);
});

test("an update at a surrogate boundary is refused without changing the preview", () => {
  const source = draft("A😀B", 2, 3);
  const identity = "draft-C@1";
  const begun = beginTextComposition(source, identity);
  const result = observe(begun.session, source, identity, "update", "X");

  assert.equal(result.ok, false);
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.equal(result.status, "active");
  assert.equal(result.draft.text, source.text);
  assert.deepEqual([result.draft.selectionStart, result.draft.selectionEnd], [2, 3]);
});

test("an over-limit update can be corrected and committed", () => {
  const source = draft("abcd", 1, 3);
  const identity = "draft-D@1";
  const begun = beginTextComposition(source, identity);
  const tooLong = observe(begun.session, source, identity, "update", "lengthy", true, 7);
  const corrected = observe(tooLong.session, source, identity, "update", "xyz", true, 7);
  const completed = observe(corrected.session, source, identity, "end", "xyz", true, 7);

  assert.equal(tooLong.error, "DRAFT_TOO_LONG");
  assert.equal(tooLong.status, "active");
  assert.equal(tooLong.draft.text, "abcd");
  assert.equal(corrected.draft.text, "axyzd");
  assert.equal(completed.status, "committed");
  assert.equal(completed.draft.text, "axyzd");
});

test("cancellation restores the original selected range", () => {
  const source = draft("choose this", 7, 11);
  const identity = "draft-E@1";
  const begun = beginTextComposition(source, identity);
  const updated = observe(begun.session, source, identity, "update", "that");
  const cancelled = observe(updated.session, source, identity, "cancel", undefined);

  assert.equal(updated.draft.text, "choose that");
  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(cancelled.draft, source);
  assert.notEqual(cancelled.draft, source);
});

test("late observations after focus moves are discarded and cannot commit", () => {
  const source = draft("hello world", 6, 11);
  const identity = "draft-F@1";
  const begun = beginTextComposition(source, identity);
  const blurred = observe(begun.session, source, identity, "update", "lost", false);
  const late = observe(blurred.session, source, identity, "end", "late");

  assert.equal(blurred.status, "discarded");
  assert.equal(blurred.draft, source);
  assert.equal(late.ignored, true);
  assert.equal(late.draft, source);
  assert.equal(source.text, "hello world");
});

test("a changed draft identity discards the session without overwriting the new draft", () => {
  const source = draft("hello world", 6, 11);
  const changed = draft("hello newer", 6, 12);
  const identity = "draft-G@1";
  const begun = beginTextComposition(source, identity);
  const result = observe(begun.session, changed, "draft-G@2", "end", "late");

  assert.equal(result.status, "discarded");
  assert.equal(result.draft, changed);
  assert.equal(result.ignored, true);
});

test("a concurrent change under the same identity cannot be overwritten", () => {
  const source = draft("hello world", 6, 11);
  const concurrent = draft("hello there", 6, 11);
  const identity = "draft-H@1";
  const begun = beginTextComposition(source, identity);
  const result = observe(begun.session, concurrent, identity, "end", "preview");

  assert.equal(result.status, "discarded");
  assert.equal(result.draft, concurrent);
  assert.equal(result.ignored, true);
  assert.equal(concurrent.text, "hello there");
});

test("observations are applied as supplied and unknown event kinds do nothing", () => {
  const source = draft("hello world", 6, 11);
  const identity = "draft-I@1";
  const begun = beginTextComposition(source, identity);
  const result = observe(begun.session, source, identity, "start-again", "ignored");

  assert.equal(result.ok, false);
  assert.equal(result.error, "INVALID_OBSERVATION");
  assert.equal(result.status, "active");
  assert.equal(result.draft.text, "hello world");
});
