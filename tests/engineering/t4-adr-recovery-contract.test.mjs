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

test("ADR index records the proposed T4 decision in numeric order", () => {
  const index = readFileSync("docs/adr/README.md", "utf8");
  assert.match(
    index,
    /\| `0200` \| \[Realtime protocol and shared contracts\]\(0200-realtime-protocol-and-contracts\.md\) \| Proposed \| \[GB-T4\.S1 \(#133\)\]/,
  );
  assert.ok(index.indexOf("| `0004` |") < index.indexOf("| `0200` |"));
  assert.ok(index.indexOf("| `0200` |") < index.indexOf("| `0400` |"));
});

test("recovery catches concurrent commits from SQL without accumulating live events", () => {
  assert.match(adr, /Post-H events are not queued during recovery/);
  assert.match(adr, /read contiguous events from SQL after the last sent revision/);
  assert.match(adr, /atomically.*live delivery/);
  assert.match(adr, /commits exceeding 1 MiB during the transfer/);
});

test("activation requires a tested shared abuse budget profile", () => {
  assert.match(adr, /finite T8\/T9 profile before activation/);
  assert.match(adr, /one active recovery per socket/);
  assert.match(adr, /second resume/);
  assert.match(adr, /resume and command rate limits/);
  assert.match(
    adr,
    /connection and shared resource budgets across users, boards, guilds and the process/,
  );
  assert.match(adr, /TC-T4-16/);
});

test("both recovery branches reach an explicit ordered live boundary", () => {
  assert.match(
    adr,
    /\x60RecoveryCatchUpV1\x60.*\x60requestId\x60.*\x60lineageId\x60.*\x60fromRevision\x60.*\x60toRevision\x60.*\x60events\x60/,
  );
  assert.match(
    adr,
    /\x60RecoveryLiveReadyV1\x60.*\x60requestId\x60.*\x60lineageId\x60.*\x60revision\x60/,
  );
  assert.match(
    adr,
    /first catch-up batch starts at \x60H\x60; each later batch starts at the preceding \x60toRevision\x60/,
  );
  assert.match(adr, /enqueue \x60RecoveryLiveReadyV1\x60 before any live event/);
  assert.match(
    adr,
    /For both replay and snapshot, run a quiet room \(ready at \x60H\x60 with zero catch-up batches\) and a busy room \(commits during both the initial transfer and catch-up\)/,
  );
  assert.match(adr, /Reject early live events and mismatched ready cursors/);
});

test("a contiguous snapshot tail must reproduce the scoped state digest at H", () => {
  assert.match(
    adr,
    /\x60RecoverySnapshotCompleteV1\x60.*\x60headRevision\x60.*\x60headStateDigest\x60/,
  );
  assert.match(
    adr,
    /\x60\{ schemaVersion: 1, guildId, boardId, lineageId, revision, elements, assetIds \}\x60/,
  );
  assert.match(adr, /authoritative state at exactly \x60H\x60/);
  assert.match(adr, /after applying the tail off-screen.*compare.*\x60headStateDigest\x60/);
  assert.match(adr, /alter an otherwise valid tail element while preserving the revision sequence/);
  assert.match(adr, /reject on the digest mismatch and preserve the prior verified state/);
});

test("queued recovery checks content deletion and asset access even for board readers", () => {
  assert.match(
    adr,
    /at each serialized release.*current deletion fences.*current scoped read authority for each included asset/,
  );
  assert.match(adr, /Fail closed if dependency metadata or current authority is unavailable/);
  assert.match(
    adr,
    /Abort the affected recovery and suppress its remaining queued frames, including ready/,
  );
  assert.match(adr, /Pause a queued snapshot and a queued replay with board access still valid/);
  assert.match(adr, /fence an included subject or revoke access to an included asset/);
  assert.match(adr, /no affected chunk, event, digest or ready signal is released/);
});

test("replay and snapshot promote only the independently verified ready cut", () => {
  assert.match(adr, /\x60RecoveryLiveReadyV1\x60.*\x60revision\x60.*\x60stateDigest\x60/);
  assert.match(
    adr,
    /authoritative state and finalized manifest at exactly \x60R\x60.*independently of the transmitted events/,
  );
  assert.match(
    adr,
    /before promotion, verify the staged state digest and the full reachable asset manifest and bytes at \x60R\x60/,
  );
  assert.match(adr, /bound.*live frames.*while ready verification is pending/);
  assert.match(adr, /For both branches.*contiguous catch-up.*missing or mismatched asset bytes/);
  assert.match(t4, /independently verified state and asset evidence\s+at the exact ready revision/);
});

test("asset manifests at every recovery cut are split into bounded fenced frames", () => {
  const header = adr.split("\n").find((line) => line.includes("| `RecoverySnapshotHeaderV1` |"));
  assert.match(header, /\x60assetCount\x60.*\x60assetManifestDigest\x60/);
  assert.doesNotMatch(header, /AssetId\[\]|\x60assetIds\x60/);
  assert.match(
    adr,
    /\x60RecoveryAssetManifestV1\x60.*\x60phase\x60.*\x60revision\x60.*\x60offset\x60.*\x60assets\x60/,
  );
  assert.match(
    adr,
    /Split manifest batches on entry boundaries using the complete encoded frame size/,
  );
  assert.match(adr, /release fence for each manifest batch/);
  assert.match(adr, /Reject gaps, duplicates, count mismatches and out-of-order asset IDs/);
  assert.match(adr, /largest manifest admitted by the configured storage profile/);
  assert.match(adr, /7,000 reachable assets.*every encoded manifest frame fits/);
});

test("invalidation withdraws an already displayed cut even without queued frames", () => {
  assert.match(adr, /Close affected live sockets even when their release queues are empty/);
  assert.match(
    adr,
    /If affected readers cannot be identified safely, close all potentially affected sockets in the verified scope/,
  );
  assert.match(
    adr,
    /stop applying frames from the closed socket.*clear.*private asset blobs.*revoke.*asset URLs/,
  );
  assert.match(adr, /rejoin with a fresh read authorization and a null resume cursor/);
  assert.match(
    adr,
    /After ready has been delivered.*idle viewer.*withdraws the view and private asset cache/,
  );
  assert.match(t4, /affected idle\s+sockets are closed/);
});

test("presence expiry and teardown remove only the current publication they own", () => {
  assert.match(
    adr,
    /Each actor slot records the publishing connection and an internal publication generation/,
  );
  assert.match(
    adr,
    /Emit \x60PresenceExpiredV1\x60 only when the owning connection's current entry is removed/,
  );
  assert.match(adr, /A stale expiry or a superseded connection cannot remove the current entry/);
  assert.match(adr, /never send a leave to a peer that received no presence state for that actor/);
  assert.match(adr, /silent join and disconnect.*no state or leave/);
  assert.match(
    adr,
    /two sockets for one actor.*superseded publisher.*preserve the current publication/,
  );
});

test("a retry digest conflict preserves the unresolved original save", () => {
  assert.match(
    adr,
    /isOutcomeAmbiguousRejection\(code\)\x60 \(\x60true\x60 for [^)]+\x60IDEMPOTENCY_CONFLICT\x60/,
  );
  assert.match(
    adr,
    /\x60IDEMPOTENCY_CONFLICT\x60 rejects the mismatched attempt; the original frozen operation remains unresolved/,
  );
  assert.match(adr, /Lose the ACK, retry with the same operation ID and a different digest/);
  assert.match(adr, /original frozen operation stays verbatim and unresolved/);
});

test("undo and redo require verified history even when current revisions match", () => {
  assert.match(adr, /\x60history: \{ action: "undo" \| "redo", operationId \}\x60/);
  assert.match(adr, /same actor, board and active lineage/);
  assert.match(
    adr,
    /compare every affected current element revision to the post-revision recorded for the referenced intent/,
  );
  assert.match(adr, /live element at revision 2, let another actor update it to revision 3/);
  assert.match(adr, /undo.*current \x60expectedElementRevision: "3"\x60.*\x60CONFLICT\x60/);
  assert.match(adr, /repeat for redo after a later edit/);
});

test("live delivery, replay and hydration share authoritative element records", () => {
  assert.match(adr, /\x60\{ op, record \}\x60.*\x60ElementRecordV1\x60/);
  assert.match(adr, /\x60\{ elementId, elementRevision, isDeleted: false, index, element \}\x60/);
  assert.match(adr, /\x60\{ elementId, elementRevision, isDeleted: true \}\x60/);
  assert.match(adr, /snapshot document.*\x60ElementRecordV1\[\]\x60/);
  assert.match(
    adr,
    /same assigned revisions, render order, tombstones and next-edit preconditions/,
  );
});

test("fragmented WebSocket text is bounded before parsing and allows control frames", () => {
  assert.match(adr, /Enforce the absolute text message cap.*as fragments arrive/);
  assert.match(adr, /validate UTF-8 across fragments at the message level/);
  assert.match(adr, /transport handles ping, pong and close.*interleaved/);
  assert.doesNotMatch(adr, /Every WebSocket frame must be a valid UTF-8 text frame/);
  assert.match(
    adr,
    /Split a multibyte UTF-8 character across continuation boundaries with an interleaved ping/,
  );
  assert.match(adr, /one command is parsed and dispatched, and the transport sends pong/);
});
