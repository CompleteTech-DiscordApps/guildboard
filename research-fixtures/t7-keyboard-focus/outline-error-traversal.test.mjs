import assert from "node:assert/strict";
import test from "node:test";
import { traverseOutlineError } from "./outline-error-traversal.mjs";

const object = (id, fields = { text: {}, x: {} }) => ({ kind: "object", id, fields });
const heading = { kind: "heading", id: "section" };
const ref = (objectId, propertyKey) => ({ objectId, propertyKey });
const aText = ref("a", "text");
const aX = ref("a", "x");
const bX = ref("b", "x");

function move(overrides = {}) {
  return traverseOutlineError({
    authorized: true,
    outline: [object("a"), heading, object("b")],
    columns: ["x", "text"],
    findings: [bX, aText, aX],
    direction: "next",
    ...overrides,
  });
}

function expectMove(result, target, wrapped = false) {
  assert.equal(result.status, "moved");
  assert.deepEqual(result.target, target);
  assert.equal(result.wrapped, wrapped);
}

test("orders by outline and columns, coalescing findings without copying validation details", () => {
  const observations = {
    outline: [object("a", { text: { value: "draft" }, x: {} }), heading, object("b")],
    findings: [bX, { ...aText, message: "first" }, aX, { ...aText, message: "second" }],
  };
  const before = structuredClone(observations);
  const first = move(observations);
  const x = { ...aX, rowIndex: 0, columnIndex: 0, findingCount: 1 };
  const text = { ...aText, rowIndex: 0, columnIndex: 1, findingCount: 2 };
  const last = { ...bX, rowIndex: 2, columnIndex: 0, findingCount: 1 };
  assert.deepEqual(first.targets, [x, text, last]);
  assert.deepEqual(first.unresolved, []);
  expectMove(first, x);
  expectMove(move({ ...observations, current: x }), text);
  expectMove(move({ ...observations, current: text }), last);
  expectMove(move({ ...observations, current: last }), x, true);
  expectMove(move({ ...observations, direction: "previous" }), last);
  expectMove(move({ ...observations, direction: "previous", current: last }), text);
  expectMove(move({ ...observations, direction: "previous", current: text }), x);
  expectMove(move({ ...observations, direction: "previous", current: x }), last, true);
  assert.deepEqual(observations, before);
});

test("correction drops a stop but leaves the live control as the starting point", () => {
  const before = move({ current: aX });
  const corrected = { current: before.target, previousTargets: before.targets, findings: [aX, bX] };
  const after = move(corrected);
  assert.deepEqual(after.targets, [before.targets[0], before.targets[2]]);
  expectMove(after, before.targets[2]);
  expectMove(move({ ...corrected, direction: "previous" }), before.targets[0]);
  expectMove(move({ ...corrected, findings: [aX] }), before.targets[0], true);
});

test("surviving identities follow fresh row and column order despite stale positions", () => {
  const before = move({ current: aX });
  const reordered = {
    outline: [heading, object("b"), object("a")],
    columns: ["text", "x"],
    previousTargets: before.targets,
    current: before.target,
  };
  expectMove(move(reordered), { ...aX, rowIndex: 2, columnIndex: 1, findingCount: 1 });
  expectMove(move({ ...reordered, direction: "previous" }),
    { ...bX, rowIndex: 1, columnIndex: 1, findingCount: 1 });
});

test("a removed row uses surviving neighbours in the previous order, skipping replacements", () => {
  const old = move({
    outline: [object("a"), object("b"), object("c"), object("d")],
    findings: [aX, bX, ref("c", "x"), ref("d", "x")],
    current: aX,
  });
  const changed = {
    outline: [object("d"), object("replacement"), object("a")],
    findings: [ref("replacement", "x"), aX, ref("d", "x")],
    previousTargets: old.targets,
    current: old.target,
  };
  expectMove(move(changed), { ...ref("d", "x"), rowIndex: 0, columnIndex: 0, findingCount: 1 });
  expectMove(move({ ...changed, direction: "previous" }),
    { ...aX, rowIndex: 2, columnIndex: 0, findingCount: 1 });
  expectMove(move({ ...changed, findings: [aX] }),
    { ...aX, rowIndex: 2, columnIndex: 0, findingCount: 1 }, true);
});

test("backward recovery wraps past hidden controls and uses the survivor's fresh position", () => {
  const old = move({ current: aX });
  const result = move({
    direction: "previous", previousTargets: old.targets, current: old.target,
    outline: [object("b"), object("a", { x: { hidden: true } })],
    findings: [aX, aText, bX, ref("b", "text")],
  });
  expectMove(result, { ...bX, rowIndex: 0, columnIndex: 0, findingCount: 1 }, true);
  assert.deepEqual(result.unresolved, [
    { ...aX, reason: "hidden", findingCount: 1 },
    { ...aText, reason: "missing-field", findingCount: 1 },
  ]);
});

test("a missing or disabled field never transfers focus to an unrelated replacement", () => {
  const old = move({ findings: [aX] });
  for (const fields of [{ text: {} }, { text: {}, x: { disabled: true } }]) {
    for (const previousTargets of [old.targets, []]) {
      const result = move({
        outline: [object("a", fields)], columns: ["text", "x"], findings: [aText],
        current: old.target, previousTargets,
      });
      assert.equal(result.status, "cleared");
      assert.equal(result.target, null);
      assert.equal(result.wrapped, false);
      assert.deepEqual(result.targets, [{ ...aText, rowIndex: 0, columnIndex: 0, findingCount: 1 }]);
    }
  }
});

test("reports unresolvable findings separately and never treats a heading as an object", () => {
  const result = move({
    outline: [
      heading, { ...object("hidden"), visible: false },
      object("a", { x: {}, text: { visible: false } }), object("b", {}),
    ],
    findings: [
      { ...ref("absent", "x"), message: "stale" }, ref("section", "text"), aX,
      ref("hidden", "text"), aText, bX, ref("a", "width"), ref("absent", "x"),
    ],
  });
  expectMove(result, { ...aX, rowIndex: 2, columnIndex: 0, findingCount: 1 });
  assert.deepEqual(result.targets, [result.target]);
  assert.deepEqual(result.unresolved, [
    { ...ref("absent", "x"), reason: "missing-object", findingCount: 2 },
    { ...ref("section", "text"), reason: "heading", findingCount: 1 },
    { ...ref("hidden", "text"), reason: "hidden", findingCount: 1 },
    { ...aText, reason: "hidden", findingCount: 1 },
    { ...bX, reason: "missing-field", findingCount: 1 },
    { ...ref("a", "width"), reason: "missing-column", findingCount: 1 },
  ]);
});

test("unavailable and inherited controls are never focusable, even as the only finding", () => {
  for (const x of [{ disabled: true }, { available: false }, { readOnly: true }, { editable: false }, null]) {
    const result = move({ outline: [object("a", { x })], findings: [aX] });
    assert.deepEqual(result, {
      status: "empty", target: null, targets: [], wrapped: false,
      unresolved: [{ ...aX, reason: "unavailable-field", findingCount: 1 }],
    });
  }
  const inherited = move({ outline: [object("a", Object.create({ x: {} }))], findings: [aX] });
  assert.equal(inherited.target, null);
  assert.equal(inherited.unresolved[0].reason, "missing-field");
});

test("empty results clear focus and a single remaining stop wraps only on revisiting it", () => {
  for (const direction of ["next", "previous"]) {
    const first = move({ direction, findings: [aX, aX] });
    expectMove(first, { ...aX, rowIndex: 0, columnIndex: 0, findingCount: 2 });
    expectMove(move({ direction, findings: [aX, aX], current: first.target }), first.target, true);
    for (const outline of [[], [object("a")]]) {
      assert.deepEqual(move({ direction, outline, findings: [], current: first.target }), {
        status: "empty", target: null, targets: [], unresolved: [], wrapped: false,
      });
    }
  }
});

test("field pairs cannot collide through punctuation in either key", () => {
  const left = ref("a:b", "c");
  const right = ref("a", "b:c");
  const result = move({
    outline: [object("a:b", { c: {} }), object("a", { "b:c": {} })],
    columns: ["b:c", "c"], findings: [right, left], current: left,
  });
  assert.equal(result.targets.length, 2);
  expectMove(result, { ...right, rowIndex: 1, columnIndex: 0, findingCount: 1 });
});

test("lost or uncertain read access clears all details before inspecting observations", () => {
  const previous = move({ findings: [aText, ref("missing", "text")] });
  const cleared = {
    status: "unavailable", reason: "read-unavailable",
    target: null, targets: [], unresolved: [], wrapped: false,
  };
  for (const authorized of [false, undefined, "yes"]) {
    const request = {
      authorized, current: previous.target, previousTargets: previous.targets,
      get outline() { assert.fail("read the outline"); },
      get findings() { assert.fail("read the findings"); },
    };
    assert.deepEqual(traverseOutlineError(request), cleared);
  }
  assert.deepEqual(traverseOutlineError(Object.create({ authorized: true })), cleared);
  assert.deepEqual(traverseOutlineError(null), cleared);
});

test("malformed observations and ambiguous identities fail without partial results", () => {
  for (const invalid of [
    { outline: [object("a"), object("a")] }, { outline: [null] }, { outline: [object("a", [])] },
    { columns: ["x", "x"] }, { columns: [""] }, { findings: [aText, null] },
    { findings: [ref("a", "")] }, { direction: "down" }, { current: { rowIndex: 1 } },
    { previousTargets: [aText, aText] }, { findings: new Array(10_001).fill(aX) },
  ]) {
    const result = move(invalid);
    assert.equal(result.status, "unavailable");
    assert.equal(result.target, null);
    assert.deepEqual(result.targets, []);
    assert.deepEqual(result.unresolved, []);
  }
});
