import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkWorkspaceDocumentation,
  compareWorkspaceDocumentation,
  extractBoundaryConfiguration,
} from "../../scripts/engineering/workspace-doc-boundaries.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const boundarySource = fs.readFileSync(
  path.join(root, "scripts/engineering/boundaries.mjs"),
  "utf8",
);
const reference = fs.readFileSync(
  path.join(root, "docs/verification/workspace-boundaries.md"),
  "utf8",
);
function rowFor(markdown, workspace) {
  return markdown
    .split("\n")
    .find(
      (line) => line.trim().startsWith("|") && line.split("|")[1]?.trim() === `\`${workspace}\``,
    );
}

test("repository reference matches the literal boundary declarations", () => {
  assert.deepEqual(checkWorkspaceDocumentation(root), []);
});

test("reports a missing workspace row", () => {
  const changed = reference.replace(`${rowFor(reference, "packages/config")}\n`, "");
  assert.match(
    compareWorkspaceDocumentation(changed, extractBoundaryConfiguration(boundarySource)).join("\n"),
    /missing workspace row: packages\/config/,
  );
});

test("reports duplicate workspace rows", () => {
  const row = rowFor(reference, "packages/config");
  const changed = reference.replace(row, `${row}\n${row}`);
  assert.match(
    compareWorkspaceDocumentation(changed, extractBoundaryConfiguration(boundarySource)).join("\n"),
    /duplicate workspace row: packages\/config/,
  );
});

test("reports a reversed permitted edge", () => {
  const row = rowFor(reference, "packages/canvas");
  const changed = reference.replace(row, "| `packages/canvas` | `apps/activity` | Browser |");
  assert.match(
    compareWorkspaceDocumentation(changed, extractBoundaryConfiguration(boundarySource)).join("\n"),
    /dependency mismatch for packages\/canvas/,
  );
});

test("reports a changed browser designation", () => {
  const row = rowFor(reference, "packages/contracts");
  const changed = reference.replace(row, "| `packages/contracts` | — | Server |");
  assert.match(
    compareWorkspaceDocumentation(changed, extractBoundaryConfiguration(boundarySource)).join("\n"),
    /runtime mismatch for packages\/contracts/,
  );
});

test("rejects graph syntax outside the supported literal form", () => {
  const changed = boundarySource.replace(
    '"apps/activity": ["packages/contracts", "packages/canvas"],',
    '"apps/activity": [...sharedDependencies],',
  );
  assert.throws(
    () => extractBoundaryConfiguration(changed),
    /unsupported boundary configuration: dependencies for apps\/activity cannot contain spread elements/,
  );
});
