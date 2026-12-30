import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { test } from "node:test";

const fixtureUrl = new URL("../t7-shell/index.html", import.meta.url);
const html = await readFile(fixtureUrl, "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, "shell fixture has an inline script");

class Element {
  constructor(id) {
    this.id = id;
    this.listeners = new Map();
    this.attributes = new Map();
    this.dataset = {};
    this.hidden = false;
    this._value = "";
    this.readOnly = false;
    this._textContent = "";
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  set value(value) { this._value = String(value); }
  get value() { return this._value; }
  set textContent(value) { this._textContent = String(value); }
  get textContent() { return this._textContent; }
  get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }

  dispatch(type, fields = {}) {
    const event = { type, target: this, preventDefault() {}, ...fields };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  click() { this.dispatch("click"); }
}

function startShell() {
  const elements = new Map();
  const getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id);
  };
  const context = vm.createContext({
    document: { getElementById },
    location: { search: "" },
    Map,
    BigInt,
  });
  vm.runInContext(`${script}\n;globalThis.__test = { receiveReceipt, getState: () => ({ accepted, operation, phase }) };`, context);

  const element = (id) => getElementById(id);
  const click = (id) => element(id).click();
  const edit = (id, value) => {
    const input = element(id);
    input.value = value;
    element("note-form").dispatch("input", { target: input });
  };
  const submit = () => element("note-form").dispatch("submit");
  const state = () => ({
    phase: element("save-status").dataset.phase,
    status: element("save-status").textContent,
    error: element("save-error").textContent,
    accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => element(id).textContent),
    draft: ["note-text", "note-x"].map((id) => element(id).value),
    operation: context.__test.getState().operation,
  });

  return {
    click,
    edit,
    submit,
    state,
    receiveReceipt: (receipt) => context.__test.receiveReceipt(receipt),
  };
}

function submitDraft(shell, text, x) {
  shell.edit("note-text", text);
  shell.edit("note-x", String(x));
  shell.submit();
  return shell.state().operation;
}

function receiptFor(operation, revision = "1", outcome = "accepted") {
  return {
    version: 1,
    operationId: operation.operationId,
    boardId: operation.boardId,
    lineageId: operation.lineageId,
    revision,
    outcome,
  };
}

function assertFreshFixture(shell) {
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(shell.state().draft, ["Planning note", "20"]);
  assert.equal(shell.state().phase, "ready");
  assert.equal(shell.state().status, "Ready to edit.");
  assert.equal(shell.state().error, "");
  assert.equal(shell.state().operation, null);
}

test("an accepted save announcement belongs only to the instance that received it", () => {
  const oldShell = startShell();
  const operation = submitDraft(oldShell, "Accepted before reload", 33);
  oldShell.receiveReceipt(receiptFor(operation));
  assert.equal(oldShell.state().phase, "saved");
  assert.match(oldShell.state().status, /Saved revision 1/);

  const reloadedShell = startShell();
  assertFreshFixture(reloadedShell);
  assert.equal(oldShell.state().phase, "saved");
  assert.match(oldShell.state().status, /Saved revision 1/);
});

test("a pending local draft does not carry into a fresh shell", () => {
  const oldShell = startShell();
  oldShell.edit("note-text", "Unsubmitted draft");
  oldShell.edit("note-x", "41");
  assert.equal(oldShell.state().phase, "draft");
  assert.deepEqual(oldShell.state().draft, ["Unsubmitted draft", "41"]);

  const reloadedShell = startShell();
  assertFreshFixture(reloadedShell);
});

test("a rejected edit and its error announcement do not carry into a fresh shell", () => {
  const oldShell = startShell();
  submitDraft(oldShell, "Rejected draft", 52);
  oldShell.click("reject");
  assert.equal(oldShell.state().phase, "rejected");
  assert.match(oldShell.state().error, /save was rejected/);

  const reloadedShell = startShell();
  assertFreshFixture(reloadedShell);
  assert.equal(oldShell.state().phase, "rejected");
  assert.match(oldShell.state().error, /save was rejected/);
});

test("a delayed result from an interrupted save cannot announce a fresh shell as saved", () => {
  const oldShell = startShell();
  const operation = submitDraft(oldShell, "Outcome unknown", 64);
  oldShell.click("interrupt");
  assert.equal(oldShell.state().phase, "unconfirmed");
  const delayedReceipt = receiptFor(operation);

  const reloadedShell = startShell();
  assertFreshFixture(reloadedShell);
  reloadedShell.receiveReceipt(delayedReceipt);
  assertFreshFixture(reloadedShell);

  // The retained old VM can still receive its result; that does not change the new VM.
  oldShell.click("reconnect");
  oldShell.submit();
  oldShell.receiveReceipt(delayedReceipt);
  assert.equal(oldShell.state().phase, "saved");
  assertFreshFixture(reloadedShell);
});

test("an uninterrupted accepted save remains visible in its original instance", () => {
  const shell = startShell();
  const operation = submitDraft(shell, "No reload", 75);
  shell.receiveReceipt(receiptFor(operation));

  assert.equal(shell.state().phase, "saved");
  assert.match(shell.state().status, /Saved revision 1/);
  assert.deepEqual(shell.state().accepted, ["No reload", "75", "1"]);
});

// These VMs model script/document recreation only. They do not model browser storage,
// browser lifecycle, an actual transport race, or persistence across real reloads.
