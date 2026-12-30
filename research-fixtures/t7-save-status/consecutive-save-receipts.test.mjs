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
  const document = { getElementById };
  const context = vm.createContext({
    document,
    location: { search: "" },
    Map,
    BigInt,
  });
  vm.runInContext(`${script}\n;globalThis.__test = { receiveReceipt, getState: () => ({ accepted, operation, phase }) };`, context);
  const click = (id) => getElementById(id).click();
  const edit = (id, value) => {
    const input = getElementById(id);
    input.value = value;
    getElementById("note-form").dispatch("input", { target: input });
  };
  const submit = () => getElementById("note-form").dispatch("submit");
  const state = () => ({
    phase: getElementById("save-status").dataset.phase,
    status: getElementById("save-status").textContent,
    accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => getElementById(id).textContent),
    draft: ["note-text", "note-x"].map((id) => getElementById(id).value),
    operation: context.__test.getState().operation,
  });
  return { click, edit, submit, state, receiveReceipt: (receipt) => context.__test.receiveReceipt(receipt) };
}

test("only the matching receipt promotes the second consecutive save", () => {
  const shell = startShell();

  shell.edit("note-text", "First saved draft");
  shell.edit("note-x", "31");
  shell.submit();
  const firstOperation = shell.state().operation;
  shell.click("accept");
  const firstReceipt = {
    version: 1,
    operationId: firstOperation.operationId,
    boardId: firstOperation.boardId,
    lineageId: firstOperation.lineageId,
    revision: "1",
    outcome: "accepted",
  };
  assert.deepEqual(shell.state().accepted, ["First saved draft", "31", "1"]);

  shell.edit("note-text", "Different second draft");
  shell.edit("note-x", "47");
  shell.submit();
  const pending = shell.state();
  const secondOperation = pending.operation;
  const frozenIntent = JSON.stringify(secondOperation);
  assert.notEqual(secondOperation.operationId, firstOperation.operationId);
  assert.equal(secondOperation.baseRevision, "1");
  assert.deepEqual(pending.draft, ["Different second draft", "47"]);
  assert.equal(pending.status, "Waiting for a simulated receipt.");
  assert.deepEqual(pending.accepted, ["First saved draft", "31", "1"]);

  const matchingSecondReceipt = {
    version: 1,
    operationId: secondOperation.operationId,
    boardId: secondOperation.boardId,
    lineageId: secondOperation.lineageId,
    revision: "2",
    outcome: "accepted",
  };
  const nextRevisionOldOperation = { ...firstReceipt, revision: "2" };
  const variants = [
    firstReceipt,
    nextRevisionOldOperation,
    { ...matchingSecondReceipt, version: 2 },
    { ...matchingSecondReceipt, outcome: "rejected" },
    { ...matchingSecondReceipt, boardId: "other-board" },
    { ...matchingSecondReceipt, lineageId: "previous-lineage" },
    { ...matchingSecondReceipt, revision: "3" },
  ];

  for (const receipt of variants) {
    shell.receiveReceipt(receipt);
    const afterRefusal = shell.state();
    assert.equal(afterRefusal.phase, "pending");
    assert.equal(afterRefusal.status, "Waiting for a simulated receipt.");
    assert.deepEqual(afterRefusal.accepted, ["First saved draft", "31", "1"]);
    assert.deepEqual(afterRefusal.draft, ["Different second draft", "47"]);
    assert.equal(JSON.stringify(afterRefusal.operation), frozenIntent);
  }

  shell.click("interrupt");
  assert.equal(shell.state().phase, "unconfirmed");
  shell.click("reconnect");
  assert.equal(shell.state().phase, "retry");
  shell.submit();
  assert.equal(shell.state().phase, "pending");
  assert.equal(JSON.stringify(shell.state().operation), frozenIntent);

  shell.receiveReceipt(matchingSecondReceipt);
  assert.equal(shell.state().phase, "saved");
  assert.deepEqual(shell.state().accepted, ["Different second draft", "47", "2"]);
  assert.deepEqual(shell.state().draft, ["Different second draft", "47"]);
  shell.receiveReceipt(matchingSecondReceipt);
  assert.deepEqual(shell.state().accepted, ["Different second draft", "47", "2"]);
});
