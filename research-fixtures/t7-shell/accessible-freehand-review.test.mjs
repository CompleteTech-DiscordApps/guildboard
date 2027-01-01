import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleFreehandReview } from "./accessible-freehand-review.mjs";

class Element {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.parentElement = null;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) {
      if (child.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
      child.parentElement = null;
    }
    this.children = [];
    this.textContent = "";
    this.append(...nodes);
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  dispatch(type, event = {}) {
    event.target ??= this;
    event.currentTarget = this;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  focus() { this.ownerDocument.activeElement = this; }
  contains(node) { return node === this || this.children.some((child) => child.contains?.(node)); }
}

class Document {
  constructor() {
    this.activeElement = null;
    this.body = new Element("body", this);
  }
  createElement(tagName) { return new Element(tagName, this); }
}

const stroke = (id, points) => ({ id, points });

function setup(options = {}) {
  const document = new Document();
  const root = new Element("div", document);
  const fallback = new Element("h2", document);
  const review = createAccessibleFreehandReview({
    document,
    root,
    stroke: options.stroke ?? stroke("ink-a", [{ x: 0, y: 0 }, { x: 100, y: 0 }]),
    stepDistance: options.stepDistance ?? 25,
    visible: options.visible,
    focusFallback: fallback,
  });
  return { document, root, fallback, review };
}

function descendants(root) {
  return root.children.flatMap((node) => [node, ...descendants(node)]);
}

function button(root, label) {
  return descendants(root).find((node) => node.tagName === "BUTTON" && node.textContent === label);
}

test("repeated points do not stall distance interpolation or direction", () => {
  const { root, review } = setup({ stroke: stroke("repeats", [
    { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 },
  ]), stepDistance: 5 });
  assert.equal(review.getSnapshot().totalDistance, 10);
  button(root, "Next section").dispatch("click");
  assert.deepEqual(review.getSnapshot().position, { x: 5, y: 0 });
  assert.equal(review.getSnapshot().direction, "right");
  button(root, "Next section").dispatch("click");
  assert.deepEqual(review.getSnapshot().position, { x: 5, y: 5 });
  assert.equal(review.getSnapshot().direction, "down");
});

test("one-point and all-repeated strokes report stationary and disable travel controls", () => {
  for (const points of [[{ x: 3, y: 4 }], [{ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 4 }]]) {
    const { root, review } = setup({ stroke: stroke("mark", points) });
    assert.equal(review.getSnapshot().totalDistance, 0);
    assert.equal(review.getSnapshot().direction, "stationary");
    assert.match(descendants(root).find((node) => node.getAttribute("aria-label") === "Stroke overview").textContent,
      /1 positions/);
    for (const label of ["Go to start of stroke", "Previous section", "Next section", "Go to end of stroke"]) {
      assert.equal(button(root, label).disabled, true);
    }
  }
});

test("uneven sample spacing is measured by travelled distance, with bounded overview", () => {
  const points = Array.from({ length: 40 }, (_, index) => ({ x: index * index, y: 0 }));
  const { root, review } = setup({ stroke: stroke("uneven", points), stepDistance: 100 });
  const overview = descendants(root).find((node) => node.getAttribute("aria-label") === "Stroke overview");
  assert.equal((overview.textContent.match(/\(/g) ?? []).length, 8);
  button(root, "Next section").dispatch("click");
  assert.equal(review.getSnapshot().distance, 100);
  assert.deepEqual(review.getSnapshot().position, { x: 100, y: 0 });
  assert.match(descendants(root).find((node) => node.getAttribute("aria-label") === "Current stroke position").textContent,
    /100 of 1521 units travelled; 6\.57 percent complete/);
});

test("reversed movement reports its actual direction and progress", () => {
  const { root, review } = setup({ stroke: stroke("backward", [{ x: 10, y: 0 }, { x: 0, y: 0 }]), stepDistance: 5 });
  button(root, "Next section").dispatch("click");
  assert.deepEqual(review.getSnapshot().position, { x: 5, y: 0 });
  assert.equal(review.getSnapshot().direction, "left");
  assert.match(descendants(root).find((node) => node.getAttribute("aria-label") === "Current stroke position").textContent,
    /direction left; 5 of 10 units travelled; 50 percent complete/);
});

test("controls have explicit accessible names and endpoint navigation is bounded", () => {
  const { root, review } = setup({ stepDistance: 60 });
  for (const label of ["Go to start of stroke", "Previous section", "Next section", "Go to end of stroke"]) {
    assert.equal(button(root, label).getAttribute("aria-label"), label);
  }
  assert.equal(button(root, "Go to start of stroke").disabled, true);
  assert.equal(button(root, "Previous section").disabled, true);
  button(root, "Next section").dispatch("click");
  assert.equal(review.getSnapshot().distance, 60);
  button(root, "Next section").dispatch("click");
  assert.equal(review.getSnapshot().distance, 100);
  assert.equal(button(root, "Next section").disabled, true);
  assert.equal(button(root, "Go to end of stroke").disabled, true);
  button(root, "Previous section").dispatch("click");
  assert.equal(review.getSnapshot().distance, 40);
});

test("resampling same stroke preserves distance, replacement resets it", () => {
  const { root, review } = setup({ stepDistance: 40 });
  button(root, "Next section").dispatch("click");
  review.update({ stroke: stroke("ink-a", [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 80, y: 0 }, { x: 100, y: 0 }]) });
  assert.equal(review.getSnapshot().distance, 40);
  assert.deepEqual(review.getSnapshot().position, { x: 40, y: 0 });
  review.update({ stroke: stroke("ink-b", [{ x: 5, y: 5 }, { x: 5, y: 55 }]) });
  assert.equal(review.getSnapshot().distance, 0);
  assert.deepEqual(review.getSnapshot().position, { x: 5, y: 5 });
});

test("visibility loss clears distance and returns focus to the supplied fallback", () => {
  const { root, fallback, review } = setup({ stepDistance: 40 });
  button(root, "Next section").dispatch("click");
  const next = button(root, "Next section");
  next.focus();
  review.update({ visible: false });
  assert.equal(review.getSnapshot().distance, 0);
  assert.equal(review.getSnapshot().visible, false);
  assert.equal(root.children[0].hidden, true);
  assert.equal(review.getSnapshot().position.x, 0);
  assert.equal(fallback.ownerDocument.activeElement, fallback);
});

test("focus moves to an available control when the focused boundary control disables", () => {
  const { document, root } = setup({ stepDistance: 100 });
  const next = button(root, "Next section");
  next.focus();
  next.dispatch("click");
  assert.equal(next.disabled, true);
  assert.equal(document.activeElement, button(root, "Previous section"));
});

test("navigation updates one status message and never lists raw source samples", () => {
  const points = Array.from({ length: 200 }, (_, index) => ({ x: index, y: index % 2 }));
  const { root } = setup({ stroke: stroke("many", points), stepDistance: 10 });
  const status = descendants(root).find((node) => node.getAttribute("role") === "status");
  const overview = descendants(root).find((node) => node.getAttribute("aria-label") === "Stroke overview");
  assert.ok(overview.textContent.length < 250);
  assert.equal((overview.textContent.match(/\(/g) ?? []).length, 8);
  button(root, "Next section").dispatch("click");
  assert.equal(status.textContent, "Moved to 10 units travelled.");
});
