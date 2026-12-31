import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewTextRange } from "./accessible-text-range-review.mjs";

const identity = Object.freeze({
  guildId: "guild-a", boardId: "board-a", lineageId: "lineage-a", actorUserId: "user-a",
  policyGeneration: "7", draftIdentity: "note-a-v2",
});
const current = Object.freeze({ ...identity, readAccess: true });
const unavailable = { ok: false, error: "UNAVAILABLE" };

function draft(text, anchor, focus) {
  return Object.freeze({ ...identity, text, anchor, focus });
}

test("keeps anchor and focus directed but reads a reversed selection in document order", () => {
  const source = draft("Xé👩‍💻Y", 7, 1);
  const result = reviewTextRange(source, current, 6);
  assert.deepEqual(result, {
    ok: true,
    direction: "backward",
    anchor: { offset: 7, line: 1, column: 4, lineContent: "text" },
    focus: { offset: 1, line: 1, column: 2, lineContent: "text" },
    selectedCodeUnits: 6,
    selectedGraphemes: 2,
    content: "text",
    excerpt: "é👩‍💻",
    truncated: false,
  });
  assert.deepEqual(reviewTextRange(draft(source.text, 1, 7), current, 6), {
    ...result, direction: "forward", anchor: result.focus, focus: result.anchor,
  });
  assert.deepEqual(source, draft("Xé👩‍💻Y", 7, 1));
});

test("counts logical lines across CRLF, empty rows and other hard breaks", () => {
  const text = "ab\r\n\n\tc\rd\u2028e\u2029";
  const review = reviewTextRange(draft(text, 1, 9), current, 8);
  assert.deepEqual(review.anchor, { offset: 1, line: 1, column: 2, lineContent: "text" });
  assert.deepEqual(review.focus, { offset: 9, line: 4, column: 2, lineContent: "text" });
  assert.equal(review.selectedCodeUnits, 8);
  assert.equal(review.selectedGraphemes, 7);
  assert.equal(review.excerpt, "b\r\n\n\tc\rd");
  const end = reviewTextRange(draft(text, text.length, 4), current);
  assert.deepEqual(end.anchor, { offset: 12, line: 6, column: 1, lineContent: "blank" });
  assert.deepEqual(end.focus, { offset: 4, line: 2, column: 1, lineContent: "blank" });
});

test("a caret selects nothing even on a blank or whitespace-only line", () => {
  for (const [text, offset, line, column, lineContent] of [
    ["", 0, 1, 1, "blank"],
    ["a\r\n", 3, 2, 1, "blank"],
    ["A\n\nB", 2, 2, 1, "blank"],
    ["\t \u00a0\n", 1, 1, 2, "whitespace-only"],
    ["  abc", 0, 1, 1, "text"],
    ["אב\tZ", 3, 1, 4, "text"],
  ]) {
    const point = { offset, line, column, lineContent };
    assert.deepEqual(reviewTextRange(draft(text, offset, offset), current, 8), {
      ok: true, direction: "collapsed", anchor: point, focus: point,
      selectedCodeUnits: 0, selectedGraphemes: 0, content: "caret",
      excerpt: null, truncated: false,
    });
  }
});

test("classifies the complete selection independently of the excerpt and surrounding line", () => {
  const text = "a \t\r\n\u00a0b";
  const spaces = reviewTextRange(draft(text, 1, 6), current, 3);
  assert.equal(spaces.content, "whitespace-only");
  assert.equal(spaces.anchor.lineContent, "text");
  assert.equal(spaces.focus.lineContent, "text");
  assert.equal(spaces.excerpt, " \t");
  assert.equal(spaces.truncated, true);
  const mixed = reviewTextRange(draft(text, 1, 7), current, 3);
  assert.equal(mixed.excerpt, spaces.excerpt);
  assert.equal(mixed.content, "text");
});

test("trims only at complete graphemes and keeps original combining marks and joined emoji", () => {
  const text = "Xe\u0301👩‍💻!Z";
  for (const [limit, expected] of [
    [1, ""], [2, "e\u0301"], [3, "e\u0301"], [6, "e\u0301"], [7, "e\u0301👩‍💻"], [8, "e\u0301👩‍💻!"],
  ]) {
    const result = reviewTextRange(draft(text, 9, 1), current, limit);
    assert.equal(result.anchor.column, 5);
    assert.equal(result.selectedGraphemes, 3);
    assert.equal(result.selectedCodeUnits, 8);
    assert.equal(result.excerpt, expected);
    assert.equal(result.truncated, limit < 8);
  }
});

test("rejects every interior endpoint of a single cluster without expanding the selection", () => {
  for (const cluster of ["e\u0301", "👩‍👩‍👧‍👦", "👍🏽", "🇳🇿", "\r\n"]) {
    const text = `A${cluster}B`;
    for (let offset = 2; offset < 1 + cluster.length; offset++) {
      for (const [anchor, focus] of [[offset, text.length], [0, offset], [offset, offset]]) {
        assert.deepEqual(reviewTextRange(draft(text, anchor, focus), current, 20),
          { ok: false, error: "INVALID_RANGE" });
      }
    }
  }
});

test("excerpts are opt-in plain text and cannot include unselected neighbors", () => {
  const source = draft("x<b>&</b>y", 1, 9);
  for (const limit of [undefined, 0]) {
    const result = reviewTextRange(source, current, limit);
    assert.equal(result.excerpt, null);
    assert.equal(result.truncated, false);
    assert.equal(result.selectedGraphemes, 8);
  }
  assert.equal(reviewTextRange(source, current, 256).excerpt, "<b>&</b>");
});

test("bounds long excerpts even when a single grapheme exceeds the budget", () => {
  const text = "a".repeat(100_000);
  const long = reviewTextRange(draft(text, text.length, 0), current, 256);
  assert.equal(long.selectedGraphemes, 100_000);
  assert.equal(long.anchor.column, 100_001);
  assert.equal(long.excerpt, "a".repeat(256));
  assert.equal(long.truncated, true);
  const cluster = "a" + "\u0301".repeat(300);
  const result = reviewTextRange(draft(cluster, 0, cluster.length), current, 256);
  assert.equal(result.selectedGraphemes, 1);
  assert.equal(result.excerpt, "");
  assert.equal(result.truncated, true);
});

test("rejects malformed drafts, offsets and budgets with content-free errors", () => {
  for (const text of [null, 1, ["x"], "\ud800", "x\udc00", "a".repeat(100_001)]) {
    assert.deepEqual(reviewTextRange(draft(text, 0, 0), current, 1), { ok: false, error: "INVALID_DRAFT" });
  }
  for (const offset of [undefined, null, -1, 5, 0.1, "2", NaN, Infinity]) {
    for (const source of [draft("note", 0, offset), draft("note", offset, 4)]) {
      assert.deepEqual(reviewTextRange(source, current, 4), { ok: false, error: "INVALID_RANGE" });
    }
  }
  for (const limit of [null, -1, 257, 0.1, "2", NaN, Infinity]) {
    assert.deepEqual(reviewTextRange(draft("note", 0, 4), current, limit),
      { ok: false, error: "INVALID_BUDGET" });
  }
});

test("refuses missing, stale or mismatched access before inspecting any protected fields", () => {
  const protectedDraft = Object.freeze({
    ...identity,
    get text() { assert.fail("read denied text"); },
    get anchor() { assert.fail("read denied anchor"); },
    get focus() { assert.fail("read denied focus"); },
  });
  for (const access of [null, undefined, {}, identity, Object.create(current),
    ...[false, "true", 1, null].map(readAccess => ({ ...current, readAccess })),
    ...Object.keys(identity).map(key => ({ ...current, [key]: "8" })),
  ]) {
    assert.deepEqual(reviewTextRange(protectedDraft, access, 10), unavailable);
  }
  for (const key of Object.keys(identity)) {
    for (const invalid of [undefined, null, " ", 1, "\ud800", "x".repeat(129)]) {
      const broken = { [key]: invalid };
      assert.deepEqual(reviewTextRange({ ...draft("note", 0, 4), ...broken }, { ...current, ...broken }, 4),
        unavailable);
    }
  }
});

for (const limit of [0, 5]) {
  test(`a user switch hides the selection on the same note and policy generation (budget ${limit})`, () => {
    const source = draft("draft", 0, 5);
    const next = { ...current, actorUserId: "user-b" };
    assert.equal(reviewTextRange(source, current, limit).selectedCodeUnits, 5);
    assert.deepEqual(reviewTextRange(source, next, limit), unavailable);
    const ownDraft = { ...draft("other", 0, 5), actorUserId: next.actorUserId };
    assert.equal(reviewTextRange(ownDraft, next, limit).excerpt, limit ? "other" : null);
  });
}

test("requires an actor on both the draft and the current snapshot", () => {
  const source = draft("draft", 0, 5);
  const missingOwner = { ...source };
  const missingReader = { ...current };
  delete missingOwner.actorUserId;
  delete missingReader.actorUserId;
  for (const limit of [0, 5]) {
    assert.deepEqual(reviewTextRange(missingOwner, current, limit), unavailable);
    assert.deepEqual(reviewTextRange(source, missingReader, limit), unavailable);
    assert.deepEqual(reviewTextRange(missingOwner, missingReader, limit), unavailable);
  }
});

test("a board switch, revocation or new draft version cannot replay a previous selection", () => {
  const old = draft("first note", 0, 5);
  const next = Object.freeze({ ...current, boardId: "board-b" });
  assert.equal(reviewTextRange(old, current, 5).excerpt, "first");
  assert.deepEqual(reviewTextRange(old, next, 5), unavailable);
  const second = Object.freeze({ ...draft("other note", 0, 5), boardId: next.boardId });
  assert.equal(reviewTextRange(second, next, 5).excerpt, "other");
  assert.deepEqual(reviewTextRange(second, { ...next, readAccess: false }, 5), unavailable);
  assert.deepEqual(reviewTextRange(old, { ...current, policyGeneration: "8" }, 5), unavailable);
  assert.deepEqual(reviewTextRange(old, { ...current, draftIdentity: "note-a-v3" }, 5), unavailable);
});

test("compares exact policy generations even above the safe integer range", () => {
  const source = { ...draft("note", 0, 4), policyGeneration: "9007199254740992" };
  const access = { ...current, policyGeneration: source.policyGeneration };
  assert.equal(reviewTextRange(source, access, 4).excerpt, "note");
  assert.deepEqual(reviewTextRange(source, { ...access, policyGeneration: "9007199254740993" }, 4),
    unavailable);
  for (const policyGeneration of ["07", "7 ", "-1", "1e2", "18446744073709551616"]) {
    assert.deepEqual(reviewTextRange({ ...source, policyGeneration }, { ...access, policyGeneration }, 4),
      unavailable);
  }
});
