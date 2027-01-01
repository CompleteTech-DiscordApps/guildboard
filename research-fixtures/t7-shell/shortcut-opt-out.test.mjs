import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { mountShortcutOptOut } from "./shortcut-opt-out.mjs";

// A small local DOM double. Native button activation is modelled as a click.
class Element extends EventTarget {
  constructor(ownerDocument, tag) {
    super();
    this.ownerDocument = ownerDocument;
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.style = {};
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  get isConnected() { return this === this.ownerDocument.body || Boolean(this.parentNode?.isConnected); }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const node of this.children) node.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  focus() {
    const previous = this.ownerDocument.activeElement;
    if (previous === this) return;
    this.ownerDocument.activeElement = null;
    previous?.dispatchEvent(new Event("blur"));
    this.ownerDocument.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
  click() { if (!this.disabled) this.dispatchEvent(new Event("click")); }
  findAll(tag) {
    return [this, ...this.children.flatMap((child) => child.findAll(tag))]
      .filter((node) => node.tagName === tag);
  }
}

function page() {
  const document = { createElement: (tag) => new Element(document, tag) };
  document.body = document.createElement("body");
  return document;
}

function key(target, value, flags = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key: value, ...flags });
  target.dispatchEvent(event);
  if (target.tagName === "BUTTON" && [" ", "Enter"].includes(value) && !event.defaultPrevented) {
    target.click();
  }
  return event.defaultPrevented;
}

function binding(actionId, role, context, key, modifiers = []) {
  return { actionId, contexts: [role, context], chord: { key, modifiers } };
}

function inventory() {
  const inspect = { id: "inspect", label: "Inspect", equivalent: "Show details", shortcut: "stale hint" };
  return {
    inventories: {
      viewer: [inspect],
      editor: [inspect, { id: "mark", label: "Mark", equivalent: "Add marker" }],
    },
    bindings: [
      binding("inspect", "viewer", "Board", "ç"),
      binding("inspect", "editor", "Outline", "ç"),
      binding("mark", "editor", "Board", "ç"),
      binding("mark", "editor", "Board", "7"),
      binding("mark", "editor", "Board", "."),
      binding("inspect", "editor", "Board", "m", ["Control", "Alt"]),
    ],
  };
}

function setup(document = page(), data = inventory(), board = document.createElement("div")) {
  const container = document.createElement("section");
  const outline = document.createElement("div");
  document.body.append(container, board, outline);
  const calls = [];
  const fixture = mountShortcutOptOut({
    ...data, container, targets: { Board: board, Outline: outline }, role: "editor",
    onAction: (id) => calls.push(id),
  });
  const button = (label) => container.findAll("BUTTON").find((node) => node.textContent === label);
  const help = container.findAll("DETAILS")[0];
  const hints = () => help.findAll("LI").map((node) => node.textContent).join("\n");
  return {
    document, fixture, board, outline, container, calls, button, help, hints,
    toggle: button("Single-character shortcuts"),
    status: container.findAll("P").find((node) => node.getAttribute("role") === "status"),
  };
}

test("a named native toggle updates open help, dispatch and visible alternatives together", () => {
  const { document, fixture, toggle, status, button, board, outline, help, hints, calls } = setup();
  assert.equal(toggle.type, "button");
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  assert.equal(help.findAll("SUMMARY")[0].textContent, "Keyboard help");
  help.open = true;
  board.focus();
  for (const value of ["ç", "7", "."]) assert.equal(key(board, value), true);
  assert.deepEqual(calls.splice(0), ["mark", "mark", "mark"]);
  assert.match(hints(), /ç/);
  assert.doesNotMatch(hints(), /stale hint/);
  toggle.focus();
  key(toggle, " ");
  assert.equal(document.activeElement, toggle);
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.match(status.textContent, /off/i);
  assert.equal(help.open, true);
  assert.doesNotMatch(hints(), /ç|\b7\b/);
  assert.equal(hints().match(/Board shortcut off/g)?.length, 1);
  assert.match(hints(), /Add marker/);
  assert.match(hints(), /Show details/);
  assert.match(hints(), /Alt\+Control\+m/);
  board.focus();
  const [inspect, mark] = fixture.getState().actions;
  assert.deepEqual(inspect.shortcuts, [
    { context: "Outline", shortcut: null, active: false },
    { context: "Board", shortcut: "Alt+Control+m", active: true },
  ]);
  assert.ok(mark.shortcuts.every((item) => !item.active && item.shortcut === null));
  for (const value of ["ç", "7", "."]) assert.equal(key(board, value), false);
  assert.equal(key(board, "m", { ctrlKey: true, altKey: true }), true);
  outline.focus();
  assert.equal(key(outline, "ç"), false);
  for (const label of ["Show details", "Add marker"]) {
    const control = button(label);
    assert.equal(control.type, "button");
    assert.ok(control.isConnected && !control.hidden && !control.disabled);
    control.click();
  }
  assert.deepEqual(calls, ["inspect", "inspect", "mark"]);
  toggle.focus();
  key(toggle, "Enter");
  assert.equal(fixture.getState().enabled, true);
  outline.focus();
  assert.equal(key(outline, "ç"), true);
  assert.equal(calls.at(-1), "inspect");
  assert.match(hints(), /ç/);
  assert.equal(help.open, true);
});

test("the toggle covers Shift-only characters but keeps shortcuts with Alt, Control or Meta", () => {
  const data = inventory();
  data.bindings.push(
    binding("mark", "editor", "Board", "?", ["Shift"]),
    binding("mark", "editor", "Board", "M", ["Shift"]),
    binding("inspect", "editor", "Board", "I", ["Alt", "Shift"]),
    binding("inspect", "editor", "Board", "I", ["Control", "Shift"]),
    binding("inspect", "editor", "Board", "I", ["Meta", "Shift"]),
  );
  const { fixture, toggle, status, board, help, hints, calls } = setup(page(), data);
  help.open = true;
  board.focus();
  const shift = { shiftKey: true };
  assert.equal(key(board, "?", shift), true);
  assert.equal(key(board, "M", shift), true);
  assert.deepEqual(calls.splice(0), ["mark", "mark"]);
  assert.match(hints(), /Shift\+\? in Board \(active\)/);
  assert.match(hints(), /Shift\+M in Board \(active\)/);

  toggle.click();
  assert.equal(key(board, "?", shift), false);
  assert.equal(key(board, "M", shift), false);
  assert.deepEqual(calls, []);
  const mark = fixture.getState().actions.find((action) => action.id === "mark");
  assert.ok(mark.shortcuts.every((item) => !item.active && item.shortcut === null));
  assert.doesNotMatch(hints(), /Shift\+[?M]/);
  assert.match(hints(), /Mark — Board shortcut off/);
  assert.match(status.textContent, /off.*Shift.*Alt, Control or Meta/);
  for (const [modifier, flag] of [["Alt", "altKey"], ["Control", "ctrlKey"], ["Meta", "metaKey"]]) {
    assert.ok(hints().includes(`${modifier}+Shift+I in Board (active)`));
    assert.equal(key(board, "I", { ...shift, [flag]: true }), true);
  }
  assert.deepEqual(calls.splice(0), ["inspect", "inspect", "inspect"]);

  toggle.click();
  assert.match(hints(), /Shift\+\? in Board \(active\)/);
  assert.equal(key(board, "?", shift), true);
  assert.equal(key(board, "M", shift), true);
  assert.deepEqual(calls, ["mark", "mark"]);
});

test("only the focused surface and current role can consume a matching shortcut", () => {
  const { document, fixture, board, outline, toggle, button, help, hints, calls } = setup();
  help.open = true;
  assert.equal(key(board, "ç"), false);
  board.focus();
  assert.match(hints(), /ç in Board \(active\)/);
  assert.equal(key(outline, "ç"), false);
  assert.equal(key(board, "ç"), true);
  outline.focus();
  assert.doesNotMatch(hints(), /ç in Board \(active\)/);
  assert.match(hints(), /ç in Outline \(active\)/);
  assert.equal(key(board, "ç"), false);
  assert.equal(key(outline, "ç"), true);
  assert.deepEqual(calls.splice(0), ["mark", "inspect"]);
  const old = button("Add marker");
  old.focus();
  fixture.setRole("viewer");
  assert.equal(document.activeElement, toggle);
  assert.equal(button("Add marker"), undefined);
  assert.equal(help.open, true);
  assert.doesNotMatch(hints(), /marker|Outline|Alt/i);
  old.click();
  outline.focus();
  assert.equal(key(outline, "ç"), false);
  board.focus();
  assert.equal(key(board, "7"), false);
  assert.equal(key(board, "ç"), true);
  assert.deepEqual(calls, ["inspect"]);
  toggle.click();
  fixture.setRole("editor");
  assert.equal(key(board, "ç"), false);
  assert.equal(fixture.getState().enabled, false);
  assert.throws(() => fixture.setRole("unknown"), TypeError);
  assert.equal(fixture.getState().role, "editor");
});

test("native input, IME, held keys, other modifiers, Escape and navigation pass through", () => {
  const { board, toggle, calls } = setup();
  board.focus();
  for (const enabled of [true, false]) {
    assert.equal(toggle.getAttribute("aria-pressed"), String(enabled));
    for (const value of ["Escape", "Tab", "Enter", " ", "ArrowUp", "ArrowLeft", "Home", "End",
      "PageDown", "Backspace", "Delete", "Dead", "Process", "Unidentified"]) {
      assert.equal(key(board, value), false);
    }
    for (const flags of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { ctrlKey: true },
      { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
      assert.equal(key(board, "ç", flags), false);
    }
    const chord = { ctrlKey: true, altKey: true };
    assert.equal(key(board, "Alt+Control+m"), false);
    assert.equal(key(board, "m", { ...chord, getModifierState: (name) => name === "AltGraph" }), false);
    board.dispatchEvent(new Event("compositionstart"));
    assert.equal(key(board, "m", chord), false);
    board.dispatchEvent(new Event("compositionend"));
    board.isContentEditable = true;
    assert.equal(key(board, "m", chord), false);
    board.isContentEditable = false;
    const handled = Object.assign(new Event("keydown", { cancelable: true }), chord, { key: "m" });
    handled.preventDefault();
    board.dispatchEvent(handled);
    toggle.click();
  }
  assert.deepEqual(calls, []);
  assert.equal(key(board, "ç"), true);
});

test("typing in a field or a retargeted descendant cannot run a surface shortcut", () => {
  const { document, board, calls } = setup();
  board.focus();
  const field = document.createElement("input");
  // An event retargeted at a shadow host can have the host as both target and activeElement.
  assert.equal(key(board, "ç", { composedPath: () => [field, board] }), false);
  for (const tag of ["input", "textarea", "select"]) {
    const control = document.createElement(tag);
    document.body.append(control);
    const instance = mountShortcutOptOut({
      ...inventory(), container: document.body, targets: { Board: control, Outline: board },
      onAction: (id) => calls.push(id),
    });
    control.focus();
    assert.equal(key(control, "ç"), false);
    instance.destroy();
  }
  assert.deepEqual(calls, []);
});

for (const mode of ["closed", "open"]) {
  test(`${mode} shadow field focus suspends host shortcuts and updates open help`, async () => {
    const document = page();
    const board = document.createElement("div");
    const field = document.createElement("input");
    const shadow = Object.assign(new EventTarget(), { host: board, mode, activeElement: null });
    board.shadowRoot = mode === "open" ? shadow : null;
    const data = inventory();
    if (mode === "closed") data.closedRoots = { Board: shadow };
    const { fixture, calls, help, hints } = setup(document, data, board);

    function checkFocus(active) {
      const shortcuts = fixture.getState().actions.flatMap((action) => action.shortcuts);
      for (const item of shortcuts) assert.equal(item.active, active && item.context === "Board");
      assert.equal(help.open, true);
      assert.ok(hints().includes(`7 in Board (${active ? "active" : "requires focus"})`));
    }

    help.open = true;
    board.focus();
    checkFocus(true);
    assert.equal(key(board, "7"), true);
    assert.deepEqual(calls.splice(0), ["mark"]);

    // Host-to-field focus changes are only visible inside the shadow root.
    shadow.activeElement = field;
    shadow.dispatchEvent(new Event("focus"));
    assert.equal(document.activeElement, board);
    const composedPath = () => mode === "closed" ? [board] : [field, shadow, board];
    assert.equal(key(board, "7", { composedPath }), false);
    assert.equal(key(board, "ç", { composedPath }), false);
    assert.equal(key(board, "m", { composedPath, altKey: true, ctrlKey: true }), false);
    assert.deepEqual(calls, []);
    checkFocus(false);

    // An interrupted composition in the field must not disable the host on return.
    board.dispatchEvent(Object.assign(new Event("compositionstart"), { composedPath }));

    // A field handler can return focus to the board during the same keydown.
    const moving = Object.assign(new Event("keydown", { cancelable: true }), { key: "7", composedPath });
    shadow.dispatchEvent(moving);

    // On return, blur sees the body and the host gets no second focus event.
    shadow.activeElement = null;
    document.activeElement = document.body;
    shadow.dispatchEvent(Object.assign(new Event("blur"), { relatedTarget: board }));
    document.activeElement = board;
    board.dispatchEvent(moving);
    assert.equal(moving.defaultPrevented, false);
    assert.deepEqual(calls, []);
    await new Promise((resolve) => setTimeout(resolve, 0));
    checkFocus(true);
    assert.equal(key(board, "ç"), true);
    assert.deepEqual(calls, ["mark"]);

    fixture.destroy();
    for (const name of ["focus", "blur", "keydown"]) {
      assert.equal(getEventListeners(shadow, name).length, 0);
    }
  });
}

test("a retained shadow root must belong to its named surface before mounting", () => {
  const document = page();
  const board = document.createElement("div");
  const shadow = Object.assign(new EventTarget(), { host: board, mode: "closed", activeElement: null });
  const data = { ...inventory(), closedRoots: { Outline: shadow } };
  assert.throws(() => setup(document, data, board), /shadow root/i);
  assert.equal(getEventListeners(board, "keydown").length, 0);
  assert.equal(getEventListeners(shadow, "focus").length, 0);
});

test("caller edits cannot change bindings or bypass the local preference", () => {
  const data = inventory();
  const { fixture, board, toggle, button, calls } = setup(page(), data);
  const snapshot = fixture.getState();
  data.bindings[2].chord.modifiers.push("Control");
  data.inventories.editor[1].equivalent = "Replaced";
  snapshot.actions.length = 0;
  assert.ok(button("Add marker"));
  board.focus();
  assert.equal(key(board, "ç"), true);
  toggle.click();
  assert.equal(key(board, "ç", { ctrlKey: true }), false);
  assert.deepEqual(calls, ["mark"]);
  const shared = button("Show details");
  shared.focus();
  fixture.setRole("viewer");
  assert.equal(board.ownerDocument.activeElement, button("Show details"));
  shared.click();
  assert.deepEqual(calls, ["mark"]);
});

test("instances share neither listeners nor preferences, including after teardown and remount", () => {
  const first = setup();
  const second = setup(first.document);
  first.toggle.click();
  second.board.focus();
  assert.equal(key(second.board, "ç"), true);
  first.board.focus();
  assert.equal(key(first.board, "ç"), false);
  first.toggle.click();
  const [retained] = getEventListeners(first.board, "keydown");
  const control = first.button("Add marker");
  first.fixture.destroy();
  first.fixture.destroy();
  assert.deepEqual(first.container.children, []);
  for (const name of ["focus", "blur", "keydown", "compositionstart", "compositionend"]) {
    assert.equal(getEventListeners(first.board, name).length, 0);
  }
  assert.equal(getEventListeners(first.toggle, "click").length, 0);
  assert.equal(getEventListeners(control, "click").length, 0);
  retained({ target: first.board, currentTarget: first.board, key: "ç", preventDefault: assert.fail });
  control.click();
  first.toggle.click();
  assert.equal(key(first.board, "ç"), false);
  assert.deepEqual(first.calls, []);
  second.board.focus();
  assert.equal(key(second.board, "ç"), true);
  assert.deepEqual(second.calls, ["mark", "mark"]);
  second.toggle.click();
  second.fixture.destroy();
  const remount = mountShortcutOptOut({
    ...inventory(), container: second.container, targets: { Board: second.board, Outline: second.outline },
    onAction: (id) => second.calls.push(id),
  });
  assert.equal(remount.getState().enabled, true);
  assert.equal(getEventListeners(second.board, "keydown").length, 1);
  assert.equal(key(second.board, "ç"), true);
  assert.deepEqual(second.calls, ["mark", "mark", "inspect"]);
  remount.destroy();
});

test("missing equivalents are reported by ID and have a working labelled fallback", () => {
  const data = inventory();
  data.inventories.editor[1].equivalent = "  ";
  data.inventories.editor[1].label = "<Mark>";
  const { fixture, button, status, toggle, calls, hints } = setup(page(), data);
  toggle.click();
  assert.deepEqual(fixture.getState().missingAlternatives, ["mark"]);
  assert.match(status.textContent, /missing.*<Mark>/i);
  assert.match(hints(), /<Mark>/);
  button("<Mark>").click();
  assert.deepEqual(calls, ["mark"]);
  fixture.setRole("viewer");
  assert.deepEqual(fixture.getState().missingAlternatives, []);
  assert.doesNotMatch(status.textContent, /<Mark>/);
});

test("invalid, ambiguous or unscoped bindings fail before mounting or listening", () => {
  const document = page();
  const board = document.createElement("div");
  const container = document.createElement("main");
  document.body.append(container, board);
  const config = { container, targets: { Board: board, Outline: document.createElement("div") }, onAction() {} };
  for (const change of [
    { contexts: [] }, { contexts: ["viewer"] }, { contexts: ["Board"] },
    { contexts: ["viewer", "Unknown"] }, { actionId: "absent" },
    { chord: { key: "Escape", modifiers: [] } }, { chord: { key: " ", modifiers: [] } },
    { chord: { key: "a", modifiers: ["Typo"] } }, { chord: { code: "KeyA", modifiers: [] } },
  ]) {
    const data = inventory();
    Object.assign(data.bindings[0], change);
    assert.throws(() => mountShortcutOptOut({ ...config, ...data }), TypeError);
  }
  const data = inventory();
  data.bindings.push(binding("inspect", "editor", "Board", "ç"));
  assert.throws(() => mountShortcutOptOut({ ...config, ...data }), /ambiguous/i);
  assert.equal(getEventListeners(board, "keydown").length, 0);
  assert.deepEqual(container.children, []);
});
