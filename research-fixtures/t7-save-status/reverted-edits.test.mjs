import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { test } from "node:test";

const fixtureUrl = new URL("../t7-shell/index.html", import.meta.url);
const html = await readFile(fixtureUrl, "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, "shell fixture has an inline script");

class Element {
  constructor(id, document) {
    this.id = id;
    this.document = document;
    this.listeners = new Map();
    this.attributes = new Map();
    this.dataset = {};
    this.hidden = false;
    this._value = "";
    this.readOnly = false;
    this._textContent = "";
    this.focusCalls = 0;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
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

  focus() {
    this.focusCalls += 1;
    this.document.activeElement = this;
  }

  click() { this.dispatch("click"); }
}

function startShell() {
  const elements = new Map();
  const document = {
    activeElement: null,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element(id, document));
      return elements.get(id);
    },
  };
  const context = vm.createContext({ document, location: { search: "" }, Map, BigInt });
  vm.runInContext(`${script}\n;globalThis.__test = { receiveReceipt, getState: () => ({ accepted, operation, phase }) };`, context);
  const get = (id) => document.getElementById(id);
  const edit = (id, value) => {
    get(id).value = value;
    get("note-form").dispatch("input", { target: get(id) });
  };
  const submit = () => get("note-form").dispatch("submit");
  const state = () => ({
    phase: get("save-status").dataset.phase,
    status: get("save-status").textContent,
    accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => get(id).textContent),
    draft: ["note-text", "note-x"].map((id) => get(id).value),
    operation: context.__test.getState().operation,
  });
  return { get, edit, submit, state, activeElement: () => document.activeElement, click: (id) => get(id).click(), receiveReceipt: (receipt) => context.__test.receiveReceipt(receipt) };
}

function acceptCurrent(shell) {
  shell.submit();
  const operation = shell.state().operation;
  assert.ok(operation, "a genuine edit creates a pending operation");
  assert.equal(shell.state().phase, "pending");
  shell.click("accept");
  return operation;
}

test("reverted text and position drafts stay unchanged before the first save and after an accepted revision", () => {
  const shell = startShell();

  assert.equal(shell.state().phase, "ready");
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);

  shell.edit("note-text", "Temporary text");
  assert.equal(shell.state().phase, "draft");
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);
  shell.edit("note-text", "Planning note");
  assert.equal(shell.state().phase, "ready");
  shell.submit();
  assert.equal(shell.state().phase, "ready");
  assert.equal(shell.state().operation, null);
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);

  shell.edit("note-x", "31");
  assert.equal(shell.state().phase, "draft");
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);
  shell.edit("note-x", "20");
  assert.equal(shell.state().phase, "ready");
  shell.edit("note-text", "  Planning note  ");
  assert.equal(shell.state().phase, "ready", "whitespace trimmed by the fixture does not make a changed draft");
  shell.submit();
  assert.equal(shell.state().phase, "ready");
  assert.equal(shell.state().operation, null);
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);

  shell.edit("note-text", "  First accepted edit  ");
  assert.equal(shell.state().phase, "draft");
  assert.deepEqual(shell.state().accepted, ["Planning note", "20", "0"]);
  const firstOperation = acceptCurrent(shell);
  assert.equal(firstOperation.payload.text, "First accepted edit");
  assert.equal(firstOperation.payload.x, 20);
  assert.deepEqual(shell.state().accepted, ["First accepted edit", "20", "1"]);
  assert.equal(shell.state().phase, "saved");

  shell.edit("note-x", "47");
  assert.equal(shell.state().phase, "draft");
  assert.deepEqual(shell.state().accepted, ["First accepted edit", "20", "1"]);
  shell.edit("note-x", "20");
  assert.equal(shell.state().phase, "saved");
  shell.edit("note-text", "Temporary second text");
  assert.equal(shell.state().phase, "draft");
  shell.edit("note-text", "First accepted edit");
  assert.equal(shell.state().phase, "saved");
  shell.submit();
  assert.equal(shell.state().phase, "saved");
  assert.equal(shell.state().operation, null);
  assert.deepEqual(shell.state().accepted, ["First accepted edit", "20", "1"]);

  shell.edit("note-x", "48");
  assert.equal(shell.state().phase, "draft");
  assert.deepEqual(shell.state().accepted, ["First accepted edit", "20", "1"]);
  const secondOperation = acceptCurrent(shell);
  assert.equal(secondOperation.baseRevision, "1");
  assert.equal(secondOperation.payload.text, "First accepted edit");
  assert.equal(secondOperation.payload.x, 48);
  assert.deepEqual(shell.state().accepted, ["First accepted edit", "48", "2"]);
  assert.equal(shell.state().phase, "saved");
});

test("correcting invalid text clears its alert and leaves the input focusable", () => {
  const shell = startShell();
  const text = shell.get("note-text");
  const error = shell.get("save-error");

  shell.edit("note-text", "   ");
  shell.submit();
  assert.equal(text.getAttribute("aria-invalid"), "true");
  assert.equal(text.getAttribute("aria-describedby"), "save-error");
  assert.equal(error.textContent, "Enter 1 to 80 characters of note text.");
  assert.equal(shell.state().phase, "draft");
  assert.equal(text.focusCalls, 1);
  assert.equal(shell.activeElement(), text);

  shell.edit("note-text", "Corrected note");
  assert.equal(text.getAttribute("aria-invalid"), null);
  assert.equal(text.getAttribute("aria-describedby"), null);
  assert.equal(error.textContent, "");
  assert.equal(shell.state().phase, "draft");
  text.focus();
  assert.equal(text.focusCalls, 2);
});
