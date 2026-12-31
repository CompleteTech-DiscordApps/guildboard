import test from "node:test";
import assert from "node:assert/strict";
import { replayTextCallbackSequence } from "./canvas-text-callback-replay.mjs";

const draft = (text, selectionStart, selectionEnd) => ({ text, selectionStart, selectionEnd });
const step = (selectionStart, selectionEnd, replacement) => ({ selectionStart, selectionEnd, replacement });

test("replays repeated insert and delete cycles with duplicate and coalesced callbacks", () => {
  const initialDraft = draft("aa", 1, 1);
  const replacements = [step(1, 1, "a"), step(1, 2, ""), step(1, 1, "a"), step(1, 2, "")];
  const snapshots = [draft("aaa", 2, 2), draft("aaa", 2, 2), draft("aa", 1, 1), draft("aa", 1, 1)];

  const result = replayTextCallbackSequence({ initialDraft, replacements, snapshots, finalDraft: draft("aa", 1, 1) });

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches.map(match => match.prefixes), [[1, 3], [1, 3], [2, 4], [2, 4]]);
  assert.deepEqual(result.finalPrefixes, [4]);
});

test("retains repeated-text prefix ambiguity until a later observation resolves it", () => {
  const result = replayTextCallbackSequence({
    initialDraft: draft("a", 1, 1),
    replacements: [step(1, 1, "a"), step(1, 2, "a"), step(1, 2, "")],
    snapshots: [draft("aa", 2, 2), draft("a", 1, 1)],
    finalDraft: draft("a", 1, 1),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches[0].prefixes, [1, 2]);
  assert.deepEqual(result.matches[1].prefixes, [3]);
  assert.deepEqual(result.finalPrefixes, [3]);
});

test("preserves reverse selection direction while replacing the ordered range", () => {
  const result = replayTextCallbackSequence({
    initialDraft: draft("abcdef", 5, 2),
    replacements: [step(5, 2, "X")],
    snapshots: [draft("abXf", 3, 3)],
    finalDraft: draft("abXf", 3, 3),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.prefixStates[1], draft("abXf", 3, 3));
});

test("matches emoji replacements using UTF-16 caret offsets", () => {
  const result = replayTextCallbackSequence({
    initialDraft: draft("A😀B", 1, 3),
    replacements: [step(1, 3, "🙂")],
    snapshots: [draft("A🙂B", 3, 3)],
    finalDraft: draft("A🙂B", 3, 3),
  });

  assert.equal(result.ok, true);
  assert.equal(result.prefixStates[1].selectionStart, 3);
});

test("allows a skipped callback when a later legal prefix is observed", () => {
  const result = replayTextCallbackSequence({
    initialDraft: draft("", 0, 0),
    replacements: [step(0, 0, "a"), step(1, 1, "b"), step(2, 2, "c")],
    snapshots: [draft("ab", 2, 2), draft("abc", 3, 3)],
    finalDraft: draft("abc", 3, 3),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches.map(match => match.prefixes), [[2], [3]]);
});

test("rejects an impossible caret even when the text matches", () => {
  const result = replayTextCallbackSequence({
    initialDraft: draft("a", 1, 1),
    replacements: [step(1, 1, "b")],
    snapshots: [draft("ab", 1, 1)],
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "UNMATCHED_CALLBACK");
  assert.equal(result.callbackIndex, 0);
});

test("rejects an unmatched final draft", () => {
  const result = replayTextCallbackSequence({
    initialDraft: draft("a", 1, 1),
    replacements: [step(1, 1, "b")],
    snapshots: [draft("ab", 2, 2)],
    finalDraft: draft("ax", 2, 2),
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "UNMATCHED_FINAL_DRAFT");
});

test("bounds trace length and ambiguity state count", () => {
  assert.equal(replayTextCallbackSequence({
    initialDraft: draft("", 0, 0), replacements: [step(0, 0, "a")],
    snapshots: [draft("a", 1, 1)], maxTraceLength: 1,
  }).error, "TRACE_TOO_LONG");

  const ambiguous = replayTextCallbackSequence({
    initialDraft: draft("a", 0, 0), replacements: [step(0, 0, "a"), step(0, 1, "a")],
    snapshots: [draft("aa", 1, 1)], maxStates: 1,
  });
  assert.equal(ambiguous.error, "STATE_LIMIT");
});
