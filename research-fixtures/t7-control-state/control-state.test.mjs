import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const fixturePath = new URL("../t7-shell/index.html", import.meta.url);
const html = await readFile(fixturePath, "utf8");
const inlineScript = extractShellScript(html);

function extractShellScript(source) {
  const tags = [...source.matchAll(/<\/?script\b[^>]*>/gi)];
  assert.equal(tags.length, 2, "shell fixture must have exactly one script");
  const [open, close] = tags;
  assert.ok(["<script>", '<script id="shell-init">'].includes(open[0]));
  assert.equal(close[0], "</script>");
  return source.slice(open.index + open[0].length, close.index);
}

class ElementDouble {
  constructor(id) {
    this.id = id;
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.value = "";
    this.hidden = false;
    this.readOnly = false;
    this.open = false;
    this._textContent = "";
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type, fields = {}) {
    const event = { type, target: this, preventDefault() {}, ...fields };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  click() { this.dispatch("click"); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  get textContent() { return this._textContent; }
  set textContent(value) { this._textContent = String(value); }
  get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); }
  set valueAsNumber(value) { this.value = String(value); }
  contains(element) { return element === this; }
  focus() { this.ownerDocument.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function startShell() {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  const elements = new Map(ids.map((id) => [id, new ElementDouble(id)]));
  const document = {
    activeElement: null,
    getElementById(id) {
      const element = elements.get(id);
      assert.ok(element, `fixture element #${id} exists`);
      return element;
    },
  };
  for (const element of elements.values()) element.ownerDocument = document;
  vm.runInNewContext(inlineScript, { document, location: { search: "" } }, {
    filename: "research-fixtures/t7-shell/index.html:inline-script",
  });

  const get = (id) => elements.get(id);
  const edit = (text, x) => {
    if (text !== undefined) get("note-text").value = text;
    if (x !== undefined) get("note-x").value = String(x);
    get("note-form").dispatch("input");
  };
  const submit = () => get("note-form").dispatch("submit");
  const state = () => ({
    phase: get("save-status").dataset.phase,
    status: get("save-status").textContent,
    accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => get(id).textContent),
    draft: ["note-text", "note-x"].map((id) => id === "note-x" ? get(id).valueAsNumber : get(id).value),
    operation: get("save-status").dataset.operation ?? null,
    saveDisabled: get("save").getAttribute("aria-disabled"),
    readOnly: get("note-text").readOnly,
  });
  const activate = (control) => control === "save" ? submit() : get(controls[control]).click();
  const controls = {
    save: "save",
    receipt: "accept",
    rejection: "reject",
    staleReceipt: "stale-receipt",
    interrupt: "interrupt",
    reconnect: "reconnect",
  };
  return { get, edit, submit, state, activate, controls };
}

const expectedAvailability = {
  ready:         { save: false, receipt: false, rejection: false, staleReceipt: false, interrupt: false, reconnect: false },
  draft:         { save: true,  receipt: false, rejection: false, staleReceipt: false, interrupt: false, reconnect: false },
  pending:       { save: false, receipt: true,  rejection: true,  staleReceipt: true,  interrupt: true,  reconnect: false },
  unconfirmed:   { save: false, receipt: false, rejection: false, staleReceipt: false, interrupt: false, reconnect: true  },
  retry:         { save: true,  receipt: false, rejection: false, staleReceipt: false, interrupt: false, reconnect: false },
  rejected:      { save: true,  receipt: false, rejection: false, staleReceipt: false, interrupt: false, reconnect: false },
  saved:         { save: false, receipt: true,  rejection: false, staleReceipt: false, interrupt: false, reconnect: false },
};

function arrange(shell, state) {
  if (state === "draft") shell.edit("Changed note", 27);
  if (["pending", "unconfirmed", "retry", "rejected", "saved"].includes(state)) {
    shell.edit("Changed note", 27);
    shell.submit();
  }
  if (["unconfirmed", "retry"].includes(state)) shell.activate("interrupt");
  if (state === "retry") shell.activate("reconnect");
  if (state === "rejected") shell.activate("rejection");
  if (state === "saved") shell.activate("receipt");
  assert.equal(shell.state().phase, state, `arrangement creates ${state}`);
}

test("independent availability table matches accessible disabled state and activation effect", () => {
  for (const [phase, expected] of Object.entries(expectedAvailability)) {
    for (const [control, available] of Object.entries(expected)) {
      const shell = startShell();
      arrange(shell, phase);
      const element = shell.get(shell.controls[control]);
      assert.equal(element.getAttribute("aria-disabled"), String(!available), `${phase}/${control} aria-disabled`);

      const before = shell.state();
      shell.activate(control);
      const after = shell.state();
      if (!available || (phase === "saved" && control === "receipt") || control === "staleReceipt") {
        assert.deepEqual(after, before, `${phase}/${control} activation has no effect`);
      } else {
        assert.notDeepEqual(after, before, `${phase}/${control} activation has an effect`);
      }
    }
  }
});

test("repeated activation does not repeat a completed or still pending transition", () => {
  for (const [phase, control] of [
    ["draft", "save"], ["pending", "receipt"], ["pending", "rejection"],
    ["pending", "staleReceipt"], ["pending", "interrupt"], ["unconfirmed", "reconnect"],
  ]) {
    const shell = startShell();
    arrange(shell, phase);
    shell.activate(control);
    const once = shell.state();
    shell.activate(control);
    assert.deepEqual(shell.state(), once, `${phase}/${control} repeated activation is inert`);
  }
});

test("reverting a draft edit returns to the clean ready baseline", () => {
  const shell = startShell();
  const baseline = shell.state();
  shell.edit("Changed note", 27);
  assert.equal(shell.state().phase, "draft");
  shell.edit("Planning note", 20);
  assert.deepEqual(shell.state(), baseline);
});
