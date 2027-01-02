const MODIFIERS = ["ctrlKey", "altKey", "shiftKey", "metaKey"];

export function createShortcutRouter({
  bindings,
  getFocusContext,
  getAvailableActions,
  dispatch,
}) {
  if (!Array.isArray(bindings)) throw new TypeError("bindings must be an array");
  if (typeof getFocusContext !== "function") throw new TypeError("getFocusContext must be a function");
  if (typeof getAvailableActions !== "function") throw new TypeError("getAvailableActions must be a function");
  if (typeof dispatch !== "function") throw new TypeError("dispatch must be a function");

  return {
    handleKeyDown(event) {
      if (!event || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;

      const focus = getFocusContext();
      if (focus?.editorOwnsFocus !== true || focus.modalOwnsFocus === true) return false;
      if (isEditableTarget(event.target)) return false;

      const matches = bindings.filter((binding) => matchesBinding(binding, event));
      if (matches.length !== 1) return false;

      const [binding] = matches;
      if (event.repeat && binding.allowRepeat !== true) return false;

      const actions = getAvailableActions();
      if (!Array.isArray(actions)) return false;
      const available = actions.filter((action) => action?.id === binding.actionId && action.enabled === true);
      if (available.length !== 1) return false;

      event.preventDefault();
      dispatch(available[0], event);
      return true;
    },
  };
}

function matchesBinding(binding, event) {
  if (!binding || typeof binding.actionId !== "string") return false;
  if (binding.code !== undefined ? binding.code !== event.code : binding.key !== event.key) return false;
  return MODIFIERS.every((modifier) => (binding[modifier] === true) === (event[modifier] === true));
}

function isEditableTarget(target) {
  for (let element = target; element; element = element.parentElement) {
    const tagName = typeof element.tagName === "string" ? element.tagName.toLowerCase() : "";
    if (tagName === "input" || tagName === "textarea" || tagName === "select") return true;

    const editableAttribute = element.getAttribute?.("contenteditable");
    if (typeof editableAttribute === "string") {
      if (editableAttribute.toLowerCase() === "false") return false;
      return true;
    }
    if (element.isContentEditable === true) return true;
  }
  return false;
}
