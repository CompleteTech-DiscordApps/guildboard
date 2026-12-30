import assert from "node:assert/strict";
import { test } from "node:test";

import { createDirectionalLabelFixture } from "./directional-labels.mjs";

function makeElement(tagName) {
  const attributes = new Map();
  const children = [];
  let text = "";
  return {
    tagName,
    children,
    parentNode: null,
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    appendChild(child) {
      child.parentNode = this;
      children.push(child);
      return child;
    },
    replaceChildren(...next) {
      for (const child of children) child.parentNode = null;
      children.length = 0;
      for (const child of next) this.appendChild(child);
    },
    get textContent() {
      return text + children.map((child) => child.textContent).join("");
    },
    set textContent(value) {
      text = String(value);
      for (const child of children) child.parentNode = null;
      children.length = 0;
    },
  };
}

function makeDocument() {
  return { createElement: makeElement };
}

function descendants(node) {
  return node.children.flatMap((child) => [child, ...descendants(child)]);
}

function byAttribute(root, name, value) {
  return descendants(root).find((node) => node.getAttribute(name) === value);
}

function initialItems() {
  return [
    { id: "alpha", name: "لوحة 42! 🎨", role: "Editor", position: "Position 1", save: "Saved" },
    { id: "beta", name: "שלום, 17? 🚲", role: "Viewer", position: "Position 2", save: "Draft" },
    { id: "long", name: "אבג 123 " + "x".repeat(180), role: "Editor", position: "Position 3", save: "Pending" },
    { id: "markup", name: "<img src=x onerror=alert(1)>", role: "Viewer", position: "Position 4", save: "Saved" },
    { id: "duplicate-a", name: "Shared name", role: "Editor", position: "Position 5", save: "Saved" },
    { id: "duplicate-b", name: "Shared name", role: "Viewer", position: "Position 6", save: "Draft" },
    { id: "blank", name: "   ", role: "Viewer", position: "Position 7", save: "Saved" },
  ];
}

test("renders mixed-direction user names in isolated literal nodes beside trusted context", () => {
  const fixture = createDirectionalLabelFixture(makeDocument());
  fixture.setItems(initialItems());
  const root = fixture.root;

  for (const item of initialItems()) {
    const row = byAttribute(root, "data-object-id", item.id);
    assert.ok(row, `row exists for ${item.id}`);
    const name = byAttribute(row, "data-user-name", "true");
    assert.ok(name, `name node exists for ${item.id}`);
    assert.equal(name.tagName, "bdi");
    assert.equal(name.getAttribute("dir"), "auto");
    assert.equal(name.textContent, item.name);
    assert.equal(name.children.length, 0, "user text stays in a literal text node");
    assert.notEqual(name, row, "user text is not the row or a control");
    const role = byAttribute(row, "data-role-label", "true");
    const position = byAttribute(row, "data-position-label", "true");
    const save = byAttribute(row, "data-save-label", "true");
    assert.ok(role && position && save, `trusted labels exist for ${item.id}`);
    assert.equal(role.textContent, item.role);
    assert.equal(position.textContent, item.position);
    assert.equal(save.textContent, item.save);
    for (const label of [role, position, save]) {
      assert.equal(label.parentNode, name.parentNode, "trusted labels are siblings of the user name");
      assert.notEqual(label, name);
    }
    assert.equal(
      descendants(name).some((node) => ["button", "input", "select", "textarea"].includes(node.tagName)
        || node.getAttribute("role") === "status" || node.getAttribute("data-status") === "true"),
      false,
      "the user-name node contains no controls or status content",
    );
    assert.match(row.textContent, new RegExp(item.role));
    assert.match(row.textContent, new RegExp(item.position));
    assert.match(row.textContent, new RegExp(item.save));
  }

  const markup = byAttribute(root, "data-object-id", "markup");
  assert.equal(byAttribute(markup, "data-user-name", "true").textContent, "<img src=x onerror=alert(1)>");
  assert.equal(descendants(markup).some((node) => node.tagName === "img"), false);
});

test("editing retains the original user value as literal text", () => {
  const fixture = createDirectionalLabelFixture(makeDocument());
  const original = "עברית 91, (draft) ✨";
  fixture.setItems([{ id: "edit-me", name: original, role: "Editor", position: "Position 1", save: "Draft" }]);
  fixture.edit("edit-me", original);

  const row = byAttribute(fixture.root, "data-object-id", "edit-me");
  assert.equal(byAttribute(row, "data-user-name", "true").textContent, original);
  assert.equal(fixture.getItems()[0].name, original);
});

test("duplicate and blank names remain distinguishable with visible trusted context", () => {
  const fixture = createDirectionalLabelFixture(makeDocument());
  fixture.setItems([
    { id: "one", name: "Twin", role: "Editor", position: "Position 1", save: "Saved" },
    { id: "two", name: "Twin", role: "Viewer", position: "Position 2", save: "Draft" },
    { id: "empty", name: "", role: "Viewer", position: "Position 3", save: "Pending" },
  ]);

  const one = byAttribute(fixture.root, "data-object-id", "one");
  const two = byAttribute(fixture.root, "data-object-id", "two");
  const empty = byAttribute(fixture.root, "data-object-id", "empty");
  assert.equal(byAttribute(one, "data-user-name", "true").textContent, "Twin");
  assert.equal(byAttribute(two, "data-user-name", "true").textContent, "Twin");
  assert.notEqual(one.textContent, two.textContent);
  assert.ok(one.textContent.includes("Position 1"));
  assert.ok(two.textContent.includes("Position 2"));
  assert.ok(empty.textContent.includes("Position 3"));
  assert.ok(empty.textContent.includes("Viewer"));
});

test("object-name associations stay keyed to IDs as rows are added, removed, and reordered", () => {
  const fixture = createDirectionalLabelFixture(makeDocument());
  fixture.setItems([
    { id: "a", name: "مرحبا 10", role: "Editor", position: "Position 1", save: "Saved" },
    { id: "b", name: "שלום 20", role: "Viewer", position: "Position 2", save: "Draft" },
  ]);
  fixture.setItems([
    { id: "c", name: "Third 30", role: "Editor", position: "Position 3", save: "Pending" },
    { id: "b", name: "שלום 20", role: "Viewer", position: "Position 2", save: "Draft" },
  ]);

  assert.equal(byAttribute(fixture.root, "data-object-id", "a"), undefined);
  assert.equal(byAttribute(byAttribute(fixture.root, "data-object-id", "b"), "data-user-name", "true").textContent, "שלום 20");
  assert.equal(byAttribute(byAttribute(fixture.root, "data-object-id", "c"), "data-user-name", "true").textContent, "Third 30");
});
