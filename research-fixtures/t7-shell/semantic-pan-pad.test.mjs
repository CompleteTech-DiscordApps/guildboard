import assert from "node:assert/strict";
import { test } from "node:test";
import { mountSemanticPanPad } from "./semantic-pan-pad.mjs";

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.attributes = {};
    this.children = [];
    this.listeners = new Map();
    this.disabled = false;
    this.textContent = "";
    this.parent = null;
    this.ownerDocument = null;
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(child) { child.parent = this; child.ownerDocument = this.ownerDocument; this.children.push(child); }
  addEventListener(name, handler) {
    const list = this.listeners.get(name) ?? [];
    list.push(handler);
    this.listeners.set(name, list);
  }
  removeEventListener(name, handler) {
    this.listeners.set(name, (this.listeners.get(name) ?? []).filter((item) => item !== handler));
  }
  click() {
    if (!this.disabled) for (const handler of this.listeners.get("click") ?? []) handler({ type: "click" });
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  activateWithKey(key) {
    if (key === "Enter" || key === " ") this.click();
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  query(label) { return this.children.find((child) => child.attributes["aria-label"] === label); }
}

function setup(options = {}) {
  const document = { activeElement: null, createElement: (tag) => {
    const element = new Element(tag);
    element.ownerDocument = document;
    return element;
  } };
  const container = new Element("main");
  container.ownerDocument = document;
  const requests = [];
  const pad = mountSemanticPanPad({ document, container, onNavigate: (request) => requests.push(request), ...options });
  return { container, pad, requests, group: container.children[0] };
}

test("mounts a named native group with stable labels and confirmed position", () => {
  const { pad, group } = setup();
  assert.equal(group.attributes.role, "group");
  assert.equal(group.attributes["aria-label"], "Viewport navigation");
  for (const name of ["up", "left", "right", "down"]) {
    assert.ok(group.query(`Move viewport ${name}`));
  }
  assert.ok(group.query("Return viewport to origin"));
  assert.equal(group.children[0].textContent, "Current position unavailable");
  pad.updatePosition({ x: 20, y: 30 });
  assert.equal(group.children[0].textContent, "Current position: 20, 30");
});

test("click and native keyboard activation emit caller-sized relative requests", () => {
  const { pad, requests, group } = setup({ stepX: 7, stepY: 11 });
  pad.updatePosition({ x: 20, y: 30 });
  group.query("Move viewport right").click();
  group.query("Move viewport up").activateWithKey("Enter");
  group.query("Move viewport left").activateWithKey(" ");
  assert.deepEqual(requests, [
    { dx: 7, dy: 0, animated: true },
    { dx: 0, dy: -11, animated: true },
    { dx: -7, dy: 0, animated: true },
  ]);
});

test("refuses unconfirmed and out-of-bounds movement without changing position", () => {
  const { pad, requests, group } = setup({ bounds: { x: { min: 0, max: 20 }, y: { min: 0, max: 20 } } });
  assert.equal(group.query("Move viewport up").disabled, true);
  pad.updatePosition({ x: 20, y: 10 });
  assert.equal(group.query("Move viewport right").disabled, true);
  group.query("Move viewport right").click();
  assert.deepEqual(requests, []);
  assert.equal(group.children[0].textContent, "Current position: 20, 10");
});

test("disables each direction at its boundary and origin only at confirmed origin", () => {
  const { pad, group } = setup({ bounds: { x: { min: 0, max: 20 }, y: { min: 0, max: 20 } } });
  const button = (direction) => group.query(`Move viewport ${direction}`);
  assert.equal(group.query("Return viewport to origin").disabled, true);
  pad.updatePosition({ x: 0, y: 20 });
  assert.equal(button("left").disabled, true);
  assert.equal(button("down").disabled, true);
  assert.equal(button("right").disabled, false);
  assert.equal(button("up").disabled, false);
  assert.equal(group.query("Return viewport to origin").disabled, false);
});

test("disables and refuses return to origin when configured bounds exclude it", () => {
  const { pad, requests, group } = setup({
    bounds: { x: { min: 5, max: 20 }, y: { min: 0, max: 20 } },
  });
  const origin = group.query("Return viewport to origin");
  pad.updatePosition({ x: 10, y: 0 });

  assert.equal(origin.disabled, true);
  origin.click();
  assert.deepEqual(requests, []);
  origin.disabled = false;
  origin.click();
  assert.deepEqual(requests, []);

  pad.updatePosition({ x: 0, y: 10 });
  assert.equal(origin.disabled, true);
  origin.click();
  assert.deepEqual(requests, []);
  origin.disabled = false;
  origin.click();
  assert.deepEqual(requests, []);
});

test("rapid reversal emits each relative intent without optimistic position changes", () => {
  const { pad, requests, group } = setup({ stepX: 5 });
  pad.updatePosition({ x: 12, y: 4 });
  group.query("Move viewport right").click();
  group.query("Move viewport left").click();
  assert.deepEqual(requests.map(({ dx, dy }) => [dx, dy]), [[5, 0], [-5, 0]]);
  assert.equal(group.children[0].textContent, "Current position: 12, 4");
});

test("origin uses the last confirmed position and external updates replace it", () => {
  const { pad, requests, group } = setup();
  pad.updatePosition({ x: 20, y: -8 });
  group.query("Return viewport to origin").click();
  pad.updatePosition({ x: 3, y: 9 });
  group.query("Return viewport to origin").click();
  assert.deepEqual(requests, [
    { dx: -20, dy: 8, animated: true },
    { dx: -3, dy: -9, animated: true },
  ]);
});

test("external confirmed position updates preserve the focused control", () => {
  const { pad, group } = setup();
  const focused = group.query("Move viewport left");
  focused.focus();
  pad.updatePosition({ x: 4, y: 6 });
  assert.equal(focused.ownerDocument.activeElement, focused);
  assert.equal(group.children[0].textContent, "Current position: 4, 6");
});

test("reduced motion marks requests nonanimated", () => {
  const { pad, requests, group } = setup({ reducedMotion: true });
  pad.updatePosition({ x: 1, y: 1 });
  group.query("Move viewport down").click();
  assert.deepEqual(requests, [{ dx: 0, dy: 10, animated: false }]);
});

test("teardown removes controls and makes retained controls inert", () => {
  const { container, pad, requests, group } = setup();
  pad.updatePosition({ x: 5, y: 5 });
  const retained = group.query("Move viewport right");
  pad.destroy();
  retained.click();
  pad.updatePosition({ x: 1, y: 1 });
  assert.deepEqual(requests, []);
  assert.deepEqual(container.children, []);
});

test("rejects invalid steps and malformed confirmed updates", () => {
  assert.throws(() => setup({ stepX: 0 }), RangeError);
  const { pad } = setup();
  assert.throws(() => pad.updatePosition({ x: NaN, y: 0 }), TypeError);
});
