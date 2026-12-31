import test from "node:test";
import assert from "node:assert/strict";
import { recoverClipboardText } from "./clipboard-text.mjs";

function offering(types, entries = {}) {
  const reads = [];
  return {
    reads,
    types,
    getData(type) {
      reads.push(type);
      if (!(type in entries)) throw new Error("unreadable flavor");
      return entries[type];
    },
  };
}

const budget = { maxBytes: 100, maxLines: 20 };

test("reads only literal plain text from mixed formats, ignoring unreadable alternatives", () => {
  const offer = offering(["text/html", "text/uri-list", "text/plain", "Files"], {
    "text/plain": "  <b>literal</b>\t\r\nnext  ",
  });

  const result = recoverClipboardText(offer, budget);

  assert.deepEqual(offer.reads, ["text/plain"]);
  assert.deepEqual(result, {
    status: "ready",
    draft: { text: "  <b>literal</b>\t\nnext  " },
    bytes: 24,
    lines: 2,
  });
});

test("distinguishes an unavailable flavor and an empty plain-text value", () => {
  const absent = offering(["text/html"], { "text/html": "unreadable" });
  assert.deepEqual(recoverClipboardText(absent, budget), { status: "unavailable" });
  assert.deepEqual(absent.reads, []);

  const empty = offering(["text/plain"], { "text/plain": "" });
  assert.deepEqual(recoverClipboardText(empty, budget), { status: "empty" });
  assert.deepEqual(empty.reads, ["text/plain"]);
});

test("normalizes CR, LF, and CRLF while preserving Unicode grapheme sequences and whitespace", () => {
  const source = "  e\u0301\r😀\r\n👩‍👩‍👧‍👦  \n";
  const result = recoverClipboardText(offering(["text/plain"], { "text/plain": source }), budget);
  assert.equal(result.status, "ready");
  assert.equal(result.draft.text, "  e\u0301\n😀\n👩‍👩‍👧‍👦  \n");
  assert.equal(result.lines, 4);
  assert.equal(result.bytes, new TextEncoder().encode(result.draft.text).length);
});

test("accepts exact normalized UTF-8 byte and line ceilings", () => {
  const offer = offering(["text/plain"], { "text/plain": "😀\r\nx" });
  assert.deepEqual(recoverClipboardText(offer, { maxBytes: 6, maxLines: 2 }), {
    status: "ready", draft: { text: "😀\nx" }, bytes: 6, lines: 2,
  });
});

test("reports byte and line over-budget separately without returning a partial draft", () => {
  const offer = offering(["text/plain"], { "text/plain": "a\r\nb" });
  assert.deepEqual(recoverClipboardText(offer, { maxBytes: 2, maxLines: 2 }), {
    status: "over-budget", limit: "bytes",
  });
  assert.deepEqual(recoverClipboardText(offer, { maxBytes: 4, maxLines: 1 }), {
    status: "over-budget", limit: "lines",
  });
});

test("returns a detached draft only after all checks pass", () => {
  const original = { text: "source", selection: { start: 2 } };
  const result = recoverClipboardText(
    offering(["text/plain"], { "text/plain": "paste" }),
    budget,
  );
  assert.equal(result.status, "ready");
  assert.notEqual(result.draft, original);
  assert.deepEqual(result.draft, { text: "paste" });
  assert.equal(Object.hasOwn(result, "partialDraft"), false);
});

test("rejects lone high and low surrogates as malformed", () => {
  for (const text of ["x\ud800", "\udc00y"]) {
    assert.deepEqual(recoverClipboardText(
      offering(["text/plain"], { "text/plain": text }), budget,
    ), { status: "malformed", reason: "invalid-unicode" });
  }
});

test("reports invalid offers, non-text values, and read failures as malformed", () => {
  assert.deepEqual(recoverClipboardText(null, budget), {
    status: "malformed", reason: "invalid-offer",
  });
  assert.deepEqual(recoverClipboardText(offering(["text/plain"], { "text/plain": 3 }), budget), {
    status: "malformed", reason: "not-text",
  });
  const throws = { types: ["text/plain"], getData() { throw new Error("no data"); } };
  assert.deepEqual(recoverClipboardText(throws, budget), {
    status: "malformed", reason: "read-failed",
  });
});

test("rejects invalid byte or line ceilings", () => {
  const offer = offering(["text/plain"], { "text/plain": "a" });
  for (const limits of [undefined, {}, { maxBytes: -1, maxLines: 2 },
    { maxBytes: 2, maxLines: 1.5 }]) {
    assert.deepEqual(recoverClipboardText(offer, limits), {
      status: "malformed", reason: "invalid-limits",
    });
  }
});
