import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const shellPath = new URL("../t7-shell/index.html", import.meta.url);

function makeElement(id) {
  const listeners = new Map();
  const attributes = new Map();
  const assignments = [];
  let textContent = "";
  return {
    id,
    assignments,
    dataset: {},
    hidden: false,
    readOnly: false,
    value: "",
    open: false,
    get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); },
    get textContent() { return textContent; },
    set textContent(value) {
      textContent = String(value);
      assignments.push(textContent);
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    removeAttribute(name) { attributes.delete(name); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    addEventListener(type, listener) {
      const registered = listeners.get(type) ?? [];
      registered.push(listener);
      listeners.set(type, registered);
    },
    dispatch(type, event = {}) {
      for (const listener of listeners.get(type) ?? []) listener({ preventDefault() {}, ...event });
    },
    click() { this.dispatch("click"); },
    focus() { document.activeElement = this; },
    contains(element) { return element === this || element?.parent === this; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
}

async function bootShell() {
  const html = await readFile(shellPath, "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, "source fixture has an inline script");

  const ids = [...script.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
  const elements = new Map([...new Set(ids)].map((id) => [id, makeElement(id)]));
  const document = {
    activeElement: null,
    getElementById(id) {
      assert.ok(elements.has(id), `DOM double is missing #${id}`);
      return elements.get(id);
    },
  };
  runInNewContext(script, { document, location: { search: "" }, URLSearchParams, BigInt, console });
  return { elements, document };
}

function edits(fixture, text) {
  const input = fixture.elements.get("note-text");
  input.value = text;
  fixture.elements.get("note-form").dispatch("input");
}

function submit(fixture) {
  fixture.elements.get("note-form").dispatch("submit");
}

function click(fixture, id) {
  fixture.elements.get(id).click();
}

function takeTrace(fixture) {
  const ids = ["save-status", "details-status", "save-error", "details-error"];
  const result = Object.fromEntries(ids.map((id) => [id, [...fixture.elements.get(id).assignments]]));
  for (const id of ids) fixture.elements.get(id).assignments.length = 0;
  return result;
}

function expectWrites(trace, expected) {
  for (const [id, values] of Object.entries(expected)) {
    assert.deepEqual(trace[id], values, `${id} textContent assignments`);
  }
}

test("the source shell announces transitions once and does not rewrite unchanged live regions", async () => {
  const fixture = await bootShell();
  takeTrace(fixture);

  edits(fixture, "Draft alpha");
  expectWrites(takeTrace(fixture), {
    "save-status": ["Unsaved draft."],
    "details-status": ["Unsaved draft."],
    "save-error": [],
    "details-error": [],
  });
  edits(fixture, "Draft beta");
  expectWrites(takeTrace(fixture), {
    "save-status": [], "details-status": [], "save-error": [], "details-error": [],
  });
  edits(fixture, "Draft gamma");
  expectWrites(takeTrace(fixture), {
    "save-status": [], "details-status": [], "save-error": [], "details-error": [],
  });

  submit(fixture);
  expectWrites(takeTrace(fixture), {
    "save-status": ["Waiting for a simulated receipt."],
    "details-status": ["Waiting for a simulated receipt."],
    "save-error": [], "details-error": [],
  });
  click(fixture, "stale-receipt");
  expectWrites(takeTrace(fixture), {
    "save-status": [], "details-status": [], "save-error": [], "details-error": [],
  });

  click(fixture, "reject");
  expectWrites(takeTrace(fixture), {
    "save-status": ["Draft retained."],
    "details-status": ["Draft retained."],
    "save-error": ["The simulated save was rejected. Review the draft and submit it again."],
    "details-error": ["The simulated save was rejected. Review the draft and submit it again."],
  });
  edits(fixture, "Corrected draft");
  expectWrites(takeTrace(fixture), {
    "save-status": ["Unsaved draft."],
    "details-status": ["Unsaved draft."],
    "save-error": [""],
    "details-error": [""],
  });

  submit(fixture);
  expectWrites(takeTrace(fixture), {
    "save-status": ["Waiting for a simulated receipt."],
    "details-status": ["Waiting for a simulated receipt."],
    "save-error": [], "details-error": [],
  });
  click(fixture, "accept");
  expectWrites(takeTrace(fixture), {
    "save-status": ["Saved revision 1 (simulated)."],
    "details-status": ["Saved revision 1 (simulated)."],
    "save-error": [], "details-error": [],
  });
});

test("the trace assertion detects redundant identical writes", () => {
  const trace = {
    "save-status": ["Unsaved draft.", "Unsaved draft."],
  };
  assert.throws(
    () => expectWrites(trace, { "save-status": ["Unsaved draft."] }),
    /textContent assignments/,
  );
});
