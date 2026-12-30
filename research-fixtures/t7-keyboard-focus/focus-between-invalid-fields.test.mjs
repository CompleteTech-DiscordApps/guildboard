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
  assert.ok(["<script>", '<script id="shell-init">'].includes(open[0]), "unexpected shell script tag");
  assert.equal(close[0], "</script>");
  const script = source.slice(open.index + open[0].length, close.index);
  assert.ok(script.trim(), "shell script must not be empty");
  return script;
}

test("shell extraction accepts only one nonempty bare or shell-init script", () => {
  const bare = "<script>init();</script>";
  const marked = '<script id="shell-init">init();</script>';
  assert.equal(extractShellScript(bare), "init();");
  assert.equal(extractShellScript(marked), "init();");
  assert.throws(() => extractShellScript(bare + marked), /exactly one script/);
  assert.throws(() => extractShellScript(""), /exactly one script/);
  assert.throws(() => extractShellScript("<script>  </script>"), /must not be empty/);
  assert.throws(() => extractShellScript('<script id="other">init();</script>'), /unexpected shell script tag/);
});

class ElementDouble {
  constructor(id) {
    this.id = id;
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this._textContent = "";
    this.value = "";
    this.valueAsNumber = NaN;
    this.hidden = false;
    this.readOnly = false;
    this.open = false;
    this.focusCalls = [];
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  get textContent() {
    return this._textContent;
  }

  set textContent(value) {
    this._textContent = String(value);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  focus() {
    this.focusCalls.push(this.id);
    this.ownerDocument.activeElement = this;
  }

  contains(element) {
    return element === this;
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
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
      element.ownerDocument = document;
      return element;
    },
  };
  for (const element of elements.values()) element.ownerDocument = document;

  vm.runInNewContext(inlineScript, { document, location: { search: "" } }, {
    filename: "research-fixtures/t7-shell/index.html:inline-script",
  });

  const text = elements.get("note-text");
  const position = elements.get("note-x");
  const form = elements.get("note-form");
  const submit = () => {
    let prevented = false;
    form.dispatch("submit", { preventDefault() { prevented = true; } });
    return prevented;
  };
  const input = (value, numericValue) => {
    if (value !== undefined) text.value = value;
    if (numericValue !== undefined) {
      position.value = String(numericValue);
      position.valueAsNumber = numericValue;
    }
    form.dispatch("input");
  };

  return { elements, text, position, submit, input };
}

function assertAssociatedOnly(field, other, error, message) {
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(field.getAttribute("aria-describedby"), "save-error");
  assert.equal(other.getAttribute("aria-invalid"), null);
  assert.equal(other.getAttribute("aria-describedby"), null);
  assert.equal(error.textContent, message);
}

test("correction moves validation focus and its description from text to fractional position", () => {
  const shell = createShell();
  const error = shell.elements.get("save-error");

  shell.input("", 20.5);
  assert.equal(shell.submit(), true, "invalid submit is prevented");
  assert.deepEqual(shell.text.focusCalls, ["note-text"]);
  assertAssociatedOnly(shell.text, shell.position, error, "Enter 1 to 80 characters of note text.");

  shell.input("Corrected note");
  assert.equal(shell.text.getAttribute("aria-invalid"), null, "editing clears stale text invalid state");
  assert.equal(shell.text.getAttribute("aria-describedby"), null, "editing clears stale text description");
  assert.equal(shell.submit(), true, "fractional position submit is prevented");
  assert.deepEqual(shell.position.focusCalls, ["note-x"]);
  assertAssociatedOnly(shell.position, shell.text, error, "Enter a whole-number position from 0 to 100.");
});

for (const endpoint of [0, 100]) {
  test(`corrected note submits at inclusive position endpoint ${endpoint}`, () => {
    const shell = createShell();
    const accepted = shell.elements.get("accepted-text");
    const acceptedX = shell.elements.get("accepted-x");
    const acceptedRevision = shell.elements.get("accepted-revision");

    shell.input("", 20.5);
    assert.equal(shell.submit(), true);
    assert.deepEqual(shell.text.focusCalls, ["note-text"]);
    shell.input("Corrected note");
    assert.equal(shell.submit(), true);
    assert.deepEqual(shell.position.focusCalls, ["note-x"]);
    shell.input(undefined, endpoint);
    assert.equal(shell.submit(), true, "valid endpoint submit is handled by the form");

    assert.equal(shell.elements.get("save-status").dataset.phase, "pending");
    assert.equal(accepted.textContent, "Planning note");
    assert.equal(acceptedX.textContent, "20");
    assert.equal(acceptedRevision.textContent, "0");
  });
}
