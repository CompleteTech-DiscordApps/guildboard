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
    for (const child of this.children) {
      if (child.contains(this.ownerDocument.activeElement)) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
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
  assert.equal(review.getSnapshot().items.length, 0);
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
  assert.equal(root.children[0].hidden, true);
  assert.equal(descendants(root).some((node) => node.textContent === "First item" || node.textContent === "Second item"), false);
  assert.equal(review.receiveOutcome({ boardId: "board-a", operationId, outcome: "accepted" }), false);
});

test("keeps focused controls across updates and moves focus when they become unavailable", () => {
  const { document, root, fallback, review } = setup();
  const [cancel, confirm] = buttons(root);
  confirm.focus();
  review.update({ selectedIds: ["b"] });
  assert.equal(document.activeElement, confirm);
  assert.equal(buttons(root)[1], confirm);
  review.update({ editingAvailable: false });
  assert.equal(document.activeElement, cancel);
  review.update({ editingAvailable: true });
  cancel.dispatch("click");
  assert.equal(document.activeElement, fallback);

  const pending = setup();
  const pendingConfirm = buttons(pending.root)[1];
  pendingConfirm.focus();
  pendingConfirm.dispatch("click");
  assert.equal(pending.document.activeElement, pending.fallback);
  pending.review.receiveOutcome({ ...pending.intents[0], outcome: "denied" });
  const pendingCancel = buttons(pending.root)[0];
  pendingCancel.focus();
  pending.review.update({ readAccess: false });
  assert.equal(pending.document.activeElement, pending.fallback);
});

test("status remains mounted while messages change across outcomes and cancellation", () => {
  const { root, intents, review } = setup();
  const status = descendants(root).find((node) => node.getAttribute("role") === "status");
  const checkStatus = (message) => {
    assert.equal(descendants(root).find((node) => node.getAttribute("role") === "status"), status);
    assert.equal(status.textContent, message);
  };
  buttons(root)[1].dispatch("click");
  checkStatus("Deletion is awaiting a simulated outcome. Accepted items remain visible.");
  review.receiveOutcome({ ...intents[0], outcome: "denied" });
  checkStatus("Deletion was denied. The accepted items remain on the board.");
  buttons(root)[1].dispatch("click");
  review.receiveOutcome({ ...intents[1], outcome: "accepted" });
  checkStatus("Deletion was accepted in the simulation.");
  review.update({ readAccess: false });
  checkStatus("");
  const other = setup();
  const otherStatus = descendants(other.root).find((node) => node.getAttribute("role") === "status");
  buttons(other.root)[0].dispatch("click");
  assert.equal(descendants(other.root).find((node) => node.getAttribute("role") === "status"), otherStatus);
  assert.equal(otherStatus.textContent, "Deletion review cancelled.");
});

test("board switches discard old targets and require new board data and access", () => {
  const { root, intents, review } = setup();
  review.update({ boardId: "board-b" });
  assert.deepEqual(review.getSnapshot().items, []);
  assert.deepEqual(review.getSnapshot().selectedIds, []);
  assert.equal(review.getSnapshot().editingAvailable, false);
  assert.equal(review.getSnapshot().readAccess, false);
  buttons(root)[1].dispatch("click");
  assert.equal(intents.length, 0);
  review.update({ readAccess: true, editingAvailable: true });
  assert.equal(buttons(root)[1].disabled, true);
  review.update({ items: [{ id: "c", label: "New board" }], selectedIds: ["c"] });
  buttons(root)[1].dispatch("click");
  assert.equal(intents[0].boardId, "board-b");
  assert.deepEqual(intents[0].targetIds, ["c"]);

  const replacement = setup();
  replacement.review.update({ boardId: "board-b", items: [{ id: "x", label: "X" }],
    selectedIds: ["x"], readAccess: true, editingAvailable: true });
  buttons(replacement.root)[1].dispatch("click");
  assert.deepEqual(replacement.intents[0].targetIds, ["x"]);
});
