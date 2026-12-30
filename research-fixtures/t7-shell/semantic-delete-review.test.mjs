import assert from "node:assert/strict";
import test from "node:test";
import { createSemanticDeleteReview } from "./semantic-delete-review.mjs";

class Element {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = "";
    this.hidden = false;
    this.parentElement = null;
    this.focused = false;
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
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
  focus() {
    this.ownerDocument.activeElement = this;
    this.focused = true;
  }
  contains(node) {
    return node === this || this.children.some((child) => child.contains?.(node));
  }
}

class Document {
  constructor() {
    this.activeElement = null;
    this.body = new Element("body", this);
  }
  createElement(tagName) { return new Element(tagName, this); }
}

function setup({ items, selectedIds, boardId = "board-a", editingAvailable = true, readAccess = true } = {}) {
  const document = new Document();
  const root = new Element("div", document);
  const fallback = new Element("h2", document);
  const intents = [];
  const review = createSemanticDeleteReview({
    document,
    root,
    items: items ?? [{ id: "a", label: "First item" }, { id: "b", label: "Second item" }],
    selectedIds: selectedIds ?? ["a"],
    boardId,
    editingAvailable,
    readAccess,
    focusFallback: fallback,
    onIntent: (intent) => intents.push(intent),
  });
  return { document, root, fallback, intents, review };
}

function descendants(root) {
  return root.children.flatMap((node) => [node, ...descendants(node)]);
}

function byLabel(root, label) {
  return descendants(root).find((node) => node.textContent === label);
}

function buttons(root) {
  return descendants(root).filter((node) => node.tagName === "BUTTON");
}

test("shows count and duplicate names as separate text nodes keyed by distinct IDs", () => {
  const { root, review } = setup({
    items: [{ id: "first", label: "Same <label>" }, { id: "second", label: "Same <label>" }],
    selectedIds: ["second", "first"],
  });
  assert.equal(byLabel(root, "2 items selected for deletion." )?.tagName, "P");
  const labels = descendants(root).filter((node) => node.tagName === "LI");
  assert.deepEqual(labels.map((node) => node.textContent), ["Same <label>", "Same <label>"]);
  assert.deepEqual(labels.map((node) => node.getAttribute("data-item-id")), ["second", "first"]);
  assert.equal(review.getSnapshot().items.length, 2);
});

test("Escape cancels the review without emitting a local intent", () => {
  const { root, intents, review } = setup();
  root.dispatch("keydown", { key: "Escape", preventDefault() { this.prevented = true; } });
  assert.equal(review.getSnapshot().reviewing, false);
  assert.equal(intents.length, 0);
});

test("cancel is a separate control and leaves accepted items intact", () => {
  const { root, intents, review } = setup();
  const controls = buttons(root);
  assert.deepEqual(controls.map((button) => button.textContent), ["Cancel deletion", "Confirm deletion"]);
  controls[0].dispatch("click");
  assert.equal(intents.length, 0);
  assert.equal(review.getSnapshot().items.length, 2);
  assert.equal(review.getSnapshot().reviewing, false);
});

test("separate confirm activation emits one local intent and keeps accepted items visible", () => {
  const { root, intents, review } = setup({ selectedIds: ["a", "b"] });
  const confirm = buttons(root).find((button) => button.textContent === "Confirm deletion");
  confirm.dispatch("click");
  confirm.dispatch("click");
  assert.equal(intents.length, 1);
  assert.deepEqual(intents[0], {
    type: "delete-selection",
    boardId: "board-a",
    targetIds: ["a", "b"],
    operationId: intents[0].operationId,
  });
  assert.match(intents[0].operationId, /^delete-review-/);
  assert.equal(review.getSnapshot().items.length, 2);
});

test("selection changes invalidate confirmation and stale outcomes are ignored", () => {
  const { root, intents, review } = setup();
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  const operationId = intents[0].operationId;
  review.update({ selectedIds: ["b"] });
  assert.equal(review.getSnapshot().pendingOperation, null);
  review.receiveOutcome({ boardId: "board-a", operationId, outcome: "accepted" });
  assert.deepEqual(review.getSnapshot().items.map((item) => item.id), ["a", "b"]);
});

test("editing loss and board change invalidate pending confirmation", () => {
  const { root, intents, review } = setup();
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  const firstId = intents[0].operationId;
  review.update({ editingAvailable: false });
  assert.equal(review.getSnapshot().pendingOperation, null);
  review.receiveOutcome({ boardId: "board-a", operationId: firstId, outcome: "accepted" });
  assert.equal(review.getSnapshot().items.length, 2);

  review.update({ editingAvailable: true });
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  const secondId = intents[1].operationId;
  review.update({ boardId: "board-b" });
  review.receiveOutcome({ boardId: "board-a", operationId: secondId, outcome: "accepted" });
  assert.equal(review.getSnapshot().items.length, 2);
});

test("denial leaves accepted items visible and allows a new review intent", () => {
  const { root, intents, review } = setup();
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  const operationId = intents[0].operationId;
  assert.equal(review.receiveOutcome({ boardId: "board-a", operationId, outcome: "denied" }), true);
  assert.equal(review.getSnapshot().items.length, 2);
  assert.equal(review.getSnapshot().pendingOperation, null);
  assert.equal(review.getSnapshot().message, "Deletion was denied. The accepted items remain on the board.");
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  assert.equal(intents.length, 2);
  assert.notEqual(intents[0].operationId, intents[1].operationId);
});

test("accepted matching outcome removes final item and restores focus to fallback", () => {
  const { root, fallback, intents, review } = setup({
    items: [{ id: "only", label: "Only item" }],
    selectedIds: ["only"],
  });
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  const accepted = review.receiveOutcome({
    boardId: "board-a",
    operationId: intents[0].operationId,
    outcome: "accepted",
  });
  assert.equal(accepted, true);
  assert.equal(review.getSnapshot().items.length, 0);
  assert.equal(fallback.focused, true);
});

test("read withdrawal clears protected descriptions and ignores later outcomes", () => {
  const { root, intents, review } = setup({ selectedIds: ["a", "b"] });
  buttons(root).find((button) => button.textContent === "Confirm deletion").dispatch("click");
  const operationId = intents[0].operationId;
  review.update({ readAccess: false });
  assert.equal(review.getSnapshot().items.length, 0);
  assert.equal(root.textContent, "");
  assert.equal(review.receiveOutcome({ boardId: "board-a", operationId, outcome: "accepted" }), false);
});
