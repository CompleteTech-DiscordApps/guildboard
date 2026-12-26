import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const adr = readFileSync("docs/adr/0200-realtime-protocol-and-contracts.md", "utf8");
const t4 = readFileSync("docs/workstreams/T4.md", "utf8");

test("recovery specifies byte-limited replay, streaming tail and drain pacing", () => {
  assert.match(adr, /total encoded `AcceptedEventV1` UTF-8 bytes are at most \*\*512 KiB\*\*/);
  assert.match(adr, /if the budget is exceeded use snapshot recovery/);
  assert.match(adr, /RecoverySnapshotTailV1/);
  assert.match(adr, /Each complete JSON recovery frame.*\*\*256 KiB\*\*/);
  assert.match(
    adr,
    /wait for socket drain until the total queued and transport-buffered durable bytes/,
  );
  assert.match(adr, /20 near-64-KiB events exceed the replay budget/);
});

test("snapshot revision and contents share the read view despite delayed jobs", () => {
  assert.match(
    adr,
    /lineage\/revision `S` and the snapshot contents from the same consistent view/,
  );
  assert.match(adr, /snapshot includes and is labelled 501, and its tail begins at 502/);
  assert.doesNotMatch(adr, /createConsistentSnapshot\([^\n]*targetRevision/);
});

test("non-command failures cannot be mistaken for a pending command reply", () => {
  assert.match(adr, /command reply only on an open socket/);
  assert.match(adr, /ResumeErrorV1.*echoes the validated resume `requestId`/);
  assert.match(adr, /Invalid presence is silently dropped/);
  assert.match(adr, /cannot be established safely closes the socket without a rejection/);
  assert.match(adr, /Hold a command pending while sending invalid and oversized presence/);
});

test("the ADR and T4 handoff use the canonical element field names", () => {
  for (const doc of [adr, t4]) {
    assert.doesNotMatch(doc, /elementVersion|expectedElementVersion|layerIndex/);
    assert.match(doc, /expectedElementRevision/);
    assert.match(doc, /`index`/);
  }
  assert.match(adr, /elementRevision/);
});
