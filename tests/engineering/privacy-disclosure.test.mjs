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

test("accountable audit excludes board content and raw personal metadata", () => {
  const audit = paragraph("- **Audit records");
  assert.match(
    audit,
    /Accountable audit records exclude all board content and raw personal metadata/,
  );
  assert.match(audit, /Separately authorized incident evidence may be kept under a scoped hold/);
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

test("backup release requires verified board history and receipt evidence", () => {
  const restore = paragraph("Before a restored backup");
  assert.match(
    restore,
    /Before opening access, Guildboard must also verify the restored board history and what the available receipts can establish about past edits/,
  );
  assert.match(
    restore,
    /Guildboard must also check the integrity of audit records and retained assets/,
  );
  assert.match(
    restore,
    /If any required check fails or cannot be completed,.*the restored copy stays isolated/,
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
