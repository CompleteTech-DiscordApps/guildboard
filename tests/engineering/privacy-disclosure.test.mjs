import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const disclosure = readFileSync(
  new URL("../../docs/privacy-disclosure-draft.md", import.meta.url),
  "utf8",
);
const paragraph = (label) => {
  const line = disclosure.split("\n").find((item) => item.startsWith(label));
  assert.ok(line, `Missing disclosure paragraph: ${label}`);
  return line;
};

test("staged uploads stay private and recipients need current authorization", () => {
  const assets = paragraph("- **Assets, imports and exports");
  assert.match(assets, /Uploads stay in private quarantine until they are validated and finalized/);
  assert.match(
    assets,
    /Recipients may access only finalized assets and exports they are currently authorized to receive/,
  );
});

test("accountable audit excludes board content and raw personal metadata", () => {
  const audit = paragraph("- **Audit records");
  assert.match(
    audit,
    /Accountable audit records exclude all board content and raw personal metadata/,
  );
  assert.match(audit, /Separately authorized incident evidence may be kept under a scoped hold/);
});

test("audit and operational copy disclosures cover access, expiry and scoped holds", () => {
  const audit = paragraph("- **Audit records");
  assert.match(audit, /keeps accountable audit records separate from operational logs/);
  assert.match(
    audit,
    /approved access and retention rules, including when records expire, will cover both stores and copies in log collectors and evidence archives/,
  );
  assert.match(
    audit,
    /scoped hold, including any collector or archive copies covered by that hold/,
  );
  assert.match(paragraph("Retention periods for each class"), /are \*\*pending decisions\*\*/);
});

test("accepting a deletion blocks reads, writes and stale delivery before cleanup", () => {
  const deletion = paragraph("The route for requesting deletion");
  assert.match(
    deletion,
    /Accepting an authorized deletion request immediately blocks affected reads and writes and stops stale delivery\. After acceptance, Guildboard can continue cleaning up affected live records and references/,
  );
  assert.match(deletion, /An interrupted cleanup must be retried with the block still in place/);
});

test("marker access and minimum coverage are disclosed despite pending retention periods", () => {
  const backups = paragraph("- **Backups and deletion markers");
  assert.match(
    backups,
    /Access to backups and deletion markers is restricted to authorized recovery operators/,
  );
  assert.match(backups, /exact retention period for deletion markers is pending/);
  assert.match(
    backups,
    /remain effective for every backup that can still be restored and for as long as deletion retries or reconciliation require/,
  );
});

test("restore disclosure covers prior deletions, exposure races and revocations", () => {
  const restore = paragraph("Before a restored backup");
  assert.match(
    restore,
    /earlier deletions are independently verified in the recovered data or reconciled from an independently verified earlier point/,
  );
  assert.match(restore, /new deletions through the moment access opens/);
  assert.match(restore, /reapply current access revocations and check current permissions/);
  assert.match(restore, /stays isolated/);
});

test("board version restore applies current deletions before anyone can see it", () => {
  const restore = paragraph("Before an earlier board version");
  assert.match(
    restore,
    /The version must exclude affected content and references, and affected assets and exports must stay hidden/,
  );
  assert.match(
    restore,
    /If the board itself is marked for deletion, or if the deletion record or cleanup cannot be verified, the restored version stays hidden/,
  );
});

test("board version restore verifies earlier deletions and applies new ones through publication", () => {
  const restore = paragraph("Before an earlier board version");
  assert.match(
    restore,
    /independently verify which earlier deletions were applied to that exact saved version or reapply them starting from an independently verified earlier point/,
  );
  assert.match(
    restore,
    /Publication must be coordinated with new deletions so Guildboard can verify it has a complete deletion record and apply every outstanding deletion through the moment the version becomes visible/,
  );
});

test("backup release requires verified board history, receipts, audit history and assets", () => {
  const restore = paragraph("Before a restored backup");
  assert.match(
    restore,
    /Before opening access, Guildboard must also verify the restored board history and what the available receipts can establish about past edits/,
  );
  assert.match(
    restore,
    /verify the integrity and continuity of the restored audit history against protected external checkpoints and an independent record of the latest accepted audit entry/,
  );
  assert.match(
    restore,
    /cover every accepted entry through the latest one, including entries after the last checkpoint/,
  );
  assert.match(restore, /verify the integrity of retained assets/);
  assert.match(
    restore,
    /If any required check fails or cannot be completed,.*the restored copy stays isolated/,
  );
  assert.match(
    restore,
    /when a current independent record of the latest accepted audit entry is unavailable/,
  );
});

test("receipt disclosure distinguishes board restore from disaster recovery", () => {
  const receipts = paragraph("- **Receipts and history identifiers");
  assert.match(
    receipts,
    /restoring an earlier board version preserves existing receipts, including those for later edits/,
  );
  assert.match(
    receipts,
    /After disaster recovery, a missing receipt can leave it unclear whether an edit was accepted/,
  );
});
