function byId(items, id) {
  return items.find((item) => item.id === id) ?? null;
}

function elementAvailable(element, dom) {
  return Boolean(element && dom.isConnected(element));
}

function usableTool(tool, access, dom) {
  return Boolean(tool && tool.available !== false && (!tool.requiresWrite || access === "editor") &&
    elementAvailable(tool.trigger, dom));
}

function usableProperty(property, tools, access, dom, selectedToolId) {
  const tool = byId(tools, property?.toolId);
  return Boolean(property && (selectedToolId == null || property.toolId === selectedToolId) &&
    property.available !== false && property.hidden !== true &&
    property.disabled !== true && usableTool(tool, access, dom) &&
    elementAvailable(property.element, dom));
}

function firstUsableTool(tools, access, dom) {
  return tools.find((tool) => usableTool(tool, access, dom)) ?? null;
}

function focusTool(state, tool) {
  if (!usableTool(tool, state.access, state.dom)) return false;
  state.dom.focus(tool.trigger);
  state.focused = { kind: "tool", toolId: tool.id };
  state.returnToolId = null;
  return true;
}

function normalizeContext({ tools, properties, access, selectedToolId }) {
  return {
    tools: tools.map((tool) => ({ ...tool })),
    properties: properties.map((property) => ({ ...property })),
    access,
    selectedToolId: selectedToolId ?? tools[0]?.id ?? null,
  };
}

/**
 * Creates an isolated keyboard-navigation controller for contextual tool properties.
 * The caller supplies the ordered tool/property model and all DOM operations.
 */
export function createAccessibleToolProperties({ tools, properties, access, dom }) {
  if (!Array.isArray(tools) || !Array.isArray(properties) || !dom ||
      typeof dom.focus !== "function" || typeof dom.activeElement !== "function" ||
      typeof dom.isConnected !== "function") {
    throw new TypeError("tools, properties, and injected DOM primitives are required");
  }

  const context = normalizeContext({ tools, properties, access });
  const state = {
    ...context,
    dom,
    focused: null,
    returnToolId: null,
  };

  function reconcile() {
    if (state.focused?.kind !== "property") return;
    const property = byId(state.properties, state.focused.propertyId);
    const available = usableProperty(property, state.tools, state.access, state.dom, state.selectedToolId);
    if (available && state.dom.activeElement() === property.element) return;
    if (available) {
      state.focused = null;
      state.returnToolId = null;
      return;
    }

    const preferred = byId(state.tools, state.returnToolId) ?? byId(state.tools, state.focused.toolId);
    const fallback = usableTool(preferred, state.access, state.dom)
      ? preferred
      : firstUsableTool(state.tools, state.access, state.dom);
    if (fallback) focusTool(state, fallback);
    else {
      state.focused = null;
      state.returnToolId = null;
    }
  }

  return {
    enter(propertyId) {
      const property = byId(state.properties, propertyId);
      if (!usableProperty(property, state.tools, state.access, state.dom, state.selectedToolId)) return false;
      const tool = byId(state.tools, property.toolId);
      const current = state.focused?.kind === "tool"
        ? byId(state.tools, state.focused.toolId)
        : tool;
      const returnTool = usableTool(current, state.access, state.dom) ? current : tool;
      state.returnToolId = returnTool.id;
      state.dom.focus(property.element);
      state.focused = { kind: "property", propertyId: property.id, toolId: tool.id };
      return true;
    },

    returnToTool() {
      if (state.focused?.kind !== "property") return false;
      const preferred = byId(state.tools, state.returnToolId);
      const fallback = usableTool(preferred, state.access, state.dom)
        ? preferred
        : firstUsableTool(state.tools, state.access, state.dom);
      return fallback ? focusTool(state, fallback) : false;
    },

    updateContext(next) {
      if (!Array.isArray(next?.tools) || !Array.isArray(next?.properties)) {
        throw new TypeError("tools and properties must be arrays");
      }
      Object.assign(state, normalizeContext(next));
      reconcile();
    },

    getState() {
      return {
        focused: state.focused ? { ...state.focused } : null,
        returnToolId: state.returnToolId,
        selectedToolId: state.selectedToolId,
        toolIds: state.tools.map((tool) => tool.id),
        propertyIds: state.properties.map((property) => property.id),
      };
    },
  };
}
