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

test("T4 uses ADR 0201 bindings and deletion undo rules for schema v1", () => {
  assert.match(adr, /\[ADR 0201\]\(0201-canvas-schema-adapter-undo\.md\)/);
  assert.match(adr, /TC-T4-04.*sticky note.*shared rectangle/);
  assert.doesNotMatch(adr, /TC-T4-04.*connector/);
  assert.match(adr, /Undoing a deletion or redoing a creation.*new IDs.*tombstones/);
});

test("ADR index records the proposed T4 decision in numeric order", () => {
  const index = readFileSync("docs/adr/README.md", "utf8");
  assert.match(
    index,
    /\| `0200` \| \[Realtime protocol and shared contracts\]\(0200-realtime-protocol-and-contracts\.md\) \| Proposed \| \[GB-T4\.S1 \(#133\)\]/,
  );
  assert.ok(index.indexOf("| `0004` |") < index.indexOf("| `0200` |"));
  assert.doesNotMatch(index, /^(?:<<<<<<<|=======|>>>>>>>)/m);
  assert.match(
    index,
    /\| `0202` \| \[Collaboration modes and presentation\]\(0202-modes-and-presentation\.md\)/,
  );
  assert.match(
    index,
    /^\| `0200` \| .*\n\| `0201` \| .*\(0201-canvas-schema-adapter-undo\.md\).*\n\| `0202` \| /m,
  );
  assert.ok(index.indexOf("| `0202` |") < index.indexOf("| `0302` |"));
  assert.ok(index.indexOf("| `0302` |") < index.indexOf("| `0400` |"));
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
  assert.match(
    adr,
    /Enforce the absolute text message cap of \*\*256 KiB\*\*.*as fragments arrive/,
  );
  assert.match(adr, /validate UTF-8 across fragments at the message level/);
  assert.match(adr, /transport handles ping, pong and close.*interleaved/);
  assert.doesNotMatch(adr, /Every WebSocket frame must be a valid UTF-8 text frame/);
  assert.match(
    adr,
    /Split a multibyte UTF-8 character across continuation boundaries with an interleaved ping/,
  );
  assert.match(adr, /one command is parsed and dispatched, and the transport sends pong/);
});

test("document restore proves the serving cut before touching receipt evidence", () => {
  const readCheck = adr.indexOf("**Ingress, scope, and current read check**");
  const restoreCheck = adr.indexOf("**Restore serving inventory proof**");
  const receiptLookup = adr.indexOf("**Retained receipt lookup");
  const coverageLookup = adr.indexOf("**Lineage and coverage check");
  assert.ok(readCheck >= 0 && readCheck < restoreCheck);
  assert.ok(restoreCheck < receiptLookup && receiptLookup < coverageLookup);

  const proof = adr.slice(restoreCheck, receiptLookup);
  assert.match(proof, /every document restore attempt or retry/);
  assert.match(proof, /exact verified guild, board, serving generation, lineage and revision/);
  assert.match(
    proof,
    /current trusted issuer independently established outside the recoverable state/,
  );
  assert.match(proof, /\x60DEPENDENCY_UNAVAILABLE\x60.*without consulting any receipt or coverage/);
  assert.match(
    adr,
    /transaction.*verifies the serving inventory under the same fence before either lookup/,
  );
  assert.match(
    adr,
    /stale or unverifiable serving inventory.*matching, conflicting and absent receipts.*zero receipt and coverage lookups/,
  );
  assert.match(
    t4,
    /independent proof of the current scoped\s+serving cut before any receipt or coverage lookup/,
  );
});

test("ready stays at a fixed fenced cut while steady commits continue", () => {
  assert.match(adr, /Under the room sequencer.*fix \x60R\x60.*pin the exact T5 cut/);
  assert.match(adr, /Commits above \x60R\x60 never supersede that ready cut/);
  assert.match(
    adr,
    /After ready is released.*read successive revisions starting at \x60R \+ 1\x60 from SQL/,
  );
  assert.match(adr, /atomically register normal live fanout at the next revision/);
  assert.match(
    adr,
    /steady commits throughout a multi-frame ready manifest and client verification.*one ready at the original \x60R\x60.*ordered delivery starting at \x60R \+ 1\x60/,
  );
  assert.doesNotMatch(adr, /supersedes a streamed ready candidate|retry the comparison/);
});

test("a board reader can rejoin on a verified projection after an individual asset denial", () => {
  assert.match(adr, /fresh projected snapshot with \x60S = H\x60/);
  assert.match(adr, /omit denied records.*references to denied assets.*referentially closed/);
  assert.match(
    adr,
    /derive the snapshot, reachable asset manifest and state digest from that same projection/,
  );
  assert.match(adr, /projected cursor.*null cursor/);
  assert.match(adr, /\x60ProjectedRevisionV1\x60.*\x60upserts\x60.*\x60removedElementIds\x60/);
  assert.match(adr, /one projected revision per committed revision.*empty delta/i);
  assert.match(
    adr,
    /fresh null-cursor rejoin.*asset remains referenced for another authorized reader.*verify the projected digest and exact manifest.*advance through both a hidden-only and a visible edit/,
  );
  assert.match(t4, /reader-authorized snapshot omits\s+fenced records and references/);
});

test("a pre-lookup throttle cannot settle an earlier unknown save", () => {
  assert.doesNotMatch(adr, /isOutcomeAmbiguousRejection\(/);
  assert.match(
    adr,
    /only a matching durable receipt or definitive evidence that the original operation failed before commit/,
  );
  assert.match(adr, /pre-lookup \x60RATE_LIMITED\x60.*only the retry.*original save stays frozen/);
  assert.match(
    adr,
    /Lose the ACK, throttle an exact retry before lookup.*keep the original save pending.*later authorized exact retry.*original receipt.*zero additional writes/,
  );
  assert.match(t4, /throttle on a later\s+attempt leaves the original save frozen/);
});

test("the sequencer pins the ready cut before the final catch-up, even with a trailing reader", () => {
  const handoff = adr
    .split("**Catch-up and live handoff**:")[1]
    .split("**Recovery frame bounds")[0];
  assert.match(
    handoff,
    /fix `R` at the current authoritative head.*before sending any final catch-up batch/,
  );
  assert.match(handoff, /read contiguous events from SQL after the last sent revision through `R`/);
  assert.match(
    handoff,
    /When the sent cursor reaches `R`.*without comparing it to the moving head/,
  );
  assert.doesNotMatch(handoff, /When the sent cursor matches the authoritative head|Sample again/);
  assert.match(
    adr,
    /commit another edit between each catch-up send and the handoff check.*ready at the pinned `R`/,
  );
});

test("both recovery branches install a currently authorized T6 baseline at ready", () => {
  const ready = adr.split("\n").find((line) => line.includes("| `RecoveryLiveReadyV1` |"));
  assert.match(ready, /`revision`.*`policyGeneration`.*`control`/);
  assert.match(adr, /`\{ mode, modeEpoch, presentationEpoch, presenter \}`/);
  assert.match(adr, /`\{ userId, presentationState, viewport, lastAdmittedSequence \}`/);
  assert.match(
    adr,
    /At the serialized ready release.*read the current policy generation.*current authorized T6 control snapshot/,
  );
  assert.match(
    adr,
    /Bind the baseline to the verified guild, board, active lineage, resume request and `R`/,
  );
  assert.match(
    adr,
    /Install the baseline and its policy generation together with the verified canvas/,
  );
  assert.match(adr, /Historical control events.*cannot overwrite the baseline/);
  assert.match(adr, /quiet late join.*locked mode.*active presenter.*zero newer revisions/);
  assert.match(
    adr,
    /change mode and replace the presenter during catch-up.*advance policy again after `R` is pinned.*new generation/,
  );
});

test("new receipts and all outbox paths reverify the exact transaction at release", () => {
  assert.match(
    adr,
    /Bind the witness to.*operation identity.*semantic digest.*committed revision.*same transaction/,
  );
  assert.match(
    adr,
    /verify the exact transaction against the current authoritative storage generation/,
  );
  assert.match(
    adr,
    /Serialize witness verification and transport release against generation cutover/,
  );
  assert.match(
    adr,
    /Suppress the new receipt and outbox output.*leave the original outcome pending/,
  );
  assert.match(adr, /Retained receipts and digest conflicts follow step 4.*historical retry path/);
  assert.match(adr, /`readPendingOutbox`.*scoped witness/);
  assert.match(adr, /including projected entries and paced live delivery/);
  assert.match(
    adr,
    /Hold a new receipt and outbox output.*activate a verified disaster cut.*reader stays authorized/,
  );
  assert.match(adr, /zero accepted output.*outbox remains unfinished/);
});

test("authority failures prevent new writes but cannot undo acceptance at receipt release", () => {
  const rows = adr.split("\n").filter((line) => line.startsWith("| "));
  const before = rows.find((row) => row.includes("unavailable SQL fence"));
  const after = rows.find((row) => row.includes("Process crash, socket drop"));
  assert.match(before, /before SQL `COMMIT`.*Zero mutations committed by this attempt/);
  assert.match(after, /after SQL `COMMIT`.*before `ReceiptV1` release/);
  for (const row of [before, after]) {
    const condition = row.split("|")[1];
    assert.match(condition, /membership/);
    assert.match(condition, /policy/);
    assert.match(condition, /trusted time/);
    assert.match(row, /DEPENDENCY_UNAVAILABLE/);
  }
  assert.match(after, /Withhold `ReceiptV1`.*pending.*authorized exact retry/);
  assert.match(after, /Exactly one committed revision, receipt, and outbox event/);
  assert.doesNotMatch(after, /Zero mutations committed/i);

  const scenario = adr.split("\n").find((line) => line.includes("`TC-T4-08`"));
  assert.match(scenario, /after commit.*policy store.*membership evidence.*trusted time/);
  assert.match(scenario, /DEPENDENCY_UNAVAILABLE.*no receipt disclosure.*pending/);
  assert.match(scenario, /authorized exact retry.*original receipt.*no additional writes/);
});

test("ready preserves independent T6 epochs and fences presenter rejoin", () => {
  assert.match(adr, /`mode` is one of `moderated`, `open`, `locked`\./);
  assert.doesNotMatch(adr + t4, /controlRevision|streamEpoch|control revision/);
  assert.match(adr, /sequence.*safe integer.*2\^53 - 1/);
  assert.match(
    adr,
    /presenting_connected.*presenting_disconnected_grace.*sole publishing authority/,
  );
  assert.match(adr, /Only the rejoining presenter socket receives.*lastAdmittedSequence.*`-1`/);
  assert.match(adr, /withheld ready.*grace deadline/);
  assert.match(t4, /presentationEpoch.*lastAdmittedSequence/);
});

test("v1 dispatch accepts a closed viewport update independently of pending commands", () => {
  const wire = adr.split("#### 2.")[1].split("#### 3.")[0];
  for (const [direction, shape, type] of [
    ["Client -> Server", "ViewportUpdateV1", "viewport.update"],
    ["Server -> Client", "ViewportBroadcastV1", "viewport.state"],
  ]) {
    const row = wire.split("\n").find((line) => line.startsWith(`| ${direction} | \`${shape}\` |`));
    assert.ok(row, shape);
    assert.equal(
      row.split("|")[3].trim(),
      `\`version\`, \`type: "${type}"\`, \`boardId\`, \`lineageId\`, \`presentationEpoch\`, \`sequence\`, \`viewport\``,
    );
  }
  assert.match(wire, /dispatch on closed .*"viewport\.update"/);
  assert.match(wire, /closed object `\{ x, y, zoom \}`.*finite.*1,000,000.*0\.1.*10/);
  assert.match(adr, /class limit.*4 KiB.*ViewportUpdateV1/);
  assert.match(adr, /ViewportUpdateV1.*do not count as a second/);
  assert.match(wire, /silently drop.*oversized viewport.*no command reply/i);
});

test("viewport admission and lossy delivery preserve the T6 handoff", () => {
  const queue = adr.split("#### 6.")[1].split("#### 7.")[0];
  assert.match(
    queue,
    /bound publishing socket.*presenting_connected.*lineageId.*presentationEpoch/,
  );
  assert.match(queue, /sequence > lastAdmittedSequence.*10.*rolling second/);
  assert.match(queue, /one pending `ViewportBroadcastV1`.*4 KiB.*newest/);
  assert.match(queue, /backpressure.*drop.*viewport.*durable/i);
  assert.match(queue, /release.*recipient.*read access.*presenter.*lineage.*epoch/);
  const handoff = adr.split("TC-T4-19`")[1].split("TC-T4-20`")[0];
  assert.match(handoff, /ViewportUpdateV1.*501.*follower.*ViewportBroadcastV1.*501/);
  assert.match(handoff, /no durable write.*command reply/);
  assert.match(t4, /ViewportUpdateV1[\s\S]*ViewportBroadcastV1/);
});

test("duplicate command members get the T9 safe rejection before lookup", () => {
  const { malformedCommand } = JSON.parse(
    readFileSync("docs/specifications/fixtures/GB-T9-S1-scenarios.json", "utf8"),
  );
  const field = malformedCommand.INVALID_MESSAGE.duplicate_field.repeat;
  const wire = adr.split("#### 2.")[1].split("#### 3.")[0];
  assert.doesNotMatch(wire, /binary, duplicate keys/);
  assert.match(wire, /no top-level `type`.*duplicate member.*before object mapping/);
  assert.match(
    wire,
    /no command reply is pending.*`RejectionV1`.*`INVALID_MESSAGE`.*server-generated `requestId`/,
  );
  assert.match(wire, /Skip scope resolution, digest calculation and receipt lookup/);
  const scenario = adr.split("\n").find((line) => line.includes("`TC-T4-01`"));
  assert.ok(scenario.includes(`repeat \`${field}\``));
  assert.match(scenario, /escaped.*nested.*INVALID_MESSAGE.*no lookup or effects/);
});

test("ambiguous dispatch and a second malformed command close without a reply", () => {
  const wire = adr.split("#### 2.")[1].split("#### 3.")[0];
  assert.match(wire, /repeated top-level `type`.*close the socket without a reply/);
  assert.match(
    wire,
    /reply is pending.*even with duplicate members.*close the socket without a reply/,
  );
  const scenario = adr.split("\n").find((line) => line.includes("`TC-T4-15`"));
  assert.match(scenario, /repeated `operationId`.*pending.*repeated `type`.*close without a reply/);
});

test("the transport closes above 256 KiB and rejects oversized commands within it", () => {
  const wire = adr.split("#### 2.")[1].split("#### 3.")[0];
  assert.match(wire, /256 KiB.*each inbound frame.*reassembled message.*1009/);
  assert.match(wire, /no reply pending.*64 KiB.*RejectionV1.*PAYLOAD_TOO_LARGE.*socket open/);
  const scenario = adr.split("\n").find((line) => line.includes("`TC-T4-01`"));
  assert.match(
    scenario,
    /65,536 bytes.*dispatch.*65,537 and 262,144 bytes.*PAYLOAD_TOO_LARGE.*no parsing, lookup or dispatch.*same socket/,
  );
  assert.match(scenario, /262,145 bytes.*single frame.*fragmented message.*1009.*without a reply/);
});

test("snapshot capture protects the cut and assets before writers resume", () => {
  const capture = adr.split("**Snapshot cadence**")[1].split("\n- **")[0];
  assert.match(capture, /after each commit.*periodic scan.*500.*5 minutes of editing.*idle/);
  assert.match(
    capture,
    /board\/policy lock.*lineage\/revision.*state.*manifest.*durable cut pin.*empty.*asset pin.*releasing the lock/s,
  );
  assert.match(capture, /Outside the lock, stage.*verify/);
  assert.match(adr, /createConsistentSnapshot\(.*board\/policy lock.*pin.*manifest/);
  assert.doesNotMatch(adr, /without blocking writers/);
  assert.match(t4, /500.*5 minutes of editing/);
  assert.match(adr, /TC-T4-11.*last reference.*collection.*pin/);
});

test("evidence expiry retries only the affected fence and distinguishes loss from outage", () => {
  const adr0100 = readFileSync("docs/adr/0100-identity-membership-sessions.md", "utf8");
  assert.match(
    adr0100,
    /member gone, or channel access gone, the session is \*\*invalidated\*\*.*get `UNAUTHENTICATED`.*open WebSockets for it are closed/,
  );

  const rule = adr.split("\n").find((line) => line.includes("ADR 0100 §3"));
  assert.match(
    rule,
    /roll back.*one single-flight refresh outside.*repeat only the affected fence once/,
  );
  assert.match(rule, /release.*witness.*never repeat the committed write/);
  assert.match(
    rule,
    /Confirmed membership or channel loss.*invalidates the session.*`UNAUTHENTICATED`.*discovering request.*later uses.*closes its open sockets.*`NOT_FOUND` for concealed board lookups/,
  );
  assert.doesNotMatch(rule, /Confirmed membership or channel loss.*`NOT_FOUND`\./);

  const resolveLine = adr
    .split("\n")
    .find((line) => line.includes("`resolveSession(handle, nowMs)`"));
  assert.match(resolveLine, /\(`UNAUTHENTICATED` or `DEPENDENCY_UNAVAILABLE`\)/);
  assert.doesNotMatch(resolveLine, /`NOT_FOUND`/);
  assert.match(
    resolveLine,
    /invalidating the session with `UNAUTHENTICATED` and closing its open sockets on confirmed membership or channel loss/,
  );

  const expiryRow = adr
    .split("\n")
    .find((line) => line.includes("| Membership evidence expires at commit or release |"));
  assert.match(
    expiryRow,
    /Confirmed membership or channel loss invalidates the session.*`UNAUTHENTICATED`.*discovering request.*later uses.*suppresses protected output.*closes its open sockets/,
  );
  assert.match(expiryRow, /keep `NOT_FOUND` for concealed board lookups/);
  assert.match(expiryRow, /committed revision, receipt, and outbox event survive/);
  assert.doesNotMatch(expiryRow, /Confirmed membership.*ends the session with `NOT_FOUND`/);

  assert.match(adr, /membership evidence after the §4 refresh attempt.*before SQL `COMMIT`/);
  assert.match(adr, /membership evidence after the §4 refresh attempt.*after SQL `COMMIT`/);

  const scenario = adr.split("\n").find((line) => line.includes("`TC-T4-08`"));
  assert.match(scenario, /Read revocation after commit.*`NOT_FOUND`.*`F36`/);
  assert.match(
    scenario,
    /before commit.*refresh.*`UNAUTHENTICATED`.*open sockets closed.*zero writes/,
  );
  assert.match(scenario, /after commit.*refresh succeeds.*release the original receipt/);
  assert.match(
    scenario,
    /confirmed membership or channel loss.*`UNAUTHENTICATED`.*discovering request.*later uses.*session invalidation.*closure of its open sockets.*no receipt disclosure.*concealed board lookups.*`NOT_FOUND`/,
  );
  assert.doesNotMatch(scenario, /confirmed membership loss.*`NOT_FOUND`/);
  assert.match(scenario, /refresh fails.*DEPENDENCY_UNAVAILABLE.*pending.*no additional writes/);

  assert.match(
    t4,
    /confirmed\s+membership or channel loss invalidates the session with\s+`UNAUTHENTICATED` and\s+closes its open sockets while concealed board lookups keep `NOT_FOUND`/,
  );
});

test("rollback accounts for admitted work beyond socket drain", () => {
  const rollback = adr
    .split("### Compatibility, migration, and rollback boundary")[1]
    .split("## Consumer handoffs")[0];
  assert.doesNotMatch(rollback, /requires only draining/);
  assert.match(rollback, /ADR 0402 D6.*0402-deployment\.md/);
  assert.match(rollback, /Fence all admission.*HTTP.*WebSocket.*bot.*background/);
  assert.match(rollback, /quiescence.*account for every admitted attempt/);
  assert.match(rollback, /uncertain commit.*scoped operation identity, digest and preconditions/);
  assert.match(rollback, /compatibility and readiness.*current schema, assets and dependencies/);
  assert.match(adr, /TC-T4-14.*HTTP edit.*last socket.*admission stays closed/);
});

test("client identity invalidates the entire presence publication", () => {
  const privacy = adr.split("**Presence privacy and logging hygiene**")[1].split("###")[0];
  assert.doesNotMatch(privacy, /strip/i);
  assert.match(privacy, /Silently drop the entire.*client-supplied identity field/);
  assert.match(privacy, /Only after validation and authorization.*`actorUserId`.*session/);
  assert.match(adr, /TC-T4-13.*forged `actorUserId`.*no reply or broadcast.*original deadline/);
});

test("index ordering evidence is separate from editor key compatibility", () => {
  const order = adr.split("**Layer order via fractional index string**")[1].split("#### 4.")[0];
  assert.doesNotMatch(order, /compatible with Excalidraw/);
  assert.match(order, /grammar.*Excalidraw `0\.18\.1`.*unproven/);
  assert.match(adr, /TC-T4-06.*T3.*generator.*validator.*alphabet.*prefix.*suffix/);
});

test("command authority follows the verified caller through all three fences", () => {
  const ordering = adr.split("#### 4.")[1].split("#### 5.")[0];
  const [entry, write, release] = ordering.split(/\n[67]\. /);
  assert.match(entry, /HTTP and WSS.*unexpired.*Only WSS.*socketBoardId/);
  assert.match(entry, /signed interaction.*userId.*guildId.*channelId.*interactionId/);
  for (const fence of [entry, write, release]) {
    assert.match(fence, /both caller types.*fresh membership.*scoped read authority/i);
  }
  assert.match(write, /current action\/write authorization/);
  assert.doesNotMatch(ordering, /Verify valid unexpired session|recheck current session validity/);
  assert.match(adr, /resolveInteraction\(.*invocation channel/);
  for (const check of ["authorizeRead", "authorizeCommand", "authorizeContentRelease"]) {
    assert.ok(adr.includes(check + "(caller, boardId,"), check);
  }
  assert.match(adr, /readRecoveryControl\(session,/);
});

test("bot moderation covers sessionless success and invocation-channel loss", () => {
  const scenario = adr.split("\n").find((line) => line.includes("`TC-T4-21`"));
  assert.match(scenario, /without an Activity session.*one commit.*receipt/);
  assert.match(scenario, /invocation channel.*before commit.*NOT_FOUND.*zero writes/);
  assert.match(scenario, /after commit.*before release.*no receipt.*preserve the commit/);
  assert.match(t4, /signed interaction.*invocation channel/);
});
