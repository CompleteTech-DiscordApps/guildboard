import assert from "node:assert/strict";
import test from "node:test";
import { OutlineMeasurementSession } from "./measure-between-objects.mjs";
import { nextSpatialObject } from "./spatial-navigation.mjs";

function box(id, x, y, width = 10, height = 10, label = "Note") {
  return Object.freeze({ id, label, x, y, width, height });
}

const left = box("private-start", -10, 0);
const middle = box("private-middle", 5, 0);
const right = box("private-end", 20, -4, 14, 12);
const outline = Object.freeze([left, middle, right]);

function view(focus, changes = {}) {
  return Object.freeze({
    version: 1, authorized: true, access: "viewer",
    guildId: "private-guild", boardId: "private-board", lineageId: "private-lineage",
    actorUserId: "private-reader", policyGeneration: "2", revision: "9",
    outline, focusId: focus.id, ...changes,
  });
}

function compare(a, b) {
  const session = new OutlineMeasurementSession();
  const outline = [a, b];
  assert.equal(session.pin(view(a, { outline })).status, "pinned");
  return session.measure(view(b, { outline }));
}

test("a viewer can compare non-neighbours with identical names in either direction", () => {
  const session = new OutlineMeasurementSession();
  const selection = Object.freeze([middle.id]);
  assert.equal(nextSpatialObject(outline, left.id, "right").id, middle.id);
  assert.equal(nextSpatialObject(outline, right.id, "left").id, middle.id);

  const pin = session.pin(view(left, { selection }));
  assert.equal(pin.status, "pinned");
  assert.match(pin.announcement, /Note.*item 1/i);
  assert.doesNotMatch(JSON.stringify(pin), /private-/);
  const forward = session.measure(view(right, { selection }));
  assert.equal(forward.status, "measured");
  assert.equal(forward.direction, "right and above");
  assert.deepEqual(forward.x, { offset: 32, relation: "gap", distance: 20 });
  assert.deepEqual(forward.y, { offset: -3, relation: "overlap", distance: 8 });
  assert.match(forward.announcement, /Reference Note \(item 1\).*Focus Note \(item 3\)/);
  assert.match(forward.announcement, /right and above.*X offset \+32\.00, gap 20\.00.*Y offset -3\.00, overlap 8\.00/);
  assert.doesNotMatch(JSON.stringify(forward), /private-/);

  session.pin(view(right));
  const reverse = session.measure(view(left));
  assert.equal(reverse.direction, "left and below");
  assert.deepEqual(reverse.x, { ...forward.x, offset: -32 });
  assert.deepEqual(reverse.y, { ...forward.y, offset: 3 });
  assert.deepEqual(selection, [middle.id]);
});

test("nested bounds overlap by the inner span, including when centres coincide", () => {
  const outer = box("outer", -10, -20, 20, 40);
  const inner = box("inner", -3, -4, 6, 8);
  for (const result of [compare(outer, inner), compare(inner, outer)]) {
    assert.equal(result.direction, "centres coincide");
    assert.deepEqual(result.x, { offset: 0, relation: "overlap", distance: 6 });
    assert.deepEqual(result.y, { offset: 0, relation: "overlap", distance: 8 });
    assert.doesNotMatch(result.announcement, /bounds coincide/);
  }
});

test("returning to the reference differs from focusing a second object with identical bounds", () => {
  const session = new OutlineMeasurementSession();
  const twin = box("private-twin", -10, 0);
  const pair = { outline: [left, twin] };
  session.pin(view(left, pair));
  const result = session.measure(view(twin, pair));
  assert.equal(result.status, "measured");
  assert.match(result.announcement, /item 1.*item 2.*bounds coincide/i);
  assert.equal(session.measure(view(left, pair)).status, "pinned");
  assert.equal(session.clear().status, "cleared");
  assert.equal(session.measure(view(twin, pair)).status, "idle");
});

test("exact edge and corner contacts are distinct from gaps and overlaps", () => {
  const edge = compare(left, box("edge", 0, 0));
  assert.equal(edge.direction, "right");
  assert.deepEqual(edge.x, { offset: 10, relation: "touching", distance: 0 });
  assert.deepEqual(edge.y, { offset: 0, relation: "overlap", distance: 10 });
  const corner = compare(left, box("corner", 0, 10));
  assert.equal(corner.direction, "right and below");
  assert.equal(corner.x.relation, "touching");
  assert.equal(corner.y.relation, "touching");
  assert.match(corner.announcement, /X offset .*touching.*Y offset .*touching/);
});

test("translating both boxes far from the origin preserves small edge distances", () => {
  for (const origin of [0, 1e15, -1e15]) {
    const a = box("a", origin, origin, 0.2, 0.3);
    const b = box("b", origin + 0.25, origin + 0.25, 1, 1);
    for (const result of [compare(a, b), compare(b, a)]) {
      assert.equal(result.x.relation, "gap");
      assert.equal(result.y.relation, "overlap");
      assert.match(result.announcement, /gap 0\.05.*overlap 0\.05/);
    }
  }
});

test("tiny gaps and overlaps survive cancellation against a long span in either order", () => {
  const a = box("a", -1e-12, 1e-12, 100000, 100000);
  const b = box("b", 100000, 100000, 1, 1);
  for (const result of [compare(a, b), compare(b, a)]) {
    assert.equal(result.x.relation, "gap");
    assert.equal(result.y.relation, "overlap");
    assert.equal(result.x.distance, 1e-12);
    assert.equal(result.y.distance, 1e-12);
    assert.match(result.announcement, /gap under 0\.01.*overlap under 0\.01/);
  }
});

test("edge distances preserve a rounding tie and a gap of one hundredth in either order", () => {
  const a = box("a", -0.97, -0.01, 0.97, 100000);
  const b = box("b", 1.125, 100000, 1, 1);
  for (const result of [compare(a, b), compare(b, a)]) {
    assert.equal(result.x.distance, 1.125);
    assert.equal(result.y.distance, 0.01);
    assert.match(result.announcement, /gap 1\.13.*gap 0\.01/);
  }
});

test("nested spans keep a tiny centre offset and its direction in either order", () => {
  const outer = box("outer", -50000, 0, 100000);
  const inner = box("inner", -0.499999999999, 0, 1);
  const forward = compare(outer, inner);
  const reverse = compare(inner, outer);
  assert.equal(forward.direction, "right");
  assert.equal(reverse.direction, "left");
  assert.equal(forward.x.offset, inner.x + 0.5);
  assert.equal(reverse.x.offset, -forward.x.offset);
  assert.match(forward.announcement, /X offset positive, under 0\.01/);
  assert.match(reverse.announcement, /X offset negative, under 0\.01/);
});

test("unequal nested spans round exact centre ties away from zero in either order", () => {
  const inner = box("inner", -0.15, 0, 0.3);
  const outer = box("outer", -3.875, 0, 10);
  const forward = compare(inner, outer);
  const reverse = compare(outer, inner);
  assert.equal(forward.x.offset, 1.125);
  assert.equal(reverse.x.offset, -1.125);
  assert.match(forward.announcement, /X offset \+1\.13, overlap 0\.30/);
  assert.match(reverse.announcement, /X offset -1\.13, overlap 0\.30/);
});

test("speech distinguishes values just below a tie or a hundredth even when Numbers round up", () => {
  const a = box("a", 2 ** -60, 2 ** -61, 1, 1);
  const b = box("b", 2.125, 0.01, 1, 1);
  for (const result of [compare(a, b), compare(b, a)]) {
    assert.equal(result.x.distance, 1.125);
    assert.equal(Math.abs(result.y.offset), 0.01);
    assert.match(result.announcement, /X offset [+-]2\.12, gap 1\.12.*Y offset \w+, under 0\.01/);
  }
});

test("halving the smallest span difference still gives a direction for speech", () => {
  const a = box("a", 0, 0, Number.MIN_VALUE);
  const b = box("b", 0, 0, 2 * Number.MIN_VALUE);
  const forward = compare(a, b);
  const reverse = compare(b, a);
  assert.equal(forward.direction, "right");
  assert.equal(reverse.direction, "left");
  assert.match(forward.announcement, /X offset positive, under 0\.01/);
  assert.match(reverse.announcement, /X offset negative, under 0\.01/);
});

test("finite centre offsets survive an overflowing difference between starts", () => {
  const span = 2 ** 1023;
  const a = box("a", -span, 0, span);
  const b = box("b", span, 0, span / 2);
  const expected = { offset: 1.75 * span, relation: "gap", distance: span };
  assert.deepEqual(compare(a, b).x, expected);
  assert.deepEqual(compare(b, a).x, { ...expected, offset: -expected.offset });
});

test("report small separations and signed offsets before rounding can hide their signs", () => {
  for (const [x, relation] of [[0.001, "gap"], [-0.001, "overlap"]]) {
    const result = compare(left, box("near", x, -0.001));
    assert.equal(result.x.relation, relation);
    assert.equal(result.x.distance, 0.001);
    assert.equal(result.direction, "right and above");
    assert.match(result.announcement, new RegExp(`near touch.*${relation} under 0\\.01`));
    assert.match(result.announcement, /Y offset negative, under 0\.01/);
    assert.doesNotMatch(result.announcement, /touching|-0\.00|gap 0\.00|overlap 0\.00/);
  }
  const result = compare(left, box("fraction", 1.125, -1.125));
  assert.match(result.announcement, /board units.*nearest 0\.01.*ties away from zero/i);
  assert.match(result.announcement, /\+11\.13, gap 1\.13.*-1\.13, overlap 8\.88/);
});

test("focus, order, names and both objects' bounds follow the latest accepted outline", () => {
  const session = new OutlineMeasurementSession();
  session.pin(view(left));
  assert.equal(session.measure(view(middle)).x.offset, 15);
  assert.equal(session.measure(view(right)).x.offset, 32);
  const moved = [
    box(right.id, 2, 24, 10, 8, "Target"),
    box(left.id, 2, 3, 10, 7, "Origin"),
  ];
  const result = session.measure(view(right, { outline: moved, revision: "10" }));
  assert.match(result.announcement, /Origin \(item 2\).*Target \(item 1\)/);
  assert.equal(result.direction, "below");
  assert.deepEqual(result.x, { offset: 0, relation: "overlap", distance: 10 });
  assert.deepEqual(result.y, { offset: 21.5, relation: "gap", distance: 14 });
  assert.equal(session.measure(view(right)).status, "unavailable");
  assert.equal(session.measure(view(right, { revision: "11" })).status, "idle");
});

const unavailable = { status: "unavailable", announcement: "Measurement unavailable. Pin a reference to start." };

function assertWithdrawn(changes) {
  const session = new OutlineMeasurementSession();
  assert.equal(session.pin(view(left)).status, "pinned");
  const denied = view(right, changes);
  assert.deepEqual(session.measure(denied), unavailable);
  assert.equal(session.measure(view(right)).status, "idle");
}

test("a missing, deleted, hidden, unreadable or ambiguous reference cannot return on its own", () => {
  assertWithdrawn({ outline: [middle, right] });
  for (const change of [{ isDeleted: true }, { visible: false }, { readable: false }, { boardId: "other" }]) {
    assertWithdrawn({ outline: [{ ...left, ...change }, right] });
  }
  assertWithdrawn({ outline: [...outline, { ...left }] });
  assertWithdrawn({ outline: [left, { ...right, hidden: true }] });
  assertWithdrawn({ focusId: "absent" });
});

test("hidden rows do not affect public positions and ID placeholders are never spoken", () => {
  const session = new OutlineMeasurementSession();
  const outline = [
    { ...middle, hidden: true },
    { ...left, label: left.id },
    { ...right, label: middle.id },
  ];
  const pin = session.pin(view(left, { outline }));
  const result = session.measure(view(right, { outline }));
  assert.match(result.announcement, /Untitled \(item 1\).*Untitled \(item 2\)/);
  assert.doesNotMatch(JSON.stringify([pin, result]), /private-/);
});

test("uncertain row access withdraws either endpoint before reading its content", () => {
  for (const change of [{ readable: null }, { authorized: false }, { visible: "unknown" }]) {
    const restricted = { ...left, ...change, get label() { assert.fail("read restricted label"); } };
    const session = new OutlineMeasurementSession();
    assert.deepEqual(session.pin(view(left, { outline: [restricted] })), unavailable);
    assertWithdrawn({ outline: [restricted, right] });
    assertWithdrawn({ outline: [left, { ...right, ...change }] });
  }
});

test("a computed read denial withdraws the reference before reading its label or bounds", () => {
  let allowed = true;
  const reads = [];
  class Row {
    get readable() { return allowed; }
    get label() { reads.push("label"); return "Alpha"; }
    get x() { reads.push("x"); return left.x; }
  }
  const row = Object.assign(new Row(), { id: left.id, y: 0, width: 10, height: 10 });
  const outline = [row, right];
  const session = new OutlineMeasurementSession();
  assert.match(session.pin(view(row, { outline })).announcement, /Pinned Alpha/);
  reads.length = 0;
  allowed = false;
  assert.deepEqual(session.measure(view(right, { outline, revision: "10" })), unavailable);
  assert.deepEqual(reads, []);
  allowed = true;
  assert.equal(session.measure(view(right, { outline, revision: "11" })).status, "idle");
});

test("inherited restrictions and uncertain flags apply to either endpoint and to item positions", () => {
  for (const flags of [
    { hidden: true }, { available: undefined }, { get visible() { throw new Error(); } },
  ]) {
    const restricted = Object.assign(Object.create(flags), middle);
    assertWithdrawn({ outline: [left, restricted], focusId: middle.id });
    const session = new OutlineMeasurementSession();
    assert.deepEqual(session.pin(view(restricted, { outline: [restricted] })), unavailable);
    const rows = [restricted, left, right];
    assert.match(session.pin(view(left, { outline: rows })).announcement, /item 1/);
    assert.match(session.measure(view(right, { outline: rows })).announcement, /item 1.*item 2/);
  }
});

test("inherited scope mismatches also discard the pin", () => {
  for (const scope of [{ get boardId() { return "other"; } }, { policyGeneration: "1" }]) {
    assertWithdrawn({ outline: [Object.assign(Object.create(scope), left), right] });
    assertWithdrawn({ outline: [left, Object.assign(Object.create(scope), right)] });
  }
});

test("changing write access alone preserves a confirmed read-only comparison", () => {
  const session = new OutlineMeasurementSession();
  session.pin(view(left, { access: "editor" }));
  assert.equal(session.measure(view(right)).status, "measured");
});

test("withdraw on changed, missing or stale scope even with colliding object IDs", () => {
  for (const key of ["guildId", "boardId", "lineageId", "actorUserId", "policyGeneration"]) {
    for (const value of ["3", undefined, " "]) assertWithdrawn({ [key]: value });
  }
  for (const revision of ["8", "09", "18446744073709551616", 10, undefined]) {
    assertWithdrawn({ revision });
  }
  assertWithdrawn({ version: 2 });
});

test("lost or uncertain read access blocks pin and measurement without inspecting the outline", () => {
  const session = new OutlineMeasurementSession();
  for (const changes of [
    { authorized: false }, { authorized: undefined }, { authorized: "yes" },
    { access: "pending" }, { access: "unavailable" }, { access: undefined },
  ]) {
    const denied = { ...view(left, changes), get outline() { assert.fail("read denied outline"); } };
    assert.deepEqual(session.pin(denied), unavailable);
    assert.equal(session.pin(view(left, { access: "editor" })).status, "pinned");
    assert.deepEqual(session.measure(denied), unavailable);
    assert.equal(session.measure(view(right)).status, "idle");
  }
});

test("reject malformed or unrepresentable board geometry and discard a failed replacement pin", () => {
  for (const change of [
    { x: NaN }, { y: Infinity }, { height: "8" }, { width: 0 }, { height: -1 },
    { x: Number.MAX_VALUE, width: Number.MAX_VALUE },
  ]) {
    const outline = [left, { ...right, ...change }];
    assertWithdrawn({ outline });
    const session = new OutlineMeasurementSession();
    session.pin(view(left));
    assert.deepEqual(session.pin(view(right, { outline })), unavailable);
    assert.equal(session.measure(view(right)).status, "idle");
  }
  assert.deepEqual(compare(box("a", -1e308, 0, 1e307), box("b", 1e308, 0, 1e307)), unavailable);
});

test("bounded plain text uses row positions without falling back to internal IDs", () => {
  const result = compare({ ...left, label: undefined }, { ...right, label: "\n🙂".repeat(500) });
  assert.match(result.announcement, /item 1.*🙂.*….*item 2/);
  assert.ok(result.announcement.length < 400);
  assert.doesNotMatch(result.announcement, /private-|[\r\n]|\p{Surrogate}/u);
});
