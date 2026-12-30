const DEFAULT_GROUP_LABEL = "Drawing tools";

function normalizeTools(tools) {
  if (!Array.isArray(tools)) throw new TypeError("tools must be an array");

  const ids = new Set();
  const normalized = tools.map((tool) => {
    if (!tool || typeof tool !== "object") throw new TypeError("each tool must be an object");
    const { id, label } = tool;
    if (typeof id !== "string" || id.trim() === "") throw new TypeError("tool id must be a nonempty string");
    if (typeof label !== "string" || label.trim() === "") throw new TypeError("tool label must be a nonempty string");
    if (ids.has(id)) throw new TypeError("tool IDs must be unique");
    ids.add(id);
    return Object.freeze({ id, label });
  });

  return normalized;
}

/**
 * Attach a small accessible tool-choice group to a DOM container.
 * Selection state is local presentation state. The callback runs only after
 * an explicit, currently permitted control activation.
 */
export function createToolChoice({
  root,
  tools = [],
  selectedTool = null,
  canDraw = true,
  groupLabel = DEFAULT_GROUP_LABEL,
  onActivate = () => {},
} = {}) {
  if (!root || typeof root.replaceChildren !== "function" || !root.ownerDocument) {
    throw new TypeError("root must be a DOM element with an ownerDocument");
  }
  if (typeof groupLabel !== "string" || groupLabel.trim() === "") {
    throw new TypeError("groupLabel must be a nonempty string");
  }
  if (typeof onActivate !== "function") throw new TypeError("onActivate must be a function");

  let currentTools = normalizeTools(tools);
  let selectedId = currentTools.some((tool) => tool.id === selectedTool) ? selectedTool : null;
  let drawingAllowed = Boolean(canDraw);
  const buttons = new Map();

  root.setAttribute("role", "group");
  root.setAttribute("aria-label", groupLabel);
  root.setAttribute("tabindex", "-1");

  function updateButtonState() {
    for (const tool of currentTools) {
      const button = buttons.get(tool.id);
      button.setAttribute("aria-pressed", String(tool.id === selectedId));
      button.setAttribute("aria-disabled", String(!drawingAllowed));
    }
  }

  function renderTools(focusTarget = null) {
    const nextButtons = new Map();
    const children = currentTools.map((tool) => {
      const button = root.ownerDocument.createElement("button");
      button.setAttribute("type", "button");
      button.setAttribute("data-tool-id", tool.id);
      button.setAttribute("aria-label", tool.label);
      button.textContent = tool.label;
      button.addEventListener("click", () => {
        if (!drawingAllowed) return;
        selectedId = tool.id;
        updateButtonState();
        onActivate(tool.id);
      });
      nextButtons.set(tool.id, button);
      return button;
    });
    buttons.clear();
    for (const [id, button] of nextButtons) buttons.set(id, button);
    root.replaceChildren(...children);
    updateButtonState();

    if (focusTarget) {
      const focusedButton = buttons.get(focusTarget.id);
      if (focusedButton) {
        focusedButton.focus();
      } else {
        const fallback = currentTools[Math.min(focusTarget.index, currentTools.length - 1)];
        if (fallback) buttons.get(fallback.id).focus();
        else root.focus();
      }
    }
  }

  renderTools();

  return {
    get selectedTool() {
      return selectedId;
    },

    setCanDraw(value) {
      drawingAllowed = Boolean(value);
      updateButtonState();
    },

    setTools(nextTools) {
      const normalized = normalizeTools(nextTools);
      const activeElement = root.ownerDocument.activeElement;
      const focusedTool = currentTools.find((tool) => buttons.get(tool.id) === activeElement);
      const focusTarget = focusedTool
        ? { id: focusedTool.id, index: currentTools.indexOf(focusedTool) }
        : null;
      currentTools = normalized;
      if (!currentTools.some((tool) => tool.id === selectedId)) selectedId = null;
      renderTools(focusTarget);
    },
  };
}
