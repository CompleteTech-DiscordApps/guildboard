import assert from "node:assert/strict";
import test from "node:test";
import { mountAccessibleImageInspector } from "./accessible-image-inspector.mjs";

class FakeElement {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.document = document;
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.textContent = "";
    this.disabled = false;
    this.value = "";
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(name, callback) {
    const callbacks = this.listeners.get(name) ?? new Set();
    callbacks.add(callback);
    this.listeners.set(name, callbacks);
  }
  removeEventListener(name, callback) { this.listeners.get(name)?.delete(callback); }
  append(...children) {
    for (const child of children) { child.parent = this; this.children.push(child); }
  }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  focus() { this.document.activeElement = this; }
  dispatch(name, event = {}) {
    if ((name === "click" || name === "keydown") && this.disabled) return;
    for (const callback of this.listeners.get(name) ?? []) callback({ type: name, target: this, ...event });
    // Native buttons synthesize click for Enter and Space. Model that browser behavior here.
    if (this.tagName === "BUTTON" && name === "keydown" && ["Enter", " "].includes(event.key)) this.dispatch("click");
  }
  click() { this.dispatch("click"); }
}

class FakeDocument {
  constructor() { this.activeElement = null; }
  createElement(tagName) { return new FakeElement(tagName, this); }
}

function find(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children) { const found = find(child, predicate); if (found) return found; }
  return undefined;
}

function setup(objects = [], options = {}) {
  const document = new FakeDocument();
  const container = document.createElement("main");
  const inspector = mountAccessibleImageInspector({ document, container, boardId: "board-a", objects, ...options });
  const text = (label) => find(inspector.element, (element) => element.getAttribute("aria-label") === label)?.textContent;
  return { document, container, inspector, text };
}

const image = (id, overrides = {}) => ({ id, label: `Image ${id}`, description: `Description ${id}`, width: 640, height: 480, loadState: "loaded", ...overrides });

test("duplicate labels remain distinguishable and description, dimensions, and load state are separate", () => {
  const f = setup([image("a", { label: "Photo" }), image("b", { label: "Photo", description: "", width: null, loadState: "pending" })]);
  assert.equal(f.text("Object label"), "Photo (image 1 of 2)");
  assert.equal(f.text("Description"), "Description a");
  assert.equal(f.text("Dimensions"), "640 × 480 pixels");
  assert.equal(f.text("Image loading state"), "Loaded");
  f.inspector.nextButton.click();
  assert.equal(f.text("Object label"), "Photo (image 2 of 2)");
  assert.equal(f.text("Description"), "No description provided.");
  assert.equal(f.text("Dimensions"), "Dimensions unavailable");
  assert.equal(f.text("Image loading state"), "Loading");
});

test("empty lists and unavailable objects have explicit states and disabled navigation", () => {
  const f = setup([]);
  assert.equal(f.inspector.getState().focusedId, null);
  assert.equal(f.text("Image loading state"), "");
  assert.equal(f.inspector.nextButton.disabled, true);
  f.inspector.setObjects([image("a", { loadState: "unavailable" })]);
  assert.equal(f.text("Image loading state"), "Image unavailable");
});

test("reordering keeps the focused identity; removal selects the item now at its old position", () => {
  const f = setup([image("a"), image("b"), image("c")]);
  f.inspector.nextButton.click();
  f.inspector.setObjects([image("c"), image("b"), image("a")]);
  assert.equal(f.inspector.getState().focusedId, "b");
  assert.equal(f.text("Description"), "Description b");
  f.inspector.setObjects([image("c"), image("a")]);
  assert.equal(f.inspector.getState().focusedId, "a");
});

test("description replies from a prior board or replaced object generation are ignored", () => {
  const f = setup([image("a", { description: null })]);
  const oldBoardRequest = f.inspector.beginDescriptionRequest("a");
  f.inspector.setBoard("board-b", [image("a", { description: null })]);
  assert.equal(f.inspector.resolveDescription(oldBoardRequest, "stale board description"), false);
  assert.equal(f.text("Description"), "No description provided.");

  const oldObjectRequest = f.inspector.beginDescriptionRequest("a");
  f.inspector.setObjects([image("a", { description: null })]);
  assert.equal(f.inspector.resolveDescription(oldObjectRequest, "stale object description"), false);
  assert.equal(f.inspector.resolveDescription(f.inspector.beginDescriptionRequest("a"), "Current description"), true);
  assert.equal(f.text("Description"), "Current description");
});

test("markup-like descriptions are rendered as literal text and no source filename is exposed", () => {
  const f = setup([image("a", { label: "Chart", description: "<img src=x onerror=alert(1)>", filename: "private-name.png" })]);
  assert.equal(f.text("Description"), "<img src=x onerror=alert(1)>");
  assert.equal(find(f.inspector.element, (element) => element.tagName === "IMG"), undefined);
  assert.doesNotMatch(f.inspector.element.children.map((element) => element.textContent).join(" "), /private-name\.png/);
});

test("read access loss withdraws details and rejects a pending delayed description", () => {
  const f = setup([image("a", { label: "Private image", description: "Private caption" })]);
  const request = f.inspector.beginDescriptionRequest("a");
  f.inspector.setReadAccess(false);
  assert.equal(f.inspector.resolveDescription(request, "Late private caption"), false);
  assert.equal(f.inspector.getState().object, null);
  assert.equal(f.text("Object label"), "");
  assert.equal(f.text("Description"), "");
  assert.equal(f.inspector.element.children[0].textContent, "Image object unavailable");
});

test("read access restoration does not accept descriptions requested before revocation", () => {
  const f = setup([image("a", { description: "Current caption" })]);
  const request = f.inspector.beginDescriptionRequest("a");
  f.inspector.setReadAccess(false);
  f.inspector.setReadAccess(true);
  assert.equal(f.inspector.resolveDescription(request, "Late private caption"), false);
  assert.equal(f.text("Description"), "Current caption");
});

test("regaining read access restores the first mounted image and navigation", () => {
  const f = setup([image("a"), image("b")]);
  f.inspector.setReadAccess(false);
  assert.equal(f.inspector.getState().focusedId, null);
  assert.equal(f.inspector.element.children[1].textContent, "Read access unavailable");
  f.inspector.setReadAccess(true);
  assert.equal(f.inspector.getState().focusedId, "a");
  assert.equal(f.text("Object label"), "Image a");
  assert.equal(f.inspector.element.children[1].textContent, "Image 1 of 2");
  assert.equal(f.inspector.nextButton.disabled, false);
  f.inspector.nextButton.click();
  assert.equal(f.inspector.getState().focusedId, "b");
  assert.equal(f.inspector.element.children[1].textContent, "Image 2 of 2");
});

test("native navigation buttons support keyboard-only stepping", () => {
  const f = setup([image("a"), image("b")]);
  const next = f.inspector.nextButton;
  assert.equal(next.tagName, "BUTTON");
  assert.equal(next.type, "button");
  assert.equal(next.getAttribute("aria-label"), "Next image object");
  next.focus();
  next.dispatch("keydown", { key: "Enter" });
  assert.equal(f.inspector.getState().focusedId, "b");
  assert.equal(f.document.activeElement, next);
  f.inspector.previousButton.focus();
  f.inspector.previousButton.dispatch("keydown", { key: " " });
  assert.equal(f.inspector.getState().focusedId, "a");
});

test("focus moves to the inspector heading before focused navigation is disabled", () => {
  const single = setup([image("a"), image("b")]);
  const heading = single.inspector.element.children[0];
  assert.equal(heading.tabIndex, -1);
  single.inspector.nextButton.focus();
  single.inspector.setObjects([image("a")]);
  assert.equal(single.inspector.nextButton.disabled, true);
  assert.equal(single.document.activeElement, heading);

  const empty = setup([image("a"), image("b")]);
  const emptyHeading = empty.inspector.element.children[0];
  empty.inspector.nextButton.focus();
  empty.inspector.setObjects([]);
  assert.equal(empty.inspector.nextButton.disabled, true);
  assert.equal(empty.document.activeElement, emptyHeading);
});
