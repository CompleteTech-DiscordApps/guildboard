import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const adrFile = "0201-canvas-schema-adapter-undo.md";
const adr = readFileSync(`docs/adr/${adrFile}`, "utf8");
const index = readFileSync("docs/adr/README.md", "utf8");
const indexRows = [
  ...index.matchAll(/^\| `(\d{4})` \| \[([^\]]+)\]\(([^)]+)\) \| ([^|]+) \| ([^|]+) \|$/gm),
];

test("canvas schema defers board capacity to ADR 0301, separate from workload and compound limits", () => {
  const scope = adr.split("**Scope of this record.**")[1].split("\n\n")[0];
  const schema = adr.split("### 1. Schema")[1].split("### 2. Tools")[0];
  assert.match(scope, /board capacity.*ADR 0301/i);
  assert.match(schema, /\[ADR 0301\]\(0301-limits-retention-and-audit\.md\)/);
  assert.match(schema, /10,000.*provisional/i);
  assert.match(schema, /live.element count.*tombstone/i);
  assert.match(schema, /5,000.*load.test target/i);
  assert.match(schema, /100 element changes.*compound/i);
});

test("ADR index rows form one uninterrupted Markdown table body", () => {
  const tableBody = index.split("## ADR index")[1]?.split("| --- | --- | --- | --- |")[1]?.trim();
  assert.ok(tableBody);
  assert.equal(tableBody, indexRows.map(([row]) => row).join("\n"));
});

test("ADR index lists every numbered decision once and in numeric order", () => {
  const files = readdirSync("docs/adr")
    .filter((file) => /^\d{4}-.+\.md$/.test(file))
    .sort();
  assert.deepEqual(
    indexRows.map(([, number, , file]) => [number, file]),
    files.map((file) => [file.slice(0, 4), file]),
  );
});

test("ADR index records ADR 0201 with its title, proposed status and issues", () => {
  const heading = adr.split("\n", 1)[0];
  assert.ok(heading.startsWith("# ADR 0201: "));
  const title = heading.slice("# ADR 0201: ".length);
  const row = indexRows.find((entry) => entry[1] === "0201");
  assert.ok(row, "Expected ADR 0201 row in docs/adr/README.md");
  assert.equal(row[2], title);
  assert.equal(row[3], adrFile);
  assert.equal(row[4], "Proposed");
  assert.match(row[5], /\[GB-T3\.R1 \(#98\)\]\(https:\/\/[^)]+\/issues\/98\)/);
  assert.match(row[5], /\[GB-T3\.S1 \(#99\)\]\(https:\/\/[^)]+\/issues\/99\)/);
});
