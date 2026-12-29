import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";

const prototypeUrl = new URL("../../docs/research/t7-outline-prototype.html", import.meta.url);

class Element {
  constructor(id = "") {
    this.id = id;
    this.value = "";
    this.textContent = "";
    this.maxLength = 200;
    this.min = "0";
    this.max = "1000";
    this.disabled = false;
    this.readOnly = false;
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
  }

  set value(value) { this._value = String(value); }
  get value() { return this._value; }
  get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  contains(element) { return this.children.some((child) => child === element || child.contains?.(element)); }
  setAttribute(name, value) { this.attributes ??= {}; this.attributes[name] = String(value); }
  querySelectorAll(selector) {
    assert.equal(selector, "[data-object]");
    return this.children.flatMap((item) => item.children.filter((child) => child.dataset.object));
  }
  focus() { document.activeElement = this; focusCalls.push(this.id || this.dataset.object); }
}

let document;
let focusCalls;

async function fixture() {
  const html = await readFile(prototypeUrl, "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, "prototype has one inline interaction script");

  const elements = new Map();
  for (const id of [
    "status", "permission", "object-list", "editor-heading", "object-text", "object-x", "object-y",
    "error", "editor", "queue", "accept", "reject", "revoke", "disconnect", "reconnect", "verify",
    "lab-heading", "help", "guide", "close-guide",
  ]) elements.set(id, new Element(id));
  elements.get("object-list").contains = (element) =>
    elements.get("object-list").children.some((item) => item.children.includes(element));

  focusCalls = [];
  document = {
    activeElement: new Element("body"),
    getElementById(id) { assert.ok(elements.has(id), `unexpected element lookup: ${id}`); return elements.get(id); },
    createElement(tag) { return new Element(tag); },
  };
  const window = {};
  runInNewContext(scripts[0][1], { document, window, structuredClone, Number, Map, String });

  const click = (id) => elements.get(id).dispatch("click");
  const submit = () => elements.get("editor").dispatch("submit", { preventDefault() {} });
  const setDraft = (text) => {
    elements.get("object-text").value = text;
    elements.get("object-x").value = "41";
    elements.get("object-y").value = "81";
    elements.get("object-text").dispatch("input");
  };
  return { elements, click, submit, setDraft, state: () => window.fixtureState() };
}

test("disconnect then revoke feedback blocks premature verification and keeps the draft", async () => {
  const f = await fixture();
  const { elements, click, submit, setDraft, state } = f;

  setDraft("Pending moderation draft");
  submit();
  elements.get("reject").focus();
  click("disconnect");
  assert.equal(elements.get("permission").textContent, "Disconnected; editing unavailable.");
  assert.equal(elements.get("status").textContent, "Disconnected; change outcome remains unconfirmed.");
  click("revoke");
  assert.equal(elements.get("permission").textContent, "Disconnected; editing unavailable.");
  click("verify");

  assert.deepEqual(state(), {
    accepted: [
      { id: "note-a", name: "Kickoff note", text: "Agree on the board goal.", x: 40, y: 80 },
      { id: "note-b", name: "Next step", text: "Write the first action.", x: 280, y: 160 },
    ],
    pending: { id: "note-a", name: "Kickoff note", text: "Pending moderation draft", x: 41, y: 81 },
    connected: false,
    verified: false,
    revision: 0,
  });
  assert.equal(elements.get("permission").textContent, "Disconnected; editing unavailable.");
  assert.equal(elements.get("status").textContent, "Editing revoked; unconfirmed draft preserved.");
  assert.deepEqual(focusCalls, ["reject"]);
  assert.equal(elements.get("accept").disabled, true);
  assert.equal(elements.get("reject").disabled, false);

  click("reconnect");
  assert.equal(state().connected, true);
  assert.equal(state().verified, false);
  assert.equal(state().pending.text, "Pending moderation draft");
  assert.equal(elements.get("permission").textContent, "Editing unavailable; writer verification required.");
  assert.equal(elements.get("accept").disabled, true);
  assert.equal(elements.get("reject").disabled, false);

  click("reject");
  assert.equal(state().pending, null);
  assert.equal(state().revision, 0);
  assert.equal(state().accepted[0].text, "Agree on the board goal.");
  assert.equal(elements.get("object-text").value, "Pending moderation draft");
  assert.equal(elements.get("status").textContent, "Change rejected; local draft preserved.");
  assert.deepEqual(focusCalls, ["reject", "lab-heading"]);
});

test("verified connected acceptance advances the synthetic accepted revision", async () => {
  const f = await fixture();
  const { elements, click, submit, setDraft, state } = f;

  setDraft("Verified accepted draft");
  submit();
  assert.equal(state().revision, 0);
  assert.equal(elements.get("accept").disabled, false);
  click("accept");

  assert.equal(state().connected, true);
  assert.equal(state().verified, true);
  assert.equal(state().pending, null);
  assert.equal(state().revision, 1);
  assert.equal(state().accepted[0].text, "Verified accepted draft");
  assert.equal(elements.get("status").textContent,
    "Local fixture accepted revision 1; no network durability was tested.");
});
