import assert from "node:assert/strict";
import test from "node:test";
import { compareOutlineReadingOrder } from "./outline-reading-order-diff.mjs";

const heading = (id) => ({ kind: "heading", id });
const object = (id) => ({ kind: "object", id });
const snapshot = (entries, options = {}) => ({
  scope: "board-a/outline-main",
  generation: "g7",
  entries,
  complete: true,
  ...options,
});
const compare = (expected, observed, options = {}) => compareOutlineReadingOrder({
  expected: snapshot(expected),
  observed: snapshot(observed),
  ...options,
});

test("reports missing, duplicate and unexpected identities without shifting later survivors", () => {
  const result = compare(
    [heading("h1"), object("a"), object("b"), heading("h2"), object("c")],
    [heading("h1"), object("a"), object("new"), object("b"), object("b"), heading("h2"), object("c")],
  );

  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.unexpected, [object("new")]);
  assert.deepEqual(result.duplicates, [{ entry: object("b"), visits: 2 }]);
  assert.deepEqual(result.moved, []);
  assert.deepEqual(result.stable, [heading("h1"), object("a"), object("b"), heading("h2"), object("c")]);
});

test("reports one deterministic moved identity for a swap", () => {
  const result = compare([object("a"), object("b"), object("c")], [object("b"), object("a"), object("c")]);
  assert.deepEqual(result.stable, [object("a"), object("c")]);
  assert.deepEqual(result.moved, [object("b")]);
});

test("recognizes a block move while preserving the other rows as stable", () => {
  const result = compare(
    [object("a"), object("b"), object("c"), object("d"), object("e")],
    [object("a"), object("d"), object("e"), object("b"), object("c")],
  );
  assert.deepEqual(result.stable, [object("a"), object("b"), object("c")]);
  assert.deepEqual(result.moved, [object("d"), object("e")]);
});

test("reports removed groups as missing without calling survivors moved", () => {
  const result = compare(
    [heading("group"), object("a"), object("b"), object("c"), object("d")],
    [object("a"), object("d")],
  );
  assert.deepEqual(result.missing, [heading("group"), object("b"), object("c")]);
  assert.deepEqual(result.moved, []);
  assert.deepEqual(result.stable, [object("a"), object("d")]);
});

test("keeps heading and object identities separate when labels or ids repeat", () => {
  const expected = [{ ...heading("same"), label: "Repeated" }, { ...object("same"), label: "Repeated" }];
  const observed = [{ ...object("same"), label: "Repeated" }, { ...heading("same"), label: "Repeated" }];
  const result = compare(expected, observed);
  assert.deepEqual(result.stable, [heading("same")]);
  assert.deepEqual(result.moved, [object("same")]);
});

test("accepts empty outlines and reports incomplete traversal", () => {
  assert.deepEqual(compare([], []), {
    missing: [], duplicates: [], unexpected: [], stable: [], moved: [], traversalComplete: true,
  });
  const result = compare([object("a"), object("b")], [object("a")], { observed: snapshot([object("a")], { complete: false }) });
  assert.deepEqual(result.missing, [object("b")]);
  assert.equal(result.traversalComplete, false);
});

test("rejects comparisons from another scope or generation", () => {
  assert.throws(() => compare([object("a")], [object("a")], {
    observed: snapshot([object("a")], { scope: "board-b/outline-main" }),
  }), /scope mismatch/);
  assert.throws(() => compare([object("a")], [object("a")], {
    observed: snapshot([object("a")], { generation: "g8" }),
  }), /generation mismatch/);
});

test("does not change caller-owned sequences and validates expected uniqueness", () => {
  const expected = [object("a"), heading("h")];
  const observed = [heading("h"), object("a")];
  const beforeExpected = structuredClone(expected);
  const beforeObserved = structuredClone(observed);
  compare(expected, observed);
  assert.deepEqual(expected, beforeExpected);
  assert.deepEqual(observed, beforeObserved);
  assert.throws(() => compare([object("a"), object("a")], [object("a")]), /duplicate expected identity/);
});

test("uses linear auxiliary memory for a large unchanged outline", () => {
  const entries = Array.from({ length: 2_000 }, (_, i) => object(`id-${i}`));
  const result = compare(entries, entries.map((entry) => ({ ...entry })));
  assert.equal(result.stable.length, entries.length);
  assert.deepEqual(result.moved, []);
});
