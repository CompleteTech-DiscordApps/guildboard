import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL, fileURLToPath } from "node:url";
import { MAX_BOARD_CUT_ELEMENTS, buildBoardCut } from "../support/board-cut.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const temporary = mkdtempSync(path.join(os.tmpdir(), "guildboard-board-cut-"));
const contractsOut = path.join(temporary, "contracts");
const compiler =
  process.env.GB_TYPESCRIPT_TSC ?? path.join(repository, "node_modules/typescript/bin/tsc");

let contracts;
try {
  execFileSync(
    process.execPath,
    [
      compiler,
      "-p",
      path.join(repository, "packages/contracts/tsconfig.json"),
      "--outDir",
      contractsOut,
    ],
    { cwd: repository, stdio: "pipe" },
  );
  contracts = await import(pathToFileURL(path.join(contractsOut, "element.js")));
} catch (error) {
  rmSync(temporary, { recursive: true, force: true });
  throw error;
}

test.after(() => rmSync(temporary, { recursive: true, force: true }));

test("builds repeatable mixed scenes accepted by the actual contract validators", () => {
  const first = buildBoardCut({ seed: "cut-repeatable", size: 32, scopes: 3 });
  const second = buildBoardCut({ seed: "cut-repeatable", size: 32, scopes: 3 });
  assert.deepEqual(first, second);
  assert.equal(first.scopes.length, 3);

  for (const [scopeIndex, scope] of first.scopes.entries()) {
    assert.equal(contracts.validateElementSceneV1(scope.elements), true);
    assert.ok(scope.elements.every((element) => contracts.validateElementV1(element)));
    const expected = first.inventory.expectedScopes[scopeIndex];
    assert.deepEqual(
      scope.elements.filter((element) => !element.isDeleted).map((element) => element.id),
      expected.liveIds,
    );
    assert.deepEqual(
      scope.elements
        .filter((element) => element.type === "rectangle" && element.boundTextId !== null)
        .map((element) => ({ containerId: element.id, textId: element.boundTextId })),
      expected.relationships,
    );
    assert.deepEqual(
      {
        elements: scope.elements.length,
        live: scope.elements.filter((element) => !element.isDeleted).length,
        deleted: scope.elements.filter((element) => element.isDeleted).length,
        byType: Object.fromEntries(
          ["rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text"].map((type) => [
            type,
            scope.elements.filter((element) => element.type === type).length,
          ]),
        ),
      },
      {
        elements: expected.counts.elements,
        live: expected.counts.live,
        deleted: expected.counts.deleted,
        byType: expected.counts.byType,
      },
    );
    assert.equal(new Set(scope.elements.map((element) => element.index)).size, 2);
  }

  const idsByScope = first.scopes.map((scope) => scope.elements.map((element) => element.id));
  assert.deepEqual(idsByScope[0], idsByScope[1]);
  assert.deepEqual(first.inventory.crossScopeCollisions, idsByScope[0]);
  assert.notEqual(first.scopes[0].boardId, first.scopes[1].boardId);
  assert.ok(first.scopes[0].elements.some((element) => element.isDeleted));
  assert.ok(first.scopes[0].elements.some((element) => element.points));
  assert.deepEqual(
    new Set(first.scopes[0].elements.map((element) => element.type)),
    new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text"]),
  );
});

test("seeded sources are isolated across interleaved builds", () => {
  const expected = buildBoardCut({ seed: 90210, size: 19, scopes: 2 });
  const otherSeed = buildBoardCut({ seed: 90211, size: 19, scopes: 2 });
  buildBoardCut({ seed: 90210, size: 19, scopes: 1 });
  assert.deepEqual(buildBoardCut({ seed: 90210, size: 19, scopes: 2 }), expected);
  assert.notDeepEqual(otherSeed, expected);
});

test("supports empty scenes and the bounded maximum rendering scene", () => {
  const empty = buildBoardCut({ seed: "empty", size: 0, scopes: 2 });
  assert.ok(empty.scopes.every((scope) => scope.elements.length === 0));
  assert.deepEqual(empty.inventory.crossScopeCollisions, []);
  assert.ok(empty.inventory.expectedScopes.every((entry) => entry.counts.live === 0));

  const maximum = buildBoardCut({ seed: "rendering", size: MAX_BOARD_CUT_ELEMENTS, scopes: 2 });
  assert.ok(maximum.scopes.every((scope) => scope.elements.length === MAX_BOARD_CUT_ELEMENTS));
  assert.ok(maximum.scopes.every((scope) => contracts.validateElementSceneV1(scope.elements)));
  assert.equal(maximum.inventory.expectedScopes[0].counts.elements, MAX_BOARD_CUT_ELEMENTS);
});

test("rejects invalid requested sizes, scope counts, seeds and option objects", () => {
  for (const size of [
    -1,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    MAX_BOARD_CUT_ELEMENTS + 1,
    "4",
  ]) {
    assert.throws(() => buildBoardCut({ size }), RangeError);
  }
  for (const scopes of [0, -1, 1.5, 5, "2"]) {
    assert.throws(() => buildBoardCut({ scopes }), RangeError);
  }
  for (const seed of [-1, 1.25, Number.NaN, {}, ""]) {
    assert.throws(() => buildBoardCut({ seed }), RangeError);
  }
  assert.throws(() => buildBoardCut(null), TypeError);
  assert.throws(() => buildBoardCut({ size: 2, extra: true }), TypeError);
  const getter = Object.defineProperty({}, "size", { enumerable: true, get: () => 2 });
  assert.throws(() => buildBoardCut(getter), TypeError);
});

test("returns fresh independent data after earlier results and options are mutated", () => {
  const options = { seed: "fresh", size: 18, scopes: 2 };
  const earlier = buildBoardCut(options);
  const expected = buildBoardCut({ ...options });
  earlier.scopes[0].elements[0].x = 999;
  earlier.scopes[0].elements.pop();
  earlier.inventory.expectedScopes[0].liveIds.length = 0;
  earlier.inventory.crossScopeCollisions.push("mutated");
  options.seed = "changed-after-call";
  assert.deepEqual(buildBoardCut({ seed: "fresh", size: 18, scopes: 2 }), expected);
});
