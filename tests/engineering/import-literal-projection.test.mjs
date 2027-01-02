import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createImportTextNode,
  IMPORT_CONTENT_VERSION,
  parseImportContent,
} from "../../packages/canvas/src/import-content.ts";

const approvedUrl = "https://docs.example/board/guide";
const approvedUrls = new Set([approvedUrl]);
const entry = (kind, text, metadata = {}) => ({ kind, text, ...metadata });
const envelope = (entries) => JSON.stringify({ version: IMPORT_CONTENT_VERSION, entries });

function recordingDocument() {
  const calls = [];
  return {
    calls,
    createTextNode(text) {
      calls.push(text);
      return { data: text };
    },
  };
}

function projectAccepted(result, document) {
  if (!result.ok) return [];
  return result.content.entries.map((item) => createImportTextNode(document, item));
}

test("mixed imports project complete ordered labels as literal text nodes", () => {
  const entries = [
    entry("text", "Repeated label"),
    entry("link", "Repeated label", { url: approvedUrl }),
    entry("asset", "Map label", { assetId: "asset_opaque_A7" }),
    entry("text", "First line\nSecond line\nThird line"),
    entry("asset", "Map label", { assetId: "asset_opaque_B9" }),
    entry("text", "東京 — café 🗺️ e\u0301"),
    entry("text", '<img src=x onerror="alert(1)"> & {braces} [brackets]'),
  ];
  const parsed = parseImportContent(envelope(entries), { approvedUrls });
  assert.deepEqual(parsed, {
    ok: true,
    content: { version: IMPORT_CONTENT_VERSION, entries },
  });

  const document = recordingDocument();
  const nodes = projectAccepted(parsed, document);
  const expectedLabels = [
    "Repeated label",
    "Repeated label",
    "Map label",
    "First line\nSecond line\nThird line",
    "Map label",
    "東京 — café 🗺️ e\u0301",
    '<img src=x onerror="alert(1)"> & {braces} [brackets]',
  ];
  assert.deepEqual(document.calls, expectedLabels);
  assert.deepEqual(nodes, expectedLabels.map((data) => ({ data })));
  assert.notEqual(entries[1].url, entries[1].text);
  assert.notEqual(entries[2].assetId, entries[2].text);
  assert.notEqual(entries[4].assetId, entries[4].text);
});

test("an invalid batch prevents projection of its otherwise valid prefix", () => {
  const validPrefix = [
    entry("text", "Would have projected"),
    entry("link", "Approved label", { url: approvedUrl }),
  ];
  const malformedBatch = envelope([
    ...validPrefix,
    entry("asset", "Bad asset", { assetId: "images/map.png" }),
  ]);
  const parsed = parseImportContent(malformedBatch, { approvedUrls });
  assert.deepEqual(parsed, { ok: false, code: "INVALID_MESSAGE" });

  const document = recordingDocument();
  assert.deepEqual(projectAccepted(parsed, document), []);
  assert.deepEqual(document.calls, []);
});

test("repeated projection preserves parsed input and produces the same ordered output", () => {
  const entries = [
    entry("asset", "Opaque map", { assetId: "asset_reference_C3" }),
    entry("text", "Same label"),
    entry("link", "Same label", { url: approvedUrl }),
    entry("text", "複数行\nsecond line"),
  ];
  const parsed = parseImportContent(envelope(entries), { approvedUrls });
  assert.equal(parsed.ok, true);
  const before = structuredClone(parsed.content);

  const firstDocument = recordingDocument();
  const secondDocument = recordingDocument();
  const first = projectAccepted(parsed, firstDocument);
  const second = projectAccepted(parsed, secondDocument);

  assert.deepEqual(firstDocument.calls, [
    "Opaque map",
    "Same label",
    "Same label",
    "複数行\nsecond line",
  ]);
  assert.deepEqual(secondDocument.calls, firstDocument.calls);
  assert.deepEqual(second, first);
  assert.deepEqual(parsed.content, before);
});
