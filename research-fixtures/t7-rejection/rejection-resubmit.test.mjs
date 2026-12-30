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
  focus() { this.focused = true; }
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
  vm.runInContext(`${script}\n;globalThis.__test = { getState: () => ({ accepted, operation, phase }) };`, context);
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
    error: getElementById("save-error").textContent,
    accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => getElementById(id).textContent),
    draft: ["note-text", "note-x"].map((id) => getElementById(id).value),
    operation: context.__test.getState().operation,
  });
  return { click, edit, submit, state };
}

test("confirmed rejection retains edited text; stale receipt cannot promote resubmission", () => {
  const shell = startShell();
  shell.edit("note-text", "Rejected wording");
  shell.edit("note-x", "36");
  shell.submit();
  const first = shell.state();
  assert.equal(first.phase, "pending");
  assert.deepEqual(first.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(first.draft, ["Rejected wording", "36"]);

  shell.click("reject");
  const rejected = shell.state();
  assert.equal(rejected.phase, "rejected");
  assert.equal(rejected.status, "Draft retained.");
  assert.equal(rejected.error, "The simulated save was rejected. Review the draft and submit it again.");
  assert.deepEqual(rejected.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(rejected.draft, ["Rejected wording", "36"]);
  assert.equal(rejected.operation, null);

  shell.edit("note-text", "Corrected wording");
  const corrected = shell.state();
  assert.equal(corrected.phase, "draft");
  assert.deepEqual(corrected.draft, ["Corrected wording", "36"]);
  shell.submit();
  const pending = shell.state();
  const submitted = pending.operation;
  assert.equal(pending.phase, "pending");
  assert.equal(submitted.baseRevision, "0");
  assert.equal(JSON.stringify(submitted.payload), JSON.stringify({ text: "Corrected wording", x: 36 }));
  assert.deepEqual(pending.accepted, ["Planning note", "20", "0"]);
  assert.equal(pending.status, "Waiting for a simulated receipt.");

  shell.click("stale-receipt");
  const afterStale = shell.state();
  assert.equal(afterStale.phase, "pending");
  assert.equal(afterStale.operation.operationId, submitted.operationId);
  assert.deepEqual(afterStale.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(afterStale.draft, ["Corrected wording", "36"]);
  assert.equal(afterStale.status, "Waiting for a simulated receipt.");

  shell.click("accept");
  const accepted = shell.state();
  assert.equal(accepted.phase, "saved");
  assert.equal(accepted.status, "Saved revision 1 (simulated).");
  assert.deepEqual(accepted.accepted, ["Corrected wording", "36", "1"]);
  assert.deepEqual(accepted.draft, ["Corrected wording", "36"]);
  shell.click("accept");
  assert.deepEqual(shell.state().accepted, ["Corrected wording", "36", "1"]);
});

test("position-only correction preserves accepted text; reverting clears the local draft", () => {
  const shell = startShell();
  shell.edit("note-x", "44");
  shell.submit();
  shell.click("reject");
  const rejected = shell.state();
  assert.equal(rejected.phase, "rejected");
  assert.deepEqual(rejected.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(rejected.draft, ["Planning note", "44"]);

  shell.edit("note-x", "52");
  assert.deepEqual(shell.state().draft, ["Planning note", "52"]);
  shell.submit();
  const pending = shell.state();
  assert.equal(JSON.stringify(pending.operation.payload), JSON.stringify({ text: "Planning note", x: 52 }));
  assert.deepEqual(pending.accepted, ["Planning note", "20", "0"]);

  shell.click("reject");
  shell.edit("note-x", "20");
  const reverted = shell.state();
  assert.equal(reverted.phase, "ready");
  assert.equal(reverted.operation, null);
  assert.deepEqual(reverted.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(reverted.draft, ["Planning note", "20"]);
  assert.equal(reverted.status, "Ready to edit.");
});
