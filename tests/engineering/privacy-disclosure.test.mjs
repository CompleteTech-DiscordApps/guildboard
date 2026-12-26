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
    /earlier deletions are verified in the recovered data or reconciled from a verified earlier point/,
  );
  assert.match(restore, /new deletions through the moment access opens/);
  assert.match(restore, /current revocations must be reapplied/);
  assert.match(restore, /stays isolated/);
});
