import assert from "node:assert/strict";
import test from "node:test";
import { mountAccessibleMoveConfirmation } from "./accessible-move-confirmation.mjs";

class Element {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.readOnly = false;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, callback) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(callback);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  focus() { this.ownerDocument.activeElement = this; }
  dispatch(type) {
    if (type === "click" && this.disabled) return;
    for (const listener of this.listeners.get(type) ?? []) listener({ type, target: this });
  }
  click() { this.dispatch("click"); }
}

class Document {
  constructor() { this.activeElement = null; }
  createElement(tagName) { return new Element(tagName, this); }
}

function find(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children) {
    const found = find(child, predicate);
    if (found) return found;
  }
  return undefined;
}

function setup({ object = { id: "note-a", name: "First note", x: 10, y: 20 }, readOnly = false } = {}) {
  const document = new Document();
  const container = document.createElement("main");
  const requests = [];
  const ui = mountAccessibleMoveConfirmation({
    document, container, object, readOnly,
    onMove: (next, previous) => requests.push({ next: { ...next }, previous }),
  });
  const byId = (id) => find(container, (element) => element.id === id);
  const button = (name) => find(container, (element) => element.textContent === name);
  return { document, container, object, ui, requests, byId, button };
}

function propose(f, x, y) {
  const horizontal = f.byId("move-confirm-x");
  const vertical = f.byId("move-confirm-y");
  horizontal.value = String(x);
  horizontal.dispatch("input");
  vertical.value = String(y);
  vertical.dispatch("input");
}

test("review exposes captured original, proposed coordinates, and signed displacement before request", () => {
  const f = setup();
  propose(f, 14, 17);
  assert.deepEqual(f.ui.getState().original, { id: "note-a", x: 10, y: 20 });
  f.button("Review move").click();
  assert.match(find(f.container, (e) => e.getAttribute("role") === "status" &&
    e.getAttribute("aria-label") === null).textContent,
    /Proposed position: \(14, 17\).*Signed displacement: \+4, -3/);
  assert.equal(f.requests.length, 0);
  assert.equal(f.object.x, 10);
  f.button("Confirm move").click();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].next, { ...f.object, x: 14, y: 17 });
});

test("changed coordinates invalidate an existing review until reviewed again", () => {
  const f = setup();
  propose(f, 14, 17);
  f.button("Review move").click();
  f.byId("move-confirm-x").value = "15";
  f.byId("move-confirm-x").dispatch("input");
  assert.equal(f.ui.getState().reviewed, null);
  assert.equal(f.button("Confirm move").disabled, true);
  f.button("Confirm move").click();
  assert.equal(f.requests.length, 0);
});

test("replacement target invalidates review and confirmation cannot move either stale target", () => {
  const f = setup();
  propose(f, 14, 17);
  f.button("Review move").click();
  const replacement = { id: "note-b", name: "Second note", x: 2, y: 3 };
  f.ui.select(replacement);
  assert.equal(f.ui.getState().reviewed, null);
  assert.match(f.container.children[0].children[0].textContent, /Second note/);
  f.button("Confirm move").click();
  assert.deepEqual([f.object.x, f.object.y], [10, 20]);
  assert.deepEqual([replacement.x, replacement.y], [2, 3]);
  assert.equal(f.requests.length, 0);
});

test("permission loss clears review and makes confirmation inert", () => {
  const f = setup();
  propose(f, 14, 17);
  f.button("Review move").click();
  f.ui.setReadOnly(true);
  assert.equal(f.ui.getState().reviewed, null);
  assert.equal(f.button("Confirm move").disabled, true);
  f.button("Confirm move").click();
  assert.equal(f.requests.length, 0);
});

test("cancel restores coordinates and returns focus to a usable review control", () => {
  const f = setup();
  propose(f, 14, 17);
  f.button("Review move").click();
  f.button("Cancel review").focus();
  f.button("Cancel review").click();
  assert.deepEqual(f.ui.getState().draft, { x: "10", y: "20" });
  assert.equal(f.document.activeElement, f.button("Review move"));
  assert.equal(f.button("Review move").disabled, false);
  assert.equal(f.requests.length, 0);
});

test("double activation sends one synthetic request", () => {
  const f = setup();
  propose(f, 14, 17);
  f.button("Review move").click();
  f.button("Confirm move").click();
  f.button("Confirm move").click();
  assert.equal(f.requests.length, 1);
  assert.equal(f.button("Confirm move").disabled, true);
});

test("stale confirmation after target coordinates change emits no request", () => {
  const f = setup();
  propose(f, 14, 17);
  f.button("Review move").click();
  f.object.x = 11;
  f.button("Confirm move").disabled = false;
  f.button("Confirm move").click();
  assert.equal(f.requests.length, 0);
  assert.match(find(f.container, (e) => e.getAttribute("aria-label") === "Move request status").textContent,
    /Review is stale/);
});

test("viewer can inspect coordinates but cannot edit or request a move", () => {
  const f = setup({ readOnly: true });
  assert.equal(f.byId("move-confirm-x").readOnly, true);
  assert.equal(f.button("Increase horizontal position").disabled, true);
  assert.equal(f.button("Review move").disabled, true);
  assert.match(find(f.container, (e) => e.getAttribute("aria-label") === "Move request status").textContent,
    /Viewing only/);
  f.byId("move-confirm-x").value = "99";
  f.byId("move-confirm-x").dispatch("input");
  f.button("Review move").click();
  f.button("Confirm move").click();
  assert.equal(f.ui.getState().draft.x, "10");
  assert.equal(f.requests.length, 0);
});
