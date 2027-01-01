import assert from "node:assert/strict";
import test from "node:test";
import { createToolChoice } from "./tool-choice.mjs";

class SyntheticElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.parentElement = null;
    this.ownerDocument = null;
    this.textContent = "";
    this.disabled = false;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  append(...children) {
    for (const child of children) {
      child.parentElement = this;
      child.ownerDocument = this.ownerDocument;
      this.children.push(child);
    }
  }

  replaceChildren(...children) {
    if (this.children.includes(this.ownerDocument.activeElement)) {
      this.ownerDocument.activeElement = null;
    }
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  click() {
    for (const listener of this.listeners.get("click") ?? []) {
      listener({ type: "click", currentTarget: this, preventDefault() {} });
    }
  }
}

function createDocument() {
  const document = {
    activeElement: null,
    createElement(tagName) {
      const element = new SyntheticElement(tagName);
      element.ownerDocument = document;
      return element;
    },
  };
  return document;
}

const baseTools = [
  { id: "select", label: "Select tool" },
  { id: "rectangle", label: "Rectangle tool" },
  { id: "freehand", label: "Freehand tool" },
];

function setup(options = {}) {
  const document = createDocument();
  const root = document.createElement("div");
  const activations = [];
  const adapter = createToolChoice({
    root,
    tools: baseTools,
    selectedTool: "select",
    onActivate: (id) => activations.push(id),
    ...options,
  });
  const control = (id) => root.children.find((child) => child.getAttribute("data-tool-id") === id);
  return { adapter, root, document, activations, control };
}

test("exposes a named group with independently pressed controls", () => {
  const { root, control } = setup();

  assert.equal(root.getAttribute("role"), "group");
  assert.equal(root.getAttribute("aria-label"), "Drawing tools");
  assert.deepEqual(root.children.map((button) => button.getAttribute("aria-label")), [
    "Select tool",
    "Rectangle tool",
    "Freehand tool",
  ]);
  assert.equal(control("select").getAttribute("aria-pressed"), "true");
  assert.equal(control("rectangle").getAttribute("aria-pressed"), "false");
});

test("pointer and keyboard button activation select the same tool without moving focus", () => {
  const { adapter, document, control, activations } = setup();
  const rectangle = control("rectangle");
  rectangle.focus();

  rectangle.click(); // Native buttons synthesize click for pointer and keyboard activation.
  assert.equal(adapter.selectedTool, "rectangle");
  assert.equal(control("rectangle").getAttribute("aria-pressed"), "true");
  assert.equal(control("select").getAttribute("aria-pressed"), "false");
  assert.equal(document.activeElement, rectangle);
  assert.deepEqual(activations, ["rectangle"]);

  rectangle.click();
  assert.equal(adapter.selectedTool, "rectangle", "repeated activation keeps one selected tool");
  assert.deepEqual(activations, ["rectangle", "rectangle"], "each explicit activation is delivered once");
});

test("viewer transition keeps focus and navigation, blocks drawing, and restoration is inert", () => {
  const { adapter, document, root, control, activations } = setup();
  const rectangle = control("rectangle");
  rectangle.focus();

  adapter.setCanDraw(false);
  assert.equal(document.activeElement, rectangle);
  assert.equal(root.getAttribute("aria-label"), "Drawing tools");
  assert.equal(control("select").getAttribute("aria-disabled"), "true");
  rectangle.click();
  assert.deepEqual(activations, []);
  assert.equal(adapter.selectedTool, "select");

  adapter.setCanDraw(true);
  assert.equal(control("select").getAttribute("aria-disabled"), "false");
  assert.equal(document.activeElement, rectangle);
  assert.deepEqual(activations, [], "restored permission must not activate or start a gesture");
});

test("unavailable control cannot change selection or emit an activation", () => {
  const { adapter, control, activations } = setup();
  adapter.setCanDraw(false);
  control("freehand").click();

  assert.equal(adapter.selectedTool, "select");
  assert.deepEqual(activations, []);
});

test("removing the selected tool clears selection without activating another tool", () => {
  const { adapter, control, activations } = setup();
  control("rectangle").click();
  adapter.setTools([baseTools[0], baseTools[2]]);

  assert.equal(adapter.selectedTool, null);
  assert.equal(control("rectangle"), undefined);
  assert.equal(control("select").getAttribute("aria-pressed"), "false");
  assert.deepEqual(activations, ["rectangle"]);
});

test("refreshing the tool list preserves focus on the same tool ID", () => {
  const { adapter, document, root, control } = setup();
  const rectangle = control("rectangle");
  rectangle.focus();

  adapter.setTools([
    { id: "select", label: "Select tool" },
    { id: "rectangle", label: "Updated rectangle tool" },
    { id: "freehand", label: "Freehand tool" },
  ]);

  assert.notEqual(control("rectangle"), rectangle, "refresh creates replacement controls");
  assert.equal(control("rectangle").textContent, "Updated rectangle tool");
  assert.equal(document.activeElement, control("rectangle"));
  assert.equal(document.activeElement.parentElement, root);
});

test("removing a focused tool moves focus to its next neighbor or the group", () => {
  const { adapter, document, root, control } = setup();
  control("rectangle").focus();
  adapter.setTools([baseTools[0], baseTools[2]]);
  assert.equal(document.activeElement, control("freehand"));

  control("freehand").focus();
  adapter.setTools([baseTools[0]]);
  assert.equal(document.activeElement, control("select"), "uses the previous last control when no next control exists");

  control("select").focus();
  adapter.setTools([]);
  assert.equal(document.activeElement, root, "an empty group is the deterministic focus fallback");
  assert.equal(root.getAttribute("tabindex"), "-1");
});

test("empty groups remain named and safely expose no selected control", () => {
  const { adapter, root, activations } = setup();
  adapter.setTools([]);

  assert.equal(root.getAttribute("role"), "group");
  assert.equal(root.getAttribute("aria-label"), "Drawing tools");
  assert.equal(root.children.length, 0);
  assert.equal(adapter.selectedTool, null);
  assert.deepEqual(activations, []);
});

test("independent toolbars keep their own selection and permission state", () => {
  const first = setup();
  const second = setup({ selectedTool: "freehand" });
  first.control("rectangle").click();
  second.adapter.setCanDraw(false);

  assert.equal(first.adapter.selectedTool, "rectangle");
  assert.equal(first.control("rectangle").getAttribute("aria-disabled"), "false");
  assert.equal(second.adapter.selectedTool, "freehand");
  assert.equal(second.control("freehand").getAttribute("aria-disabled"), "true");
  assert.deepEqual(first.activations, ["rectangle"]);
  assert.deepEqual(second.activations, []);
});

test("rejects duplicate tool IDs before changing rendered controls", () => {
  const { adapter, root } = setup();
  const before = [...root.children];

  assert.throws(() => adapter.setTools([{ id: "duplicate", label: "One" }, { id: "duplicate", label: "Two" }]), /unique/);
  assert.deepEqual(root.children, before);
});
