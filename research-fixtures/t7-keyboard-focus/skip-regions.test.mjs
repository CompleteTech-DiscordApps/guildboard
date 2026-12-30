import assert from "node:assert/strict";
import test from "node:test";
import { createSkipRegionLinks } from "./skip-regions.mjs";

class ElementDouble {
  constructor(name = "") {
    this.name = name;
    this.children = [];
    this.parent = null;
    this.attributes = new Map();
    this.hidden = false;
    this.textContent = "";
    this.tabIndex = -1;
    this.listeners = new Map();
    this.focusCalls = 0;
    this.ownerDocument = null;
  }

  append(child) {
    child.parent = this;
    const setDocument = (element) => {
      element.ownerDocument = this.ownerDocument;
      for (const descendant of element.children) setDocument(descendant);
    };
    setDocument(child);
    this.children.push(child);
  }

  replaceChildren(...children) {
    this.children = [];
    for (const child of children) this.append(child);
  }

  contains(element) {
    return element === this || this.children.some((child) => child.contains(element));
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  activate(type = "click", detail = 1) {
    const event = { detail, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
  focus() {
    this.focusCalls += 1;
    this.ownerDocument.activeElement = this;
  }
}

function createDocument() {
  const document = {
    activeElement: null,
    createElement(tagName) {
      const element = new ElementDouble(tagName);
      element.ownerDocument = document;
      element.tagName = tagName.toUpperCase();
      return element;
    },
  };
  return document;
}

function region(name, id = "duplicate-id") {
  const element = new ElementDouble(name);
  element.setAttribute("id", id);
  const target = new ElementDouble(`${name} target`);
  target.setAttribute("id", id);
  target.tabIndex = -1;
  element.append(target);
  return { name, region: element, target };
}

function setup(regions) {
  const document = createDocument();
  const root = new ElementDouble("shell");
  root.ownerDocument = document;
  const links = new ElementDouble("skip links");
  const fallback = new ElementDouble("board heading");
  root.append(links);
  for (const item of regions) root.append(item.region);
  root.append(fallback);
  const navigation = createSkipRegionLinks({ root, container: links, regions, fallback });
  return { document, root, links, fallback, navigation };
}

function activate(link) {
  const event = link.activate("click");
  assert.equal(event.defaultPrevented, true, "native fragment jump is suppressed");
}

function activateFromKeyboard(link) {
  assert.equal(link.tagName, "A", "skip destinations remain native links");
  assert.equal(link.href, "#", "native Enter activation produces the handled click event");
  const event = link.activate("click", 0);
  assert.equal(event.defaultPrevented, true);
}

test("builds named links only for visible regions and focuses one target per destination", () => {
  const header = region("Board header");
  const toolbar = region("Toolbar");
  const canvas = region("Drawing area");
  const outline = region("Accessible object view");
  const hiddenTool = region("Hidden tool");
  hiddenTool.region.hidden = true;
  const shell = setup([header, toolbar, canvas, outline, hiddenTool]);

  assert.deepEqual(shell.links.children.map((link) => link.textContent), [
    "Skip to Board header", "Skip to Toolbar", "Skip to Drawing area", "Skip to Accessible object view",
  ]);
  for (const [link, destination] of shell.links.children.map((link, index) => [link, [header, toolbar, canvas, outline][index]])) {
    activateFromKeyboard(link);
    assert.equal(shell.document.activeElement, destination.target);
    assert.equal(destination.target.focusCalls, 1);
  }
  assert.equal(canvas.target.tabIndex, -1, "the canvas target is programmatically focusable without joining the tab sequence");
});

test("activation rechecks visibility and falls back when a destination disappears", () => {
  const header = region("Board header");
  const toolbar = region("Toolbar");
  const shell = setup([header, toolbar]);
  const toolbarLink = shell.links.children[1];

  toolbar.region.hidden = true;
  activate(toolbarLink);
  assert.equal(shell.document.activeElement, shell.fallback);
  assert.equal(toolbar.target.focusCalls, 0);
});

test("refresh rebuilds links after narrow layout and hidden-tool changes", () => {
  const header = region("Board header");
  const toolbar = region("Toolbar");
  const shell = setup([header, toolbar]);

  toolbar.region.hidden = true;
  shell.navigation.refresh();
  assert.deepEqual(shell.links.children.map((link) => link.textContent), ["Skip to Board header"]);
  toolbar.region.hidden = false;
  shell.navigation.refresh();
  assert.deepEqual(shell.links.children.map((link) => link.textContent), ["Skip to Board header", "Skip to Toolbar"]);
});

test("duplicate identifiers do not cross-wire links and two shell instances stay isolated", () => {
  const firstHeader = region("Board header");
  const firstToolbar = region("Toolbar");
  const secondHeader = region("Board header");
  const secondOutline = region("Accessible object view");
  const first = setup([firstHeader, firstToolbar]);
  const second = setup([secondHeader, secondOutline]);

  activate(first.links.children[1]);
  assert.equal(first.document.activeElement, firstToolbar.target);
  assert.equal(second.document.activeElement, null);
  activate(second.links.children[1]);
  assert.equal(second.document.activeElement, secondOutline.target);
  assert.equal(first.document.activeElement, firstToolbar.target);
  assert.equal(firstHeader.target.focusCalls, 0);
  assert.equal(secondHeader.target.focusCalls, 0);
});

test("modal containment redirects outside destinations into the open modal", () => {
  const header = region("Board header");
  const toolbar = region("Toolbar");
  const shell = setup([header, toolbar]);
  const modal = new ElementDouble("modal");
  modal.open = true;
  const modalTarget = new ElementDouble("modal close");
  modal.append(modalTarget);
  shell.root.append(modal);
  const navigation = createSkipRegionLinks({
    root: shell.root,
    container: shell.links,
    regions: [header, toolbar],
    fallback: shell.fallback,
    getModal: () => modal.open ? modal : null,
    modalFallback: modalTarget,
  });

  activate(navigation.links[0]);
  assert.equal(shell.document.activeElement, modalTarget);
  assert.equal(header.target.focusCalls, 0);
});

test("loss of board access focuses the shell fallback and does not enter protected regions", () => {
  const header = region("Board header");
  const outline = region("Accessible object view");
  const shell = setup([header, outline]);
  const link = shell.links.children[1];
  let boardAccess = true;
  const navigation = createSkipRegionLinks({
    root: shell.root,
    container: shell.links,
    regions: [header, outline],
    fallback: shell.fallback,
    hasBoardAccess: () => boardAccess,
  });

  boardAccess = false;
  activate(navigation.links[1]);
  assert.equal(shell.document.activeElement, shell.fallback);
  assert.equal(outline.target.focusCalls, 0);
  assert.ok(link, "initial link exists while access is available");
});

test("rejects duplicate target pairings and targets outside their own region", () => {
  const header = region("Board header");
  const toolbar = region("Toolbar");
  const shell = setup([header]);
  const duplicate = { name: "Toolbar", region: toolbar.region, target: header.target };
  assert.throws(() => createSkipRegionLinks({
    root: shell.root,
    container: shell.links,
    regions: [header, duplicate],
    fallback: shell.fallback,
  }), /unique focusable target/);
});
