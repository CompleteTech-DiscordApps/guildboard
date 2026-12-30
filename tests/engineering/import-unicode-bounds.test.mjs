import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IMPORT_CONTENT_LIMITS,
  IMPORT_CONTENT_VERSION,
  parseImportContent,
} from "../../packages/canvas/src/import-content.ts";

const entry = (text) => ({ kind: "text", text });
const envelope = (entries) => JSON.stringify({ version: IMPORT_CONTENT_VERSION, entries });
const accepted = (entries) => ({
  ok: true,
  content: { version: IMPORT_CONTENT_VERSION, entries },
});
const tooLarge = { ok: false, code: "PAYLOAD_TOO_LARGE" };

// Encode each non-ASCII UTF-16 code unit, including both halves of a surrogate pair.
const escapeUnicode = (json) =>
  json.replace(/[\u0080-\uFFFF]/g, (character) =>
    Array.from(
      { length: character.length },
      (_, index) => `\\u${character.charCodeAt(index).toString(16).padStart(4, "0")}`,
    ).join(""),
  );

test("decoded text limit is in UTF-16 units for literal and escaped Unicode", () => {
  const sequence = "😀e\u0301";
  const maximum = sequence.repeat(IMPORT_CONTENT_LIMITS.textCodeUnits / sequence.length);
  const over = maximum + "a";
  assert.equal(maximum.length, IMPORT_CONTENT_LIMITS.textCodeUnits);
  assert.equal(over.length, IMPORT_CONTENT_LIMITS.textCodeUnits + 1);

  for (const text of [maximum, over]) {
    const entries = [entry(text)];
    const literal = envelope(entries);
    const escaped = escapeUnicode(literal);
    assert.notEqual(literal, escaped);
    assert.ok(escaped.includes("\\ud83d\\ude00"));
    assert.deepEqual(JSON.parse(literal), JSON.parse(escaped));
    assert.ok(Buffer.byteLength(literal, "utf8") < IMPORT_CONTENT_LIMITS.encodedBytes);
    assert.ok(Buffer.byteLength(escaped, "utf8") < IMPORT_CONTENT_LIMITS.encodedBytes);
    const expected = text === maximum ? accepted(entries) : tooLarge;
    assert.deepEqual(parseImportContent(literal), expected);
    assert.deepEqual(parseImportContent(escaped), expected);
  }
});

test("mixed-width serialized envelopes obey the exact UTF-8 byte limit", () => {
  const text = "aé😀e\u0301".repeat(600);
  const entries = Array.from({ length: 9 }, () => entry(text));
  assert.ok(text.length <= IMPORT_CONTENT_LIMITS.textCodeUnits);
  const base = envelope(entries);
  const remaining = IMPORT_CONTENT_LIMITS.encodedBytes - Buffer.byteLength(base, "utf8");
  assert.ok(remaining > 0);
  const exact = base + " ".repeat(remaining);
  const over = exact + " ";
  assert.equal(Buffer.byteLength(exact, "utf8"), IMPORT_CONTENT_LIMITS.encodedBytes);
  assert.equal(Buffer.byteLength(over, "utf8"), IMPORT_CONTENT_LIMITS.encodedBytes + 1);
  assert.ok(over.length < IMPORT_CONTENT_LIMITS.encodedBytes);
  assert.deepEqual(parseImportContent(exact), accepted(entries));
  assert.deepEqual(parseImportContent(over), tooLarge);
});

test("a final oversized entry returns no partial projection and later imports are independent", () => {
  const valid = [entry("First 😀"), entry("e\u0301 stays decomposed")];
  const oversized = "😀e\u0301".repeat(IMPORT_CONTENT_LIMITS.textCodeUnits / 4) + "x";
  const batch = envelope([...valid, entry(oversized)]);
  assert.equal(oversized.length, IMPORT_CONTENT_LIMITS.textCodeUnits + 1);
  assert.ok(Buffer.byteLength(batch, "utf8") < IMPORT_CONTENT_LIMITS.encodedBytes);
  assert.deepEqual(parseImportContent(batch), tooLarge);
  assert.deepEqual(parseImportContent(envelope(valid)), accepted(valid));
});
