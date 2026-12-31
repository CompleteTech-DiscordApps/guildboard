import assert from "node:assert/strict";
import { test } from "node:test";

import { createPointPlacementFixture } from "./point-placement.mjs";

function makeElement(tagName) {
  const attributes = new Map();
  const listeners = new Map();
  const children = [];
  let text = "";
  return {
    tagName,
    children,
    parentNode: null,
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    appendChild(child) { child.parentNode = this; children.push(child); return child; },
    replaceChildren(...next) {
      for (const child of children) child.parentNode = null;
      children.length = 0;
      for (const child of next) this.appendChild(child);
    },
    addEventListener(type, listener) {
      const registered = listeners.get(type) ?? [];
      registered.push(listener);
      listeners.set(type, registered);
    },
    dispatch(type, event = {}) {
      for (const listener of listeners.get(type) ?? []) listener({ preventDefault() {}, ...event });
    },
    click() { this.dispatch("click"); },
    get textContent() { return text + children.map((child) => child.textContent).join(""); },
    set textContent(value) { text = String(value); this.replaceChildren(); },
  };
}

function makeDocument() {
  return { createElement: makeElement };
}

function descendants(node) {
  return node.children.flatMap((child) => [child, ...descendants(child)]);
}

function button(root, label) {
  return descendants(root).find((node) => node.tagName === "button" && node.textContent === label);
}

function byLabel(root, label) {
  return descendants(root).find((node) => node.getAttribute("aria-label") === label);
}

function observation(clientAnchor, editorOffset, viewport) {
  return { clientAnchor, editorOffset, viewport };
}

const first = observation({ x: 100, y: 120 }, { x: 20, y: 20 }, { scrollX: 0, scrollY: 0, zoom: 1 });
const movedViewport = observation({ x: 250, y: 230 }, { x: 30, y: 30 }, { scrollX: 10, scrollY: 20, zoom: 2 });

function makeFixture(options) {
  return createPointPlacementFixture(makeDocument(), options);
}

test("places two separately activated corners, previews normalized bounds, then requires explicit confirmation", () => {
  const fixture = makeFixture();
  const status = descendants(fixture.root).find((node) => node.getAttribute("role") === "status");
  const preview = byLabel(fixture.root, "Proposed rectangle bounds");
  assert.ok(status, "step feedback is exposed through a named status region");
  assert.equal(status.getAttribute("aria-live"), "polite");
  assert.equal(button(fixture.root, "Cancel placement")?.type, "button", "cancel is a keyboard-operable native button");
  assert.equal(button(fixture.root, "Go back")?.type, "button", "back is a keyboard-operable native button");

  assert.equal(fixture.getState().step, "first");
  assert.match(status.textContent, /first corner/i);
  assert.equal(fixture.activate(first), true);
  assert.equal(fixture.getState().step, "second");
  assert.match(status.textContent, /opposite corner/i);
  assert.equal(fixture.activate(movedViewport), true);

  assert.equal(fixture.getState().step, "review");
  assert.deepEqual(fixture.getState().proposal, { x: 80, y: 80, width: 20, height: 20 });
  assert.match(preview.textContent, /x 80, y 80, width 20, height 20/);
  assert.match(status.textContent, /review|confirm/i);
  assert.equal(button(fixture.root, "Confirm rectangle")?.tagName, "button");
  assert.equal(fixture.activate(first), false, "a third activation cannot silently alter a preview");
  assert.equal(fixture.getState().step, "review");

  button(fixture.root, "Confirm rectangle").click();
  assert.equal(fixture.getState().step, "confirmed");
  assert.deepEqual(fixture.getState().proposal, { x: 80, y: 80, width: 20, height: 20 });
});

test("converts reversed corner order independently using the viewport at each activation", () => {
  const fixture = makeFixture();
  assert.equal(fixture.activate(movedViewport), true);
  assert.equal(fixture.activate(first), true);
  assert.deepEqual(fixture.getState().proposal, { x: 80, y: 80, width: 20, height: 20 });
});

test("rejects zero-area and accidental repeated activation without advancing", () => {
  const fixture = makeFixture();
  assert.equal(fixture.activate(first), true);
  assert.equal(fixture.activate(first), false, "repeated same point is not a rectangle");
  assert.equal(fixture.getState().step, "second");
  assert.equal(fixture.getState().proposal, null);
  assert.match(fixture.getState().message, /zero.area/i);
  assert.equal(fixture.activate(movedViewport), true, "the user can continue with a distinct opposite corner");
  assert.equal(fixture.getState().step, "review");
});

test("Go back from review returns to the opposite-corner step and preserves the first corner", () => {
  const fixture = makeFixture();
  fixture.activate(first);
  fixture.activate(movedViewport);
  assert.equal(button(fixture.root, "Go back")?.tagName, "button");
  button(fixture.root, "Go back").click();
  assert.equal(fixture.getState().step, "second");
  assert.equal(fixture.getState().proposal, null);
  assert.deepEqual(fixture.getState().first, { x: 80, y: 100 });
  assert.equal(fixture.activate(movedViewport), true);
  assert.equal(fixture.getState().step, "review");
});

test("Go back from the opposite-corner step returns to the first-corner step", () => {
  const fixture = makeFixture();
  fixture.activate(first);
  button(fixture.root, "Go back").click();
  assert.equal(fixture.getState().step, "first");
  assert.equal(fixture.getState().first, null);
  assert.equal(fixture.activate(movedViewport), true);
  assert.equal(fixture.getState().step, "second");
});

test("viewer mode and permission loss before confirmation suppress the proposal", () => {
  const viewer = makeFixture({ access: "viewer" });
  assert.equal(viewer.activate(first), false);
  assert.equal(viewer.getState().step, "unavailable");
  assert.equal(viewer.getState().proposal, null);

  const fixture = makeFixture();
  fixture.activate(first);
  fixture.activate(movedViewport);
  fixture.setAccess("viewer");
  assert.equal(fixture.confirm(), null);
  assert.equal(fixture.getState().step, "unavailable");
  assert.equal(fixture.getState().proposal, null);
  assert.match(fixture.getState().message, /permission.*no longer available/i);
});

test("cancel is available before and after placement and clears the local proposal", () => {
  const beforeCorner = makeFixture();
  button(beforeCorner.root, "Cancel placement").click();
  assert.equal(beforeCorner.getState().step, "cancelled");

  const fixture = makeFixture();
  fixture.activate(first);
  fixture.activate(movedViewport);
  button(fixture.root, "Cancel placement").click();
  assert.equal(fixture.getState().step, "cancelled");
  assert.equal(fixture.getState().proposal, null);
});
