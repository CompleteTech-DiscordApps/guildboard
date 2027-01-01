import assert from "node:assert/strict";
import test from "node:test";
import { mountSemanticNoteEditor } from "./semantic-note-editor.mjs";

class Element extends EventTarget {
  children = [];
  attributes = new Map();
  textContent = "";
  value = "";
  constructor(tag, document) {
    super();
    this.tag = tag;
    this.document = document;
  }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  append(...nodes) {
    for (const node of nodes) node.parent = this;
    this.children.push(...nodes);
  }
  remove() { this.parent.children = this.parent.children.filter((node) => node !== this); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  focus() { if (!this.disabled) this.document.activeElement = this; }
  input(value) {
    this.value = value;
    this.dispatchEvent(new Event("input"));
  }
  // Model the click delivered to a native button by keyboard or one pointer.
  activate(key) {
    assert.equal(this.tag, "button");
    assert.equal(this.type, "button");
    assert.equal(this.disabled, false);
    this.focus();
    if (key) this.dispatchEvent(Object.assign(new Event("keydown"), { key }));
    this.dispatchEvent(Object.assign(new Event("click"), { detail: key ? 0 : 1 }));
  }
}

const flatten = (node) => [node, ...node.children.flatMap(flatten)];
const exposed = (nodes) => nodes.flatMap((node) =>
  [node.textContent, node.value, node.id, ...node.attributes.values()]).join(" ");

function pair(rectangleId, textId) {
  return [
    { type: "rectangle", id: rectangleId, boundTextId: textId, elementRevision: "4", isDeleted: false },
    { type: "text", id: textId, containerId: rectangleId, elementRevision: "9007199254740993",
      isDeleted: false, text: "Same label" },
  ];
}

function setup({ change, respond, rectangleId = "box-b", document = {
  createElement(tag) { return new Element(tag, this); },
} } = {}) {
  const container = document.createElement("main");
  const fallback = document.createElement("h1");
  container.append(fallback);
  const view = {
    version: 1, guildId: "guild", boardId: "board", actorUserId: "actor", lineageId: "lineage",
    readAccess: true, editingAvailable: true,
    elements: [...pair("box-a", "text-a"), ...pair("box-b", "text-b")],
  };
  change?.(view);
  const proposals = [];
  const ui = mountSemanticNoteEditor({
    document, container, rectangleId, focusFallback: fallback, getView: () => view,
    onProposal(proposal) {
      proposals.push(proposal);
      return respond?.(proposal);
    },
  });
  const nodes = flatten(ui.element);
  const tag = (name) => nodes.find((node) => node.tag === name);
  const role = (name) => nodes.find((node) => node.getAttribute("role") === name);
  const button = (name) => nodes.find((node) => node.tag === "button" && node.textContent === name);
  return {
    ui, nodes, view, proposals, document, container, fallback,
    field: tag("textarea"), label: tag("label"), accepted: tag("pre"),
    review: button("Review"), cancel: button("Cancel"), submit: button("Submit"),
    status: role("status"), alert: role("alert"),
  };
}

function reviewDraft(f, value = "Draft") {
  f.field.input(value);
  f.review.activate("Enter");
  assert.equal(f.submit.disabled, false);
}

test("identically labelled notes have distinct fields and propose only the reviewed pair", async () => {
  const a = setup({ rectangleId: "box-a" });
  const f = setup({ document: a.document });
  assert.equal(f.label.textContent, "Note text");
  assert.equal(f.label.htmlFor, f.field.id);
  assert.equal(a.label.htmlFor, a.field.id);
  assert.notEqual(a.field.id, f.field.id);
  assert.equal(a.accepted.textContent, f.accepted.textContent);
  assert.equal(f.accepted.textContent, "Same label");
  assert.equal(f.field.value, "Same label");
  assert.equal(f.submit.disabled, true);
  const original = structuredClone(f.view);
  reviewDraft(f, " <em>plain text</em> ");
  assert.equal(f.document.activeElement, f.submit);
  assert.match(exposed(f.nodes.filter((node) => node !== f.field)), /<em>plain text<\/em>/);
  assert.equal(f.proposals.length, 0);
  f.submit.activate(" ");
  await Promise.resolve();
  assert.deepEqual(f.proposals, [{
    boardId: "board", lineageId: "lineage",
    rectangle: { elementId: "box-b", expectedElementRevision: "4" },
    text: { elementId: "text-b", expectedElementRevision: "9007199254740993" },
    nextText: "<em>plain text</em>",
  }]);
  assert.ok(Object.isFrozen(f.proposals[0]) && Object.isFrozen(f.proposals[0].text));
  assert.deepEqual(f.view, original);
  assert.equal(f.accepted.textContent, "Same label");
  assert.equal(a.field.value, "Same label");
  assert.equal(a.proposals.length, 0);
  assert.match(f.status.textContent, /local proposal/i);
  assert.doesNotMatch(f.status.textContent, /saved/i);
});

test("one-pointer controls cancel, invalidate edited reviews and submit without dragging", () => {
  const f = setup();
  f.field.input("First");
  f.review.activate();
  f.cancel.activate();
  assert.equal(f.field.value, "Same label");
  assert.equal(f.document.activeElement, f.field);
  assert.doesNotMatch(exposed(f.nodes), /First/);
  f.field.input("Second");
  f.review.activate();
  f.field.input("Third");
  assert.equal(f.submit.disabled, true);
  f.submit.dispatchEvent(new Event("click"));
  assert.deepEqual(f.proposals, []);
  f.review.activate();
  f.field.value = "Unreviewed change";
  f.submit.activate();
  assert.deepEqual(f.proposals, []);
  assert.match(f.alert.textContent, /review/i);
  f.review.activate();
  f.submit.activate();
  assert.deepEqual(f.proposals.map((p) => p.nextText), ["Unreviewed change"]);
});

test("invalid or unchanged text focuses the labelled field with a linked correction", () => {
  const f = setup();
  for (const value of [" \n ", "🔵".repeat(41), "\ud800", "Same label"]) {
    f.field.input(value);
    f.review.activate();
    assert.equal(f.document.activeElement, f.field);
    assert.equal(f.field.getAttribute("aria-invalid"), "true");
    assert.ok(f.field.getAttribute("aria-describedby").split(" ").includes(f.alert.id));
    assert.match(f.alert.textContent, /enter|change/i);
    assert.equal(f.submit.disabled, true);
    assert.equal(f.accepted.textContent, "Same label");
    assert.equal(f.proposals.length, 0);
  }
  reviewDraft(f, "🔵".repeat(40));
  assert.equal(f.field.getAttribute("aria-invalid"), "false");
  assert.equal(f.alert.textContent, "");
});

test("submit re-reads both revisions and accepted text, keeping a stale draft until cancel", () => {
  for (const mutate of [
    (r, t) => { t.text = "Remote text"; },
    (r, t) => { t.elementRevision = "9007199254740994"; },
    (r) => { r.elementRevision = "5"; },
  ]) {
    const f = setup();
    reviewDraft(f);
    const [, , rectangle, text] = f.view.elements;
    mutate(rectangle, text);
    f.submit.activate();
    assert.equal(f.proposals.length, 0);
    assert.equal(f.accepted.textContent, text.text);
    assert.equal(f.field.value, "Draft");
    assert.match(f.alert.textContent, /changed.*cancel/i);
    assert.equal(f.document.activeElement, f.alert);
    assert.equal(f.review.disabled, true);
    f.cancel.activate();
    assert.equal(f.field.value, text.text);
    reviewDraft(f, "New draft");
    f.submit.activate();
    assert.equal(f.proposals[0].rectangle.expectedElementRevision, rectangle.elementRevision);
    assert.equal(f.proposals[0].text.expectedElementRevision, text.elementRevision);
  }
});

test("remote removal, tombstones and reciprocal rebinding never redirect an edit", () => {
  for (const mutate of [
    (items) => items.splice(2, 1),
    (items) => items.pop(),
    (items) => { items[3].isDeleted = true; },
    (items) => { items[2].isDeleted = true; },
    (items) => { items[3].containerId = "box-a"; },
    (items) => { items[2].boundTextId = items[3].id = "replacement"; },
  ]) {
    const f = setup();
    reviewDraft(f);
    mutate(f.view.elements);
    f.submit.activate();
    assert.equal(f.proposals.length, 0);
    assert.equal(f.field.value, "");
    assert.equal(f.accepted.textContent, "");
    assert.match(f.alert.textContent, /removed|linked/i);
    assert.match(f.alert.textContent, /select/i);
    assert.equal(f.document.activeElement, f.alert);
  }
});

test("invalid initial pairs fail closed even with synthetic click events", () => {
  for (const mutate of [
    (items) => { items[2].type = "ellipse"; },
    (items) => { items[3].type = "rectangle"; },
    (items) => { items[2].elementRevision = "0"; },
    (items) => { items[3].elementRevision = "18446744073709551616"; },
    (items) => { items[3].text = 42; },
    (items) => items.push({ ...items[3] }),
    (items) => items.push({ ...items[3], id: "extra" }),
    (items) => items.push({ ...items[2], id: "extra" }),
  ]) {
    const f = setup({ change: (view) => mutate(view.elements) });
    assert.equal(f.accepted.textContent, "");
    assert.equal(f.review.disabled, true);
    f.review.dispatchEvent(new Event("click"));
    f.submit.dispatchEvent(new Event("click"));
    assert.deepEqual(f.proposals, []);
  }
});

test("viewers can read the accepted value and edit loss withdraws the draft before submission", () => {
  for (const editingAvailable of [false, "yes", undefined]) {
    const f = setup({ change: (view) => { view.editingAvailable = editingAvailable; } });
    assert.equal(f.accepted.textContent, "Same label");
    assert.equal(f.field.readOnly, true);
    assert.equal(f.review.disabled, true);
    f.review.dispatchEvent(new Event("click"));
    f.submit.dispatchEvent(new Event("click"));
    assert.deepEqual(f.proposals, []);
  }
  const f = setup();
  reviewDraft(f);
  f.view.editingAvailable = false;
  f.submit.activate();
  assert.equal(f.proposals.length, 0);
  assert.equal(f.accepted.textContent, "Same label");
  assert.doesNotMatch(exposed(f.nodes), /Draft/);
  assert.match(f.alert.textContent, /read.only.*request/i);
  assert.equal(f.document.activeElement, f.alert);
  f.view.editingAvailable = true;
  f.ui.refresh();
  assert.equal(f.field.value, "Same label");
  assert.equal(f.submit.disabled, true);
});

test("denied reads never inspect elements and scope changes withdraw every protected value", () => {
  let reads = 0;
  const denied = setup({ change(view) {
    view.readAccess = "true";
    Object.defineProperty(view, "elements", { get() { reads++; return []; } });
  } });
  assert.equal(reads, 0);
  assert.equal(denied.field.value, "");
  for (const change of [
    { readAccess: false }, { guildId: "other" }, { actorUserId: "other" },
    { boardId: "other" }, { lineageId: "other" }, { version: 2 },
  ]) {
    const f = setup();
    reviewDraft(f);
    Object.assign(f.view, change);
    f.submit.activate();
    assert.equal(f.proposals.length, 0);
    assert.doesNotMatch(exposed(f.nodes), /box-b|text-b|Same label|Draft/);
    assert.equal(f.document.activeElement, f.alert);
    assert.match(f.alert.textContent, /unavailable/i);
  }
});

test("refresh preserves outside focus, withdraws a removed partner and handles lost view data", () => {
  const f = setup();
  reviewDraft(f);
  f.fallback.focus();
  f.view.elements.pop();
  f.ui.refresh();
  assert.equal(f.document.activeElement, f.fallback);
  assert.equal(f.submit.disabled, true);
  assert.match(f.alert.textContent, /select/i);
  const g = setup();
  reviewDraft(g);
  Object.defineProperty(g.view, "elements", { get() { throw Error("private detail"); } });
  g.ui.refresh();
  assert.doesNotMatch(exposed(g.nodes), /Same label|Draft|private detail/);
  assert.equal(g.submit.disabled, true);
});

test("a duplicate submit and a late failure cannot replace a newer local review", async () => {
  const first = Promise.withResolvers();
  const f = setup({ respond: () => first.promise });
  reviewDraft(f);
  f.submit.activate();
  assert.equal(f.field.readOnly, true);
  f.submit.dispatchEvent(new Event("click"));
  assert.equal(f.proposals.length, 1);
  f.cancel.activate();
  reviewDraft(f, "Another edit");
  first.reject(Error("private detail"));
  await Promise.resolve();
  assert.equal(f.alert.textContent, "");
  assert.equal(f.field.value, "Another edit");
  assert.equal(f.submit.disabled, false);
  assert.equal(f.document.activeElement, f.submit);
});

test("failure gives safe feedback, keeps the draft and requires fresh review", async () => {
  for (const respond of [
    () => { throw Error("private detail"); },
    () => Promise.reject(Error("private detail")),
    () => false,
  ]) {
    const f = setup({ respond });
    reviewDraft(f);
    f.submit.activate();
    await Promise.resolve();
    assert.match(f.alert.textContent, /review.*again/i);
    assert.doesNotMatch(exposed(f.nodes), /private detail/);
    assert.equal(f.field.value, "Draft");
    assert.equal(f.accepted.textContent, "Same label");
    assert.equal(f.submit.disabled, true);
    assert.equal(f.review.disabled, false);
  }
});

test("read loss while pending clears even retained nodes and late results cannot reopen them", async () => {
  for (const notify of [false, true]) {
    const result = Promise.withResolvers();
    const f = setup({ respond: () => result.promise });
    reviewDraft(f);
    f.submit.activate();
    f.view.readAccess = false;
    if (notify) {
      f.ui.refresh();
      assert.doesNotMatch(exposed(f.nodes), /Same label|Draft|box-b/);
      f.view.readAccess = true;
    }
    result.resolve(true);
    await Promise.resolve();
    f.ui.refresh();
    assert.equal(f.field.value, "");
    assert.equal(f.status.textContent, "");
    assert.match(f.alert.textContent, /unavailable/i);
    assert.doesNotMatch(exposed(f.nodes), /Same label|Draft|box-b/);
    assert.equal(f.submit.disabled, true);
  }
});

test("disposal detaches controls, clears their values and ignores late callbacks", async () => {
  const result = Promise.withResolvers();
  const f = setup({ respond: () => result.promise });
  reviewDraft(f);
  f.submit.activate();
  f.ui.dispose();
  f.ui.dispose();
  assert.deepEqual(f.container.children, [f.fallback]);
  assert.equal(f.document.activeElement, f.fallback);
  assert.doesNotMatch(exposed(f.nodes), /Same label|Draft|box-b/);
  const before = exposed(f.nodes);
  result.resolve(true);
  await Promise.resolve();
  f.ui.refresh();
  for (const button of [f.review, f.submit, f.cancel]) button.dispatchEvent(new Event("click"));
  assert.equal(f.proposals.length, 1);
  assert.equal(exposed(f.nodes), before);
  assert.equal(f.document.activeElement, f.fallback);
});

test("the named submission control describes the actual reviewed value", () => {
  const f = setup();
  reviewDraft(f, "  A new\nline  ");
  const previewId = f.submit.getAttribute("aria-describedby");
  const preview = f.nodes.find((node) => node.id === previewId);
  assert.equal(preview?.textContent, "Proposed text\nA new\nline");
  f.field.input("Not reviewed");
  assert.equal(preview.textContent, "");
});

test("a change during the focus handoff cannot slip between review and proposal delivery", () => {
  const f = setup();
  reviewDraft(f);
  const focus = f.status.focus.bind(f.status);
  f.status.focus = () => {
    focus();
    f.view.editingAvailable = false;
  };
  f.submit.activate();
  assert.deepEqual(f.proposals, []);
  assert.equal(f.document.activeElement, f.alert);
  assert.match(f.alert.textContent, /request/i);
});

test("a late success rechecks access, partner and text before reporting a local outcome", async () => {
  for (const [mutate, message] of [
    [(view) => { view.editingAvailable = false; }, /read.only/i],
    [(view) => { view.elements.pop(); }, /select/i],
    [(view) => { view.elements[3].text = "New"; }, /changed/i],
  ]) {
    const result = Promise.withResolvers();
    const f = setup({ respond: () => result.promise });
    reviewDraft(f);
    f.submit.activate();
    mutate(f.view);
    result.resolve(true);
    await Promise.resolve();
    assert.match(f.alert.textContent, message);
    assert.equal(f.document.activeElement, f.alert);
    assert.equal(f.status.textContent, "");
    assert.equal(f.submit.disabled, true);
  }
});
