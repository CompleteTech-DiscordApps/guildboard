import assert from "node:assert/strict";
import test from "node:test";
import { createOutlineBatchStyleReview } from "./outline-batch-style-review.mjs";

// Synthetic event and focus observations only. Dispatch even on disabled or
// detached controls to exercise the handlers independently of browser guards.
class Element extends EventTarget {
  children = [];
  attributes = new Map();
  textContent = "";
  constructor(tag, document) {
    super();
    this.tag = tag;
    this.document = document;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key); }
  focus() { this.document.activeElement = this; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
  fire(type, props) {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    this.dispatchEvent(event);
    return event;
  }
}

function shape(id, overrides = {}) {
  return {
    id, type: "rectangle", elementRevision: "3", strokeColor: "#122334",
    backgroundColor: "#eeeeee", opacity: 0, strokeWidth: 2, groupIds: ["group"],
    ...overrides,
  };
}

function setup(scene = [
  shape("a", { boundTextId: "b" }),
  shape("hidden", { visible: false }),
  shape("b", { type: "text", text: "Keep me", containerId: "a", backgroundColor: "transparent" }),
  { id: "c", type: "line", elementRevision: "2", opacity: 0, points: [[1, 3], [4, 6]] },
  shape("d"),
]) {
  const document = { createElement(tag) { return new Element(tag, this); } };
  const root = document.createElement("section");
  const current = { boardId: "board", lineageId: "lineage", revision: "9", access: "editor", scene };
  const confirmed = [];
  const session = createOutlineBatchStyleReview({
    document, root, readCurrent: () => current, onConfirm: preview => confirmed.push(preview),
  });
  const find = predicate => root.all().find(predicate);
  const button = label => find(node => node.tag === "button" && node.textContent === label);
  const input = name => find(node => node.tag === "input" && node.name === name);
  const form = find(node => node.tag === "form");
  const status = find(node => node.getAttribute("role") === "status");
  const select = (type, id) => session.select({ type, id });
  function edit(name, value) {
    const field = input(name);
    field.value = value;
    field.fire("input");
  }
  function review() {
    assert.equal(form.fire("submit").defaultPrevented, true);
    return button("Confirm change");
  }
  return { session, document, root, current, confirmed, find, button, input, form, status, select, edit, review };
}

test("native descriptions distinguish unavailable, mixed and shared, including zero", () => {
  const { input, find, select, review, session, confirmed } = setup();
  const description = name => {
    const field = input(name);
    assert.ok(find(node => node.tag === "label" && node.htmlFor === field.id)?.textContent);
    return find(node => node.id === field.getAttribute("aria-describedby")).textContent;
  };
  assert.match(description("strokeWidth"), /unavailable/i);
  assert.equal(input("strokeWidth").disabled, true);
  select("collapse", "a");
  assert.deepEqual(select("extend", "c").state.selectedIds, ["a", "b", "c"]);
  assert.match(description("backgroundColor"), /mixed/i);
  assert.equal(input("backgroundColor").value, "");
  assert.match(description("opacity"), /shared.*0/i);
  assert.equal(input("opacity").value, "0");
  assert.equal(review(), undefined);
  assert.equal(session.getPreview(), null);
  select("collapse", "c");
  assert.match(description("backgroundColor"), /unavailable/i);
  assert.equal(input("backgroundColor").disabled, true);
  select("collapse", "b");
  assert.match(description("backgroundColor"), /shared.*transparent/i);
  assert.deepEqual(confirmed, []);
});

test("untouched fields, clearing a mixed input and returning to a shared value never apply", () => {
  const { select, edit, review, confirmed, input, status } = setup();
  select("collapse", "a");
  select("extend", "c");
  input("strokeWidth").value = "10"; // No user edit event.
  assert.equal(review(), undefined);
  edit("opacity", "40");
  edit("opacity", "0");
  assert.equal(review(), undefined);
  assert.match(status.textContent, /0 affected/i);
  edit("backgroundColor", "#012345");
  edit("backgroundColor", "");
  assert.equal(review(), undefined);
  assert.deepEqual(confirmed, []);
});

test("explicit transparent reset previews actual changes and skips unsupported objects", () => {
  const { select, button, review, session, current, confirmed, status, input } = setup();
  const before = structuredClone(current.scene);
  select("collapse", "a");
  select("extend", "c");
  button("Reset background color to transparent").fire("click");
  assert.equal(input("opacity").disabled, true);
  const confirm = review();
  assert.match(status.textContent, /background color.*transparent.*1 affected.*1 unsupported/i);
  assert.deepEqual(confirmed, []);
  const expected = [{ ...before[0], backgroundColor: "transparent" }];
  const preview = session.getPreview();
  assert.deepEqual(preview, expected);
  preview[0].groupIds.push("tamper");
  preview[0].id = "d";
  select("focus", "d");
  confirm.fire("click");
  confirm.fire("click");
  assert.deepEqual(confirmed, [expected]);
  confirmed[0][0].groupIds.length = 0;
  assert.deepEqual(current.scene, before);
  assert.equal(session.getPreview(), null);
});

test("one property changes across heterogeneous rows without copying styles between them", () => {
  const { current, select, edit, review, status, confirmed } = setup();
  const before = structuredClone(current.scene);
  select("collapse", "a");
  select("extend", "c");
  edit("opacity", "75");
  const confirm = review();
  assert.match(status.textContent, /3 affected.*0 unsupported/);
  confirm.fire("click");
  assert.deepEqual(confirmed[0], [before[0], before[2], before[3]].map(row => ({ ...row, opacity: 75 })));
  confirmed[0][2].points[0][0] = 99;
  assert.deepEqual(current.scene, before);
});

test("a detached confirmation cannot target a replacement selection or a later review", () => {
  const { select, edit, review, session, confirmed } = setup();
  select("collapse", "a");
  edit("strokeWidth", "3");
  const old = review();
  select("collapse", "d");
  assert.equal(session.getPreview(), null);
  assert.equal(review(), undefined);
  edit("strokeWidth", "4");
  const replacement = review();
  old.fire("click");
  assert.deepEqual(confirmed, []);
  edit("strokeWidth", "5");
  replacement.fire("click");
  assert.deepEqual(confirmed, []);
  review().fire("click");
  assert.deepEqual(confirmed, [[shape("d", { strokeWidth: 5 })]]);
});

test("selection changes invalidate review even when the same IDs return", () => {
  const { select, edit, review, confirmed } = setup();
  select("collapse", "a");
  edit("opacity", "100");
  const old = review();
  select("toggle", "c");
  select("toggle", "c");
  old.fire("click");
  assert.deepEqual(confirmed, []);
});

test("fresh accepted scope, revision and membership are checked at activation", () => {
  for (const change of [
    view => { view.revision = "10"; },
    view => { view.revision = "09"; },
    view => { view.boardId = "other"; },
    view => { view.lineageId = "restored"; },
    view => { view.scene[0].elementRevision = "4"; },
    view => { view.scene[0].visible = false; },
    view => { view.scene[0].isDeleted = true; },
    view => { view.scene.shift(); },
    view => { view.scene.push(shape("a")); },
  ]) {
    const { current, select, edit, review, confirmed, session } = setup();
    select("collapse", "a");
    select("extend", "b");
    edit("strokeWidth", "3");
    const old = review();
    change(current);
    const before = structuredClone(current);
    old.fire("click");
    assert.deepEqual(confirmed, [], String(change));
    assert.deepEqual(current, before);
    assert.equal(session.getPreview(), null);
  }
});

test("cancel and Escape clear the draft, restore focus and invalidate confirmation", () => {
  for (const escape of [false, true]) {
    const { document, form, select, edit, input, button, review, confirmed } = setup();
    select("collapse", "a");
    edit("strokeColor", "#123456");
    const old = review();
    if (escape) assert.equal(form.fire("keydown", { key: "Escape" }).defaultPrevented, true);
    else button("Cancel").fire("click");
    assert.equal(document.activeElement, input("strokeColor"));
    assert.equal(input("strokeColor").value, "#122334");
    old.fire("click");
    assert.equal(review(), undefined);
    assert.deepEqual(confirmed, []);
  }
});

test("write loss leaves read-only descriptions and read loss withdraws protected state", () => {
  for (const access of ["viewer", "unavailable", undefined]) {
    const { current, root, session, select, edit, input, review, confirmed } = setup();
    select("collapse", "a");
    edit("strokeColor", "#123456");
    const old = review();
    current.access = access;
    session.refresh();
    assert.equal(session.getPreview(), null);
    assert.equal(input("strokeColor").disabled, true);
    assert.equal(input("strokeColor").value, access === "viewer" ? "#122334" : "");
    const text = root.all().map(node => node.textContent).join(" ");
    if (access === "viewer") assert.match(text, /read.only/i);
    else assert.doesNotMatch(text, /#122334|#123456|affected|selected/i);
    old.fire("click");
    current.access = "editor";
    session.refresh();
    old.fire("click");
    assert.deepEqual(confirmed, []);
  }
});

test("withdrawal between review and click blocks confirmation without a refresh", () => {
  const { current, select, edit, review, confirmed, session } = setup();
  select("collapse", "a");
  edit("strokeWidth", "5");
  const confirm = review();
  current.access = "viewer";
  confirm.fire("click");
  assert.deepEqual(confirmed, []);
  assert.equal(session.getPreview(), null);
});

test("invalid fields cannot reuse a preview or silently become zero", () => {
  for (const [name, value] of [["strokeColor", "transparent"], ["opacity", ""],
    ["opacity", "101"], ["strokeWidth", "0"], ["backgroundColor", "red"]]) {
    const { select, edit, document, input, review, confirmed, session } = setup();
    select("collapse", "a");
    edit(name, name.endsWith("Color") ? "#012345" : "1");
    const old = review();
    edit(name, value);
    assert.equal(review(), undefined);
    assert.equal(document.activeElement, input(name));
    assert.equal(input(name).getAttribute("aria-invalid"), "true");
    old.fire("click");
    assert.equal(session.getPreview(), null);
    assert.deepEqual(confirmed, []);
  }
});

test("review lists changed objects as text and removes the list on read loss", () => {
  const { current, select, edit, review, find, session, document } = setup();
  select("collapse", "a");
  select("extend", "c");
  edit("backgroundColor", "transparent");
  const confirm = review();
  const list = find(node => node.tag === "ul");
  assert.deepEqual(list.children.map(node => node.textContent), ["a. Background color from #eeeeee to transparent."]);
  assert.equal(document.activeElement, confirm);
  current.access = "unavailable";
  session.refresh();
  assert.equal(find(node => node.tag === "li"), undefined);
  assert.equal(document.activeElement.getAttribute("role"), "status");
});

test("the preview uses the current accepted copy and cannot be retargeted via returned selection state", () => {
  const { current, select, edit, review, session } = setup();
  const result = select("collapse", "a");
  const original = current.scene;
  current.scene = structuredClone(original);
  original[0].groupIds.push("obsolete");
  result.state.selectedIds[0] = "d";
  edit("strokeWidth", "3");
  review();
  assert.deepEqual(session.getPreview(), [{ ...current.scene[0], strokeWidth: 3 }]);
});

test("an oversized batch is refused whole at review", () => {
  const rows = Array.from({ length: 101 }, (_, index) => shape(String(index)));
  const { select, edit, review, status, session, confirmed } = setup(rows);
  select("collapse", "0");
  select("extend", "100");
  edit("opacity", "60");
  assert.equal(review(), undefined);
  assert.match(status.textContent, /100/);
  assert.equal(session.getPreview(), null);
  assert.deepEqual(confirmed, []);
  assert.ok(rows.every(row => row.opacity === 0));
});

test("a replaced form cannot confirm an earlier selection", () => {
  const { root, document, current, select, edit, review, confirmed } = setup();
  select("collapse", "a");
  edit("opacity", "70");
  const old = review();
  const replacement = createOutlineBatchStyleReview({
    document, root, readCurrent: () => current, onConfirm: rows => confirmed.push(rows),
  });
  replacement.select({ type: "collapse", id: "d" });
  old.fire("click");
  assert.deepEqual(confirmed, []);
});

test("a failure reading the current view clears the review, even after recovery", () => {
  const { current, select, edit, review, session, confirmed } = setup();
  select("collapse", "a");
  edit("opacity", "30");
  const old = review();
  Object.defineProperty(current, "access", { configurable: true, get() { throw new Error("unavailable"); } });
  session.refresh();
  Object.defineProperty(current, "access", { value: "editor" });
  old.fire("click");
  assert.equal(session.getPreview(), null);
  assert.deepEqual(confirmed, []);
});
