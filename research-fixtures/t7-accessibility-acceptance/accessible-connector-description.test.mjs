import assert from "node:assert/strict";
import { test } from "node:test";

import { describeConnector } from "./accessible-connector-description.mjs";

const current = Object.freeze({ scope: "view-a", readAccess: true });
const label = (text) => ({ state: "readable", label: text });
const point = (x, y) => ({ x, y });
const line = (changes = {}) => ({
  scope: current.scope,
  arrow: "none",
  start: label("Draft"),
  end: label("Review"),
  vertices: [point(0, 0), point(2, 0), point(6, 0)],
  ...changes,
});

test("a straight line follows vertex order and gives positions only on request", () => {
  const path = line();
  const summary = "Line from “Draft” to “Review”. It goes right.";
  assert.deepEqual(describeConnector(path, current), { summary, detail: null });
  assert.deepEqual(describeConnector(path, current, 1), {
    summary, detail: "Start at (0, 0) heading right. End at (6, 0).",
  });
});

test("an arrow at the first vertex reverses both endpoint roles and the route without changing the input", () => {
  const vertices = Object.freeze([point(0, 0), point(4, 0), point(4, 3), point(2, 5)]);
  const path = Object.freeze(line({ arrow: "start", vertices }));
  assert.deepEqual(describeConnector(path, current, 2), {
    summary: "Arrow from “Review” to “Draft”. It goes up-right, then up, then left.",
    detail: "Start at (2, 5) heading up-right. At (4, 3), head up. At (4, 0), head left. End at (0, 0).",
  });
  assert.equal(describeConnector(line({ arrow: "end", vertices }), current).summary,
    "Arrow from “Draft” to “Review”. It goes right, then down, then down-left.");
});

test("a closed loop reports its turns and return even when the ends have different labels", () => {
  const path = line({ vertices: [point(0, 0), point(4, 0), point(4, 3), point(0, 3), point(0, 0)] });
  assert.deepEqual(describeConnector(path, current, 2), {
    summary: "Line from “Draft” to “Review”. It goes right, then down, then left, then up. It returns to its starting point.",
    detail: "Start at (0, 0) heading right. At (4, 0), head down. At (4, 3), head left. 1 more bend omitted. End at (0, 0).",
  });
});

test("identical labels keep their two positions without implying a loop or exposing identifiers", () => {
  const path = line({
    start: { ...label(" Node "), id: "first" },
    end: { ...label("Node"), id: "second" },
    vertices: [point(0, 0), point(-3, -3)],
  });
  assert.deepEqual(describeConnector(path, current, 1), {
    summary: "Line from “Node” to “Node”. It goes up-left.",
    detail: "Start at (0, 0) heading up-left. End at (-3, -3).",
  });
});

test("only explicit free points are free, and absent and unreadable endpoints are indistinguishable", () => {
  const expected = {
    summary: "Line from “Draft” to an unavailable endpoint. It goes right.",
    detail: "Start at (0, 0) heading right. End at (6, 0).",
  };
  const unavailable = { state: "unavailable", label: "Withheld", id: "private" };
  for (const end of [unavailable, undefined, null, { label: "Withheld" }, { state: "unknown" },
    Object.create(label("Inherited")), label("  "), label("x".repeat(81)), label("\ud800"), label(42)]) {
    assert.deepEqual(describeConnector(line({ end }), current, 1), expected);
  }
  const path = line({ start: unavailable, end: { state: "free", label: "Old" }, arrow: "start" });
  assert.equal(describeConnector(path, current).summary,
    "Arrow from a free point to an unavailable endpoint. It goes left.");
});

test("readable labels stay on one line and direction controls cannot change the surrounding text", () => {
  const path = line({ start: label("  Step\n\t1\u202e"), end: label("完".repeat(80)) });
  assert.equal(describeConnector(path, current).summary,
    `Line from “Step 1” to “${"完".repeat(80)}”. It goes right.`);
});

test("repeated vertices add no turns, small heading variations merge and a reversal survives", () => {
  const path = line({ vertices: [
    point(0, 0), point(0, 0), point(4, 0), point(9, 1), point(9, 1), point(4, 1),
  ] });
  assert.deepEqual(describeConnector(path, current, 1), {
    summary: "Line from “Draft” to “Review”. It goes right, then left.",
    detail: "Start at (0, 0) heading right. At (9, 1), head left. End at (4, 1). Skipped 2 repeated points.",
  });
});

test("one point or only repeated points has zero length and no invented heading or loop", () => {
  const summary = "Arrow from “Draft” to “Review”. The path has zero length and no direction.";
  const path = line({ vertices: [point(5, 2)], arrow: "end" });
  assert.deepEqual(describeConnector(path, current, 1), {
    summary, detail: "Start and end at (5, 2).",
  });
  assert.deepEqual(describeConnector({ ...path, vertices: [point(5, 2), point(5, 2)] }, current, 1), {
    summary, detail: "Start and end at (5, 2). Skipped 1 repeated point.",
  });
});

test("a large path counts all bends but lists only the requested prefix and the true end", () => {
  const vertices = Array.from({ length: 10_000 }, (_, i) => point(Math.ceil(i / 2), Math.floor(i / 2)));
  vertices[9999] = point(4998, 4999);
  const path = line({ vertices });
  const summary = "Line from “Draft” to “Review”. It starts heading right, makes 9998 bends and finishes heading left.";
  assert.deepEqual(describeConnector(path, current), { summary, detail: null });
  assert.deepEqual(describeConnector(path, current, 2), {
    summary,
    detail: "Start at (0, 0) heading right. At (1, 0), head down. At (1, 1), head right. " +
      "9996 more bends omitted. End at (4998, 4999).",
  });
  const { detail } = describeConnector(path, current, 16);
  assert.equal(detail.match(/head /g).length, 16);
  assert.match(detail, /9982 more bends omitted/);
  assert.ok(detail.length < 500);
});

test("a request for detail rechecks the current scope and read access, with no stale fallback", () => {
  const path = line();
  assert.match(describeConnector(path, current).summary, /Draft/);
  const next = { ...current, scope: "view-b" };
  const unavailable = { summary: "Path unavailable.", detail: null };
  for (const view of [next, null, {}, Object.create(current), { ...current, readAccess: false },
    { ...current, readAccess: "true" }]) {
    assert.deepEqual(describeConnector(path, view, 2), unavailable);
    assert.deepEqual(describeConnector(line({ vertices: null }), view), unavailable);
  }
  for (const scope of [undefined, "", " ", 42]) {
    assert.deepEqual(describeConnector(line({ scope }), { ...current, scope }, 1), unavailable);
  }
  const fresh = line({ scope: next.scope, start: label("New"), end: null, vertices: [point(1, 3), point(1, 0)] });
  assert.deepEqual(describeConnector(fresh, next, 1), {
    summary: "Line from “New” to an unavailable endpoint. It goes up.",
    detail: "Start at (1, 3) heading up. End at (1, 0).",
  });
});

test("denied paths, unavailable labels and unrelated metadata are never inspected", () => {
  const unexpected = () => assert.fail("unexpected read");
  const path = line({
    start: { state: "unavailable", get label() { return unexpected(); } },
    vertices: [{ x: 0, y: 0, get owner() { return unexpected(); } }, point(2, 2)],
  });
  Object.defineProperty(path, "relations", { get: unexpected });
  assert.equal(describeConnector(path, current, 1).summary,
    "Line from an unavailable endpoint to “Review”. It goes down-right.");
  Object.defineProperty(path, "vertices", { get: unexpected });
  assert.deepEqual(describeConnector(path, { ...current, readAccess: false }, 1),
    { summary: "Path unavailable.", detail: null });
});

test("invalid budgets, arrow placement and malformed geometry fail without partial output", () => {
  for (const budget of [-1, 1.5, 17, "2", NaN, Infinity]) {
    assert.throws(() => describeConnector(line(), current, budget), /bend limit/);
  }
  assert.throws(() => describeConnector(line({ arrow: "unknown" }), current), /arrow/);
  for (const vertices of [null, [], new Array(2), Array(10_001).fill(point(0, 0)),
    [point("0", 1)], [point(1, Infinity)], [point(0, 0), point(0, 1), point(1, 1), point(NaN, 1)],
    [point(-Number.MAX_VALUE, 0), point(Number.MAX_VALUE, 0)]]) {
    assert.throws(() => describeConnector(line({ vertices }), current, 1), /vertices/);
  }
});
