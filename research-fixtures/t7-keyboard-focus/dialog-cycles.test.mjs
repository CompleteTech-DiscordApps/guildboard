import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const fixturePath = new URL("../t7-shell/index.html", import.meta.url);
const html = await readFile(fixturePath, "utf8");
const script = extractShellScript(html);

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
    this.textContent = "";
    this.value = "";
    this.valueAsNumber = NaN;
    this.hidden = false;
    this.readOnly = false;
    this.open = false;
    this.focusCalls = 0;
    this.openCalls = 0;
    this.closeCalls = 0;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  listenerCount(type) {
    return (this.listeners.get(type) ?? []).length;
  }

  dispatch(type, event = {}) {
    const dispatched = {
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      ...event,
    };
    for (const listener of this.listeners.get(type) ?? []) listener(dispatched);
    return dispatched;
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }

  focus() {
    this.focusCalls += 1;
    this.ownerDocument.activeElement = this;
  }

  contains(element) { return element === this; }

  showModal() {
    this.openCalls += 1;
    this.returnFocus = this.ownerDocument.activeElement;
    this.open = true;
  }

  close() {
    if (!this.open) return;
    this.closeCalls += 1;
    this.open = false;
    // Model the native dialog's opener restoration so read-loss cleanup must
    // explicitly move focus again after hiding the opener.
    this.returnFocus?.focus();
    this.dispatch("close");
  }
}

function createShell() {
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
  vm.runInNewContext(script, { document, location: { search: "" } }, {
    filename: "research-fixtures/t7-shell/index.html:inline-script",
  });

  const el = (id) => elements.get(id);
  const input = (text, x) => {
    if (text !== undefined) el("note-text").value = text;
    if (x !== undefined) {
      el("note-x").value = String(x);
      el("note-x").valueAsNumber = x;
    }
    el("note-form").dispatch("input");
  };
  const submit = () => el("note-form").dispatch("submit");
  const open = () => el("board-details").dispatch("click");

  return { el, input, submit, open, document };
}

test("repeated dialog cycles keep both Tab directions on Close and leave other keys available", () => {
  const shell = createShell();
  const dialog = shell.el("details-dialog");
  const close = shell.el("details-close");
  const opener = shell.el("board-details");
  const unrelated = { key: "ArrowLeft" };

  assert.equal(dialog.listenerCount("keydown"), 1);
  for (let cycle = 0; cycle < 6; cycle += 1) {
    shell.open();
    assert.equal(dialog.open, true);
    assert.equal(shell.document.activeElement, close);
    for (const shiftKey of [false, true]) {
      const tab = dialog.dispatch("keydown", { key: "Tab", shiftKey });
      assert.equal(tab.defaultPrevented, true);
      assert.equal(shell.document.activeElement, close);
    }
    const other = dialog.dispatch("keydown", unrelated);
    assert.equal(other.defaultPrevented, false);
    assert.equal(shell.document.activeElement, close);
    close.dispatch("click");
    assert.equal(dialog.open, false);
    assert.equal(dialog.listenerCount("keydown"), 1, "reopening must not register another key handler");
    assert.equal(shell.document.activeElement, opener, "simulated close restores the opener while it remains available");
  }
  assert.equal(dialog.openCalls, 6);
  assert.equal(dialog.closeCalls, 6);
});

test("opening with a dirty draft and after an interrupted save keeps dialog focus and status", () => {
  const shell = createShell();
  shell.input("Unsaved details", 27);
  assert.equal(shell.el("save-status").dataset.phase, "draft");
  shell.open();
  assert.equal(shell.document.activeElement, shell.el("details-close"));
  assert.match(shell.el("details-status").textContent, /Unsaved draft/);
  shell.el("details-close").dispatch("click");
  assert.equal(shell.document.activeElement, shell.el("board-details"));

  shell.submit();
  assert.equal(shell.el("save-status").dataset.phase, "pending");
  shell.el("interrupt").dispatch("click");
  assert.equal(shell.el("save-status").dataset.phase, "unconfirmed");
  shell.open();
  assert.equal(shell.document.activeElement, shell.el("details-close"));
  assert.match(shell.el("details-status").textContent, /outcome unknown/);
  assert.equal(shell.el("details-dialog").listenerCount("keydown"), 1);
});

test("read loss while open closes the dialog and leaves visible focus on the safe status", () => {
  const shell = createShell();
  const dialog = shell.el("details-dialog");
  const opener = shell.el("board-details");
  const status = shell.el("save-status");

  shell.open();
  assert.equal(shell.document.activeElement, shell.el("details-close"));
  shell.el("lose-read").dispatch("click");

  assert.equal(dialog.open, false);
  assert.equal(dialog.closeCalls, 1);
  assert.equal(opener.hidden, true);
  assert.equal(shell.el("workspace").hidden, true);
  assert.equal(status.dataset.phase, "unavailable");
  assert.equal(shell.document.activeElement, status, "the final explicit focus target remains visible and authorized");
  assert.equal(opener.hidden, true, "the hidden opener cannot be the final focus destination");
});
