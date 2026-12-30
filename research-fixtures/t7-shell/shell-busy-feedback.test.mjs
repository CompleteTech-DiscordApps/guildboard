import assert from "node:assert/strict";
import { test } from "node:test";
import { mountBusyFeedback } from "./shell-busy-feedback.mjs";

class Element {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = "";
    this.hidden = false;
    this.tabIndex = 0;
    this.parent = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) {
    this.children = [];
    this.textContent = "";
    this.append(...children);
  }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  click() { this.listeners.get("click")?.(); }
  focus() { this.ownerDocument.activeElement = this; }
  get text() { return this.textContent + this.children.map((child) => child.text).join(""); }
}

class Document {
  activeElement = null;
  createElement(tagName) { return new Element(tagName, this); }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

function fixture(load) {
  const document = new Document();
  const root = new Element("main", document);
  return { ui: mountBusyFeedback(root, { load }), document, root };
}

const projection = (...elements) => ({ elements });

test("distinguishes an empty projection from missing data and exposes keyboard retry", async () => {
  const calls = [];
  const pending = deferred();
  const { ui } = fixture(() => {
    calls.push(1);
    return calls.length === 1 ? pending.promise : Promise.resolve(projection());
  });
  assert.equal(ui.elements.status.textContent, "Loading board.");
  assert.equal(ui.elements.board.getAttribute("aria-busy"), "true");
  pending.resolve(projection());
  await settle();
  assert.equal(ui.elements.content.text, "This board is empty.");
  assert.equal(ui.elements.status.textContent, "Board ready.");
  assert.equal(ui.elements.retry.hidden, true);

  const missing = fixture(() => Promise.resolve(undefined));
  await settle();
  assert.equal(missing.ui.elements.content.children.length, 0);
  assert.equal(missing.ui.elements.status.textContent, "The board is unavailable. Try again.");
  assert.equal(missing.ui.elements.retry.hidden, false);
  assert.equal(missing.ui.elements.retry.type, "button");
  missing.ui.elements.retry.click();
  await settle();
  assert.equal(missing.ui.elements.status.textContent, "The board is unavailable. Try again.");
});

test("a scope change clears old content and ignores its slow completion", async () => {
  const old = deferred();
  const next = deferred();
  const { ui } = fixture((scope) => scope === "old" ? old.promise : next.promise);
  ui.setScope("old");
  ui.setScope("new");
  assert.equal(ui.elements.content.children.length, 0);
  old.resolve(projection("obsolete"));
  await settle();
  assert.equal(ui.elements.content.children.length, 0);
  next.resolve(projection("current"));
  await settle();
  assert.equal(ui.elements.content.text, "current");
});

test("only the newest retry completion can change the board", async () => {
  const calls = [];
  const { ui } = fixture(() => {
    const next = deferred();
    calls.push(next);
    return next.promise;
  });
  calls[0].resolve(projection("visible"));
  await settle();
  ui.refresh();
  ui.refresh();
  assert.equal(ui.elements.board.getAttribute("aria-busy"), "true");
  calls[2].resolve(projection("new result"));
  await settle();
  calls[1].resolve(projection("late result"));
  await settle();
  assert.equal(ui.elements.content.text, "new result");
});

test("refresh keeps visible content until a confirmed replacement arrives", async () => {
  const calls = [];
  const { ui } = fixture(() => {
    const next = deferred();
    calls.push(next);
    return next.promise;
  });
  calls[0].resolve(projection("current"));
  await settle();
  ui.refresh();
  assert.equal(ui.elements.content.text, "current");
  assert.equal(ui.elements.status.textContent, "Refreshing board.");
  calls[1].resolve(projection());
  await settle();
  assert.equal(ui.elements.content.text, "This board is empty.");
});

test("moves focus to the surviving heading when a focused retry disappears", async () => {
  let available = false;
  const { ui, document } = fixture(() => Promise.resolve(available ? projection("ready") : null));
  await settle();
  ui.elements.retry.focus();
  available = true;
  ui.elements.retry.click();
  await settle();
  assert.equal(document.activeElement, ui.elements.heading);
  assert.equal(ui.elements.retry.hidden, true);
});

test("access withdrawal clears content and fences an in-flight refresh", async () => {
  const calls = [];
  const { ui } = fixture(() => {
    const next = deferred();
    calls.push(next);
    return next.promise;
  });
  calls[0].resolve(projection("private content"));
  await settle();
  ui.refresh();
  ui.withdrawAccess();
  assert.equal(ui.elements.content.children.length, 0);
  assert.equal(ui.elements.status.textContent, "The board is unavailable. Try again.");
  calls[1].resolve(projection("obsolete private content"));
  await settle();
  assert.equal(ui.elements.content.children.length, 0);
});
