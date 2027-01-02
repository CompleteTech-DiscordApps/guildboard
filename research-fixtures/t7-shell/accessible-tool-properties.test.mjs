import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleToolProperties } from "./accessible-tool-properties.mjs";

function harness() {
  const calls = [];
  let active = null;
  const dom = {
    focus(element) { active = element; calls.push(element.id); },
    activeElement() { return active; },
    isConnected(element) { return element.connected !== false; },
  };
  const element = (id) => ({ id, connected: true });
  return { calls, dom, element, active: () => active };
}

const tool = (id, label = id, requiresWrite = true) => ({ id, label, requiresWrite, trigger: { id: `${id}-trigger` } });
const prop = (id, toolId, name, element, extra = {}) => ({ id, toolId, name, element, ...extra });

test("entry and return use caller order and keep the original tool as the one return target", () => {
  const h = harness();
  const tools = [tool("pen"), tool("pan", "Pan", false), tool("select")];
  const properties = [prop("p-size", "pen", "Size", h.element("size")), prop("p-color", "pen", "Color", h.element("color"))];
  const control = createAccessibleToolProperties({ tools, properties, access: "editor", dom: h.dom });

  assert.equal(control.enter("p-color"), true);
  assert.equal(h.active().id, "color");
  assert.equal(control.enter("p-size"), true);
  assert.equal(control.returnToTool(), true);
  assert.equal(h.active().id, "pen-trigger");
  assert.deepEqual(h.calls, ["color", "size", "pen-trigger"]);
});

test("same property names on different tools are addressed by property identity", () => {
  const h = harness();
  const tools = [tool("pen"), tool("shape")];
  const control = createAccessibleToolProperties({
    tools,
    properties: [prop("pen-width", "pen", "Width", h.element("pen-width")), prop("shape-width", "shape", "Width", h.element("shape-width"))],
    access: "editor",
    dom: h.dom,
  });
  control.updateContext({ tools, properties: [prop("pen-width", "pen", "Width", h.element("pen-width")), prop("shape-width", "shape", "Width", h.element("shape-width"))], access: "editor", selectedToolId: "shape" });
  assert.equal(control.enter("shape-width"), true);
  assert.equal(h.active().id, "shape-width");
  assert.equal(control.returnToTool(), true);
  assert.equal(h.active().id, "shape-trigger");
});

test("removed return trigger falls back to the first available caller ordered tool", () => {
  const h = harness();
  const tools = [tool("pen"), tool("pan", "Pan", false), tool("select")];
  const control = createAccessibleToolProperties({
    tools,
    properties: [prop("pen-width", "pen", "Width", h.element("width"))],
    access: "editor",
    dom: h.dom,
  });
  control.enter("pen-width");
  tools[0].trigger.connected = false;
  const next = [tools[0], tools[1], tools[2]];
  control.updateContext({ tools: next, properties: [], access: "editor" });
  assert.equal(h.active().id, "pan-trigger");
  assert.equal(control.returnToTool(), false);
});

test("a disabled last field is skipped when focus is reconciled", () => {
  const h = harness();
  const pen = tool("pen");
  const control = createAccessibleToolProperties({
    tools: [pen, tool("pan", "Pan", false)],
    properties: [prop("width", "pen", "Width", h.element("width"))],
    access: "editor",
    dom: h.dom,
  });
  assert.equal(control.enter("width"), true);
  control.updateContext({
    tools: [pen, tool("pan", "Pan", false)],
    properties: [prop("width", "pen", "Width", h.element("width"), { disabled: true })],
    access: "editor",
  });
  assert.equal(h.active().id, "pen-trigger");
});

test("a context update does not steal focus after the user leaves an available property", () => {
  const h = harness();
  const tools = [tool("pen")];
  const field = h.element("width");
  const outside = h.element("outside");
  const control = createAccessibleToolProperties({
    tools,
    properties: [prop("width", "pen", "Width", field)],
    access: "editor",
    dom: h.dom,
  });
  assert.equal(control.enter("width"), true);
  h.dom.focus(outside);
  control.updateContext({ tools, properties: [prop("width", "pen", "Width", field)], access: "editor" });
  assert.equal(h.active().id, "outside");
  assert.equal(control.getState().focused, null);
});

test("viewer can enter available read navigation but not an editing property's controls", () => {
  const h = harness();
  const tools = [tool("pen"), tool("pan", "Pan", false)];
  const control = createAccessibleToolProperties({
    tools,
    properties: [prop("pen-width", "pen", "Width", h.element("width")), prop("pan-speed", "pan", "Speed", h.element("speed"))],
    access: "viewer",
    dom: h.dom,
  });
  control.updateContext({ tools, properties: [prop("pen-width", "pen", "Width", h.element("width")), prop("pan-speed", "pan", "Speed", h.element("speed"))], access: "viewer", selectedToolId: "pan" });
  assert.equal(control.enter("pen-width"), false);
  assert.equal(control.enter("pan-speed"), true);
  assert.equal(h.active().id, "speed");
});

test("focus reconciles to the active tool trigger after tool change, collapse, or edit loss", () => {
  for (const change of ["tool", "collapse", "access"]) {
    const h = harness();
    const tools = [tool("pen"), tool("pan", "Pan", false), tool("select")];
    const initial = prop("width", "pen", "Width", h.element("width"));
    const control = createAccessibleToolProperties({ tools, properties: [initial], access: "editor", dom: h.dom });
    control.enter("width");
    if (change === "tool") {
      control.updateContext({ tools, properties: [prop("pan-width", "pan", "Width", h.element("pan-width"))], access: "editor", selectedToolId: "pan" });
      assert.equal(h.active().id, "pen-trigger");
    } else if (change === "collapse") {
      const hidden = prop("width", "pen", "Width", h.element("width"), { hidden: true });
      control.updateContext({ tools, properties: [hidden], access: "editor" });
      assert.equal(h.active().id, "pen-trigger");
      assert.equal(control.enter("width"), false);
    } else {
      control.updateContext({ tools, properties: [initial], access: "viewer" });
      assert.equal(h.active().id, "pan-trigger");
    }
  }
});

test("independent controllers keep their focus and return targets separate", () => {
  const first = harness();
  const second = harness();
  const toolsA = [tool("pen-a")];
  const toolsB = [tool("pen-b")];
  const a = createAccessibleToolProperties({ tools: toolsA, properties: [prop("width-a", "pen-a", "Width", first.element("width-a"))], access: "editor", dom: first.dom });
  const b = createAccessibleToolProperties({ tools: toolsB, properties: [prop("width-b", "pen-b", "Width", second.element("width-b"))], access: "editor", dom: second.dom });
  a.enter("width-a");
  b.enter("width-b");
  a.returnToTool();
  assert.equal(first.active().id, "pen-a-trigger");
  assert.equal(second.active().id, "width-b");
  b.returnToTool();
  assert.equal(second.active().id, "pen-b-trigger");
});
