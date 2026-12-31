import assert from "node:assert/strict";
import { test } from "node:test";
import { createColorPicker, MIXED_SELECTION } from "./color-picker.mjs";

function element(tagName, document) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let content = "";
  return {
    tagName,
    children,
    value: "",
    hidden: false,
    disabled: false,
    type: "",
    get textContent() { return content || children.map((child) => child.textContent).join(""); },
    set textContent(value) { content = String(value); children.length = 0; },
    appendChild(child) { children.push(child); child.parent = this; return child; },
    focus() { document.activeElement = this; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    addEventListener(type, callback) {
      const callbacks = listeners.get(type) ?? [];
      callbacks.push(callback);
      listeners.set(type, callbacks);
    },
    dispatch(type) { for (const callback of listeners.get(type) ?? []) callback({ target: this }); },
    get options() { return children; },
  };
}

function fixture({ kind = "background", value = "transparent", canApply = () => true } = {}) {
  const document = { activeElement: null, createElement: (tagName) => element(tagName, document) };
  const root = element("section");
  const applied = [];
  const picker = createColorPicker({
    document,
    root,
    kind,
    palette: [
      { value: "#112233", name: "Ink" },
      { value: "#ddeeff", name: "Cloud" },
    ],
    value,
    canApply,
    onApply: (next) => applied.push(next),
  });
  return { picker, root, applied, document };
}

function hasHiddenAncestor(node) {
  for (let current = node; current; current = current.parent) {
    if (current.hidden) return true;
  }
  return false;
}

function choose(picker, value) {
  picker.select.value = value;
  picker.select.dispatch("change");
}

test("requires unique canonical palette values, names, and legal stroke values", () => {
  const document = { createElement: element };
  const root = element("section");
  const common = { document, root, kind: "stroke", value: "#112233", canApply: () => true, onApply() {} };
  assert.throws(() => createColorPicker({ ...common, palette: [
    { value: "#112233", name: "Ink" }, { value: "#112233", name: "Also ink" },
  ] }), /unique/);
  assert.throws(() => createColorPicker({ ...common, palette: [{ value: "#112233", name: " " }] }), /nonempty name/);
  assert.throws(() => createColorPicker({ ...common, value: "transparent", palette: [] }), /stroke cannot be transparent/);
  assert.throws(() => createColorPicker({ ...common, palette: [{ value: "red", name: "Red" }] }), /canonical color/);
  assert.throws(() => createColorPicker({ ...common, palette: Array.from({ length: 33 }, (_, i) => ({ value: `#${i.toString(16).padStart(6, "0")}`, name: `Color ${i}` })) }), /at most 32/);
});

test("text and accessible name identify transparent, mixed, and named selected values", () => {
  const transparent = fixture();
  assert.match(transparent.picker.inspect().label, /Transparent background/);
  assert.match(transparent.picker.select.getAttribute("aria-label"), /current value: Transparent background/);
  assert.ok(transparent.picker.select.options.some((option) => option.textContent === "Transparent background"));
  const mixed = fixture({ value: MIXED_SELECTION });
  assert.equal(mixed.picker.inspect().label, "Mixed selection");
  assert.match(mixed.picker.select.getAttribute("aria-label"), /Mixed selection/);
  const selected = fixture({ value: "#112233" });
  assert.equal(selected.picker.inspect().label, "Ink");
  assert.match(selected.picker.select.getAttribute("aria-label"), /current value: Ink/);
});

test("an out-of-palette current value stays inspectable and a draft is separate until confirm", () => {
  const item = fixture({ value: "#aabbcc" });
  assert.equal(item.picker.inspect().label, "Current color #aabbcc, outside this palette");
  assert.match(item.picker.select.getAttribute("aria-label"), /outside this palette/);
  assert.deepEqual(item.applied, []);
  item.picker.open();
  choose(item.picker, "#112233");
  assert.equal(item.picker.inspect().draft, "#112233");
  assert.deepEqual(item.applied, []);
  item.picker.confirm.dispatch("click");
  assert.deepEqual(item.applied, ["#112233"]);
  assert.equal(item.picker.inspect().value, "#112233");
  assert.match(item.picker.select.getAttribute("aria-label"), /current value: Ink/);
});

test("cancel clears the draft without applying it", () => {
  const item = fixture();
  item.picker.open();
  choose(item.picker, "#ddeeff");
  item.picker.cancel.dispatch("click");
  assert.deepEqual(item.applied, []);
  assert.equal(item.picker.inspect().value, "transparent");
  assert.equal(item.picker.inspect().draft, undefined);
  assert.equal(item.picker.panel.hidden, true);
  assert.match(item.picker.status.textContent, /Selection cancelled/);
});

test("completion feedback remains outside the hidden panel on Apply and Cancel", () => {
  for (const action of ["confirm", "cancel"]) {
    const item = fixture();
    item.picker.open();
    if (action === "confirm") choose(item.picker, "#112233");
    item.picker[action].dispatch("click");
    assert.equal(item.picker.status.parent, item.root);
    assert.equal(hasHiddenAncestor(item.picker.status), false);
    assert.match(item.picker.status.textContent, action === "confirm" ? /Applied: Ink/ : /Selection cancelled/);
  }
});

test("Apply and Cancel restore focus to the surviving launcher", () => {
  for (const action of ["confirm", "cancel"]) {
    const item = fixture();
    item.picker.open();
    if (action === "confirm") choose(item.picker, "#112233");
    item.document.activeElement = item.picker[action];
    item.picker[action].dispatch("click");
    assert.equal(item.document.activeElement, item.picker.launcher);
    assert.equal(hasHiddenAncestor(item.document.activeElement), false);
  }
});

test("permission loss before confirmation refuses without applying the draft", () => {
  let permitted = true;
  const item = fixture({ canApply: () => permitted });
  item.picker.open();
  choose(item.picker, "#112233");
  permitted = false;
  item.picker.confirm.dispatch("click");
  assert.deepEqual(item.applied, []);
  assert.equal(item.picker.inspect().value, "transparent");
  assert.equal(item.picker.inspect().draft, "#112233");
  assert.equal(item.picker.panel.hidden, false);
  assert.match(item.picker.status.textContent, /Permission is unavailable/);
});

test("inspection does not open or mutate the control", () => {
  const item = fixture({ kind: "stroke", value: "#112233" });
  const snapshot = item.picker.inspect();
  assert.deepEqual(snapshot, { kind: "stroke", value: "#112233", label: "Ink", open: false, draft: undefined });
  assert.equal(item.picker.panel.hidden, true);
  assert.deepEqual(item.applied, []);
});
