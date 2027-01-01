import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { evaluateBoardSizeSets, liveElementCount } from "../support/board-count.mjs";

const out = mkdtempSync(path.join(os.tmpdir(), "gb-board-count-"));
after(() => rmSync(out, { recursive: true, force: true }));
writeFileSync(path.join(out, "package.json"), '{"type":"module"}');
const localCompiler = path.resolve("node_modules/typescript/lib/tsc.js");
const installedCompiler = path.join(os.homedir(), "tools/belts/node_modules/typescript/lib/tsc.js");
const compilerPath = existsSync(localCompiler) ? localCompiler : installedCompiler;
const ts = createRequire(import.meta.url)(path.join(path.dirname(compilerPath), "typescript.js"));
const compiled = ts.transpileModule(readFileSync("apps/api/src/limits-profile.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
writeFileSync(path.join(out, "limits-profile.js"), compiled.outputText);
const { LIMITS_V1, evaluateBoardSize } = await import(
  pathToFileURL(path.join(out, "limits-profile.js"))
);

function live(id) {
  return { id, isDeleted: false };
}

function deleted(id) {
  return { id, isDeleted: true };
}

function independentLiveCount(elements) {
  return elements.reduce((count, element) => count + (element.isDeleted ? 0 : 1), 0);
}

function evaluate(before, after) {
  const result = evaluateBoardSizeSets(before, after, evaluateBoardSize);
  assert.equal(result.beforeCount, independentLiveCount(before));
  assert.equal(result.afterCount, independentLiveCount(after));
  return result;
}

function stageBatch(before, members, maxMembers = LIMITS_V1.compoundChanges) {
  if (members.length > maxMembers) return { ok: false, projection: before, reason: "too-many" };
  let staged = before;
  try {
    for (const member of members) {
      staged = member(staged);
    }
  } catch {
    return { ok: false, projection: before, reason: "member-failed" };
  }
  if (!evaluate(before, staged).decision.ok) {
    return { ok: false, projection: before, reason: "capacity" };
  }
  return { ok: true, projection: staged };
}

test("complete element sets reject missing and duplicate identities", () => {
  assert.throws(() => liveElementCount([live("same"), deleted("same")]), /unique/);
  assert.throws(() => liveElementCount([{ isDeleted: false }]), /identity/);
  assert.throws(() => liveElementCount([live("")]), /identity/);
  assert.throws(() => evaluateBoardSizeSets([], [], undefined), /evaluator/);
});

test("a compound replace fits at capacity and recounts the final projection", () => {
  const before = Array.from({ length: LIMITS_V1.boardElements }, (_, index) =>
    live(`old-${index}`),
  );
  const after = [...before.slice(1), live("replacement")];
  const result = evaluate(before, after);

  assert.deepEqual(result.decision, { ok: true });
  assert.equal(liveElementCount(after), LIMITS_V1.boardElements);
  assert.equal(independentLiveCount(after), LIMITS_V1.boardElements);
});

test("an atomic replacement fits at capacity in either member order", () => {
  const before = Array.from({ length: LIMITS_V1.boardElements }, (_, index) =>
    live(`ordered-${index}`),
  );
  const add = (state) => [...state, live("replacement")];
  const remove = (state) => state.filter((element) => element.id !== "ordered-0");

  for (const members of [
    [add, remove],
    [remove, add],
  ]) {
    const result = stageBatch(before, members);

    assert.equal(result.ok, true);
    assert.equal(liveElementCount(result.projection), LIMITS_V1.boardElements);
    assert.equal(liveElementCount(before), LIMITS_V1.boardElements);
  }
});

test("a net reduction from an oversized synthetic board is accepted", () => {
  const before = Array.from({ length: LIMITS_V1.boardElements + 2 }, (_, index) =>
    live(`oversized-${index}`),
  );
  const after = before.map((element, index) => (index < 2 ? deleted(element.id) : element));
  const result = evaluate(before, after);

  assert.deepEqual(result.decision, { ok: true });
  assert.equal(result.beforeCount, LIMITS_V1.boardElements + 2);
  assert.equal(independentLiveCount(after), LIMITS_V1.boardElements);
});

test("a deleted synthetic element becoming live is counted in the final set", () => {
  const before = [deleted("resurrected-id"), live("still-live")];
  const after = [live("resurrected-id"), live("still-live")];

  assert.deepEqual(evaluate(before, after).decision, { ok: true });
  assert.equal(independentLiveCount(after), 2);
});

test("a batch over the configured compound ceiling leaves the projection unchanged", () => {
  const before = [live("base")];
  const members = Array.from({ length: LIMITS_V1.compoundChanges + 1 }, (_, index) => (state) => [
    ...state,
    live(`added-${index}`),
  ]);
  const result = stageBatch(before, members);

  assert.equal(result.ok, false);
  assert.equal(result.reason, "too-many");
  assert.deepEqual(result.projection, before);
});

test("a failed batch member rolls back all earlier staged members", () => {
  const before = [live("base")];
  const result = stageBatch(before, [
    (state) => [...state, live("first-staged")],
    () => {
      throw new Error("synthetic member failure");
    },
    (state) => [...state, live("never-applied")],
  ]);

  assert.equal(result.ok, false);
  assert.equal(result.reason, "member-failed");
  assert.deepEqual(result.projection, before);
  assert.deepEqual(before, [live("base")]);
});

test("final projection validation errors are not treated as member rollback", () => {
  const before = [live("base")];

  assert.throws(() => stageBatch(before, [() => [live("duplicate"), live("duplicate")]]), /unique/);
  assert.deepEqual(before, [live("base")]);
});

test("two writers are recomputed against the first accepted full projection", () => {
  const before = Array.from({ length: LIMITS_V1.boardElements - 1 }, (_, index) =>
    live(`slot-${index}`),
  );
  const firstAccepted = [...before, live("writer-a")];
  const secondFromOriginal = [...before, live("writer-b")];

  assert.deepEqual(evaluate(before, firstAccepted).decision, { ok: true });
  assert.deepEqual(evaluate(before, secondFromOriginal).decision, { ok: true });

  const secondAfterFirst = [...firstAccepted, live("writer-b")];
  assert.deepEqual(evaluate(firstAccepted, secondAfterFirst).decision, {
    ok: false,
    code: "RATE_LIMITED",
  });
  assert.equal(independentLiveCount(firstAccepted), LIMITS_V1.boardElements);
});
