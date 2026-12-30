import test from "node:test";
import assert from "node:assert/strict";
import { createSemanticObjectCreate } from "./semantic-object-create.mjs";

class LocalDocument {
  activeElement = null;
  createElement(tagName) { return new LocalNode(this, tagName); }
  createTextNode(value) { return { nodeType: 3, textContent: String(value), parentNode: null }; }
}

class LocalNode {
  constructor(document, tagName) {
    this.ownerDocument = document;
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.hidden = false;
    this.required = false;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    for (const node of nodes) {
      this.children.push(node);
      node.parentNode = this;
      if (node.nodeType === 3) this.textContent += node.textContent;
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.textContent = "";
    this.append(...nodes);
  }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  async activate(type = "click") { return this.listeners.get(type)?.({ currentTarget: this }); }
  focus() { this.ownerDocument.activeElement = this; }
}

function setup(onResult, accepted) {
  const document = new LocalDocument();
  const fixture = createSemanticObjectCreate({ document, onResult, accepted });
  return { document, fixture };
}

function tabStops(root) {
  const found = [];
  const visit = (node, hidden = false) => {
    const isHidden = hidden || node.hidden;
    if (!isHidden && !node.disabled && ["INPUT", "BUTTON"].includes(node.tagName)) found.push(node);
    for (const child of node.children) if (child.nodeType !== 3) visit(child, isHidden);
  };
  visit(root);
  return found;
}

function treeText(node) {
  if (node.nodeType === 3) return node.textContent;
  return node.textContent + node.children.filter((child) => child.nodeType !== 3).map(treeText).join("") +
    node.children.filter((child) => child.nodeType === 3).map(treeText).join("");
}

test("constructed controls have a predictable tab order and required label associations", () => {
  const { fixture } = setup();
  const { element: root, controls } = fixture;
  const labels = [];
  const visit = (node) => {
    if (node.tagName === "LABEL") labels.push(node);
    for (const child of node.children) if (child.nodeType !== 3) visit(child);
  };
  visit(root);
  assert.deepEqual(labels.map((label) => label.getAttribute("for")), ["note-text", "note-x"]);
  assert.equal(controls.text.required, true);
  assert.equal(controls.x.required, true);
  assert.equal(controls.text.getAttribute("aria-describedby"), controls.error.getAttribute("id"));
  assert.equal(controls.x.getAttribute("aria-describedby"), controls.error.getAttribute("id"));
  assert.deepEqual(tabStops(root).map((node) => node.getAttribute("id") || node.textContent), [
    "note-text", "note-x", "Review note",
  ]);
});

test("review renders caller text literally and does not insert a tentative note into the accepted outline", async () => {
  const { fixture } = setup(async () => ({ outcome: "accepted", id: "n-1" }), [
    { id: "old", text: "Existing", x: 3 },
  ]);
  const { text, x, review, outline } = fixture.controls;
  text.value = "<img src=x onerror=alert(1)>";
  x.value = "7";
  await review.activate();
  const preview = fixture.element.children.find((node) => node.tagName === "SECTION").children
    .find((node) => node.getAttribute("id") === "note-preview");
  assert.equal(preview.textContent, "<img src=x onerror=alert(1)> — position 7");
  assert.equal(preview.children.length, 0);
  assert.equal(outline.children.length, 1);
  assert.match(outline.children[0].textContent, /^Existing/);
  assert.deepEqual(tabStops(fixture.element).map((node) => node.textContent), ["Return to draft", "Submit note"]);
});

test("repeated activation makes one pending request and pending cancellation cannot cancel it", async () => {
  let settle;
  let calls = 0;
  const { fixture } = setup(() => {
    calls += 1;
    return new Promise((resolve) => { settle = resolve; });
  });
  const { text, x, review, submit, cancel, outline } = fixture.controls;
  text.value = "Proposed";
  x.value = "5";
  await review.activate();
  const first = submit.activate();
  await submit.activate();
  await cancel.activate();
  assert.equal(calls, 1);
  assert.equal(fixture.phase, "pending");
  assert.equal(cancel.disabled, true);
  assert.equal(outline.children.length, 0);
  settle({ outcome: "accepted", id: "accepted-1" });
  await first;
  assert.equal(fixture.phase, "draft");
  assert.equal(outline.children.length, 1);
  assert.match(outline.children[0].textContent, /^Proposed/);
});

test("confirmed rejection restores the draft, explains the rejection and restores review focus", async () => {
  const { document, fixture } = setup(async () => ({ outcome: "rejected", message: "Synthetic refusal." }));
  const { text, x, review, submit, outline, error } = fixture.controls;
  text.value = "Keep this draft";
  x.value = "8";
  await review.activate();
  await submit.activate();
  assert.equal(fixture.phase, "draft");
  assert.equal(text.value, "Keep this draft");
  assert.equal(error.textContent, "Synthetic refusal.");
  assert.equal(error.getAttribute("role"), "alert");
  assert.equal(document.activeElement, review);
  assert.equal(outline.children.length, 0);
});

test("losing read access before completion withdraws content and ignores the late result", async () => {
  let settle;
  const { document, fixture } = setup(() => new Promise((resolve) => { settle = resolve; }), [
    { id: "old", text: "Private accepted note", x: 2 },
  ]);
  const { text, x, review, submit, outline, status } = fixture.controls;
  text.value = "Private pending note";
  x.value = "9";
  await review.activate();
  const pending = submit.activate();
  assert.equal(fixture.phase, "pending");
  fixture.setReadAccess(false);
  settle({ outcome: "accepted", id: "late" });
  await pending;
  assert.equal(fixture.phase, "unavailable");
  assert.equal(text.value, "");
  assert.equal(x.value, "");
  assert.equal(fixture.element.children.some((node) => node.tagName === "FORM"), false);
  assert.equal(outline.children.length, 0);
  assert.equal(treeText(fixture.element).includes("Private pending note"), false);
  assert.equal(treeText(fixture.element).includes("Private accepted note"), false);
  assert.equal(status.textContent, "Read access lost.");
  assert.equal(document.activeElement, status);
});

