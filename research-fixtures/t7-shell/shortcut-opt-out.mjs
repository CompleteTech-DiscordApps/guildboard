import { auditShortcutInventory } from "../t7-keyboard-focus/shortcut-inventory-conflicts.mjs";

const roles = ["viewer", "editor"];
const character = /^[^\p{C}\s]$/u;

function label(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 128) {
    throw new TypeError("Expected a nonempty label of at most 128 characters");
  }
  return value.trim();
}

function compile(inventories, bindings, targets) {
  const contextCombinations = roles.flatMap((role) => [...targets.keys()].map((name) => [role, name]));
  const { ambiguous, unmatchedHelp } = auditShortcutInventory({
    inventories, bindings, contextCombinations, reservedBindings: [],
  });
  if (ambiguous.length) throw new TypeError("Ambiguous shortcut in the same role and focus context");
  if (unmatchedHelp.length) throw new TypeError("Each help row needs a binding for its role");

  const actions = new Map();
  for (const role of roles) {
    const rows = new Map();
    for (const { id, label: name, equivalent } of inventories[role] ?? []) {
      const missing = equivalent == null || (typeof equivalent === "string" && !equivalent.trim());
      const title = label(name);
      rows.set(id, { id, label: title, control: missing ? title : label(equivalent), missing, shortcuts: [] });
    }
    actions.set(role, rows);
  }

  for (const { actionId, contexts, chord } of bindings) {
    const role = contexts.find((value) => roles.includes(value));
    const context = contexts.find((value) => targets.has(value));
    const action = actions.get(role)?.get(actionId);
    if (contexts.length !== 2 || !context || !action) {
      throw new TypeError("Each binding needs a known role, focus target and action");
    }
    // Literal, printable keys only. Never infer characters from physical codes
    // or from a display string, or capture native navigation and editing keys.
    if (!Object.hasOwn(chord, "key") || !character.test(chord.key)) {
      throw new TypeError("Expected a single printable, non-space character key");
    }
    action.shortcuts.push({ context, key: chord.key, modifiers: chord.modifiers.toSorted() });
  }
  return actions;
}

function matches(event, { key, modifiers }) {
  return event.key === key &&
    Boolean(event.altKey) === modifiers.includes("Alt") &&
    Boolean(event.ctrlKey) === modifiers.includes("Control") &&
    Boolean(event.metaKey) === modifiers.includes("Meta") &&
    Boolean(event.shiftKey) === modifiers.includes("Shift");
}

function typingTarget(target) {
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) ||
    target.closest?.('[role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]');
}

/**
 * Mount one synthetic fixture. Supply T7 help rows {id, label, equivalent}
 * per role and bindings {actionId, contexts: [role, targetName], chord: {key, modifiers}}.
 * targets maps each display name to a distinct focusable surface in this document.
 * Attach shadow roots before mounting. For each closed host, its owner must pass
 * the retained root in closedRoots (e.g. { Board: root }) or register a separate
 * focus target outside that host. The browser hides closed roots from the host.
 * Only direct focus counts. The equivalent names a real button created here. A
 * missing equivalent falls back to the action label and is reported by ID.
 * getState() exposes current-role help and which keys can fire at this focus.
 * Both input routes request the same action ID. No permission or storage is implied.
 */
export function mountShortcutOptOut({
  container, targets, closedRoots = {}, inventories, bindings, role = "viewer", onAction,
}) {
  const document = container?.ownerDocument;
  const surfaces = new Map(Object.entries(targets ?? {}));
  if (typeof document?.createElement !== "function" || typeof container.append !== "function" || typeof onAction !== "function" ||
      !roles.includes(role) || !surfaces.size || surfaces.size > 32 ||
      new Set(surfaces.values()).size !== surfaces.size) {
    throw new TypeError("Expected a container, role, action callback and distinct focus targets");
  }
  for (const [name, target] of surfaces) {
    if (roles.includes(name) || target?.ownerDocument !== document || typeof target.addEventListener !== "function") {
      throw new TypeError("Invalid focus target");
    }
  }
  const retained = new Map();
  for (const [name, shadow] of Object.entries(closedRoots)) {
    const target = surfaces.get(name);
    if (!target || shadow?.host !== target || shadow.mode !== "closed" ||
        typeof shadow.addEventListener !== "function" || !("activeElement" in shadow)) {
      throw new TypeError("Expected a closed shadow root for the named focus target");
    }
    retained.set(target, shadow);
  }
  const shadowFor = (target) => target.shadowRoot ?? retained.get(target);
  const actions = compile(inventories, bindings, surfaces);
  const node = (tag, text = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  };
  function button(name) {
    const control = node("button", name);
    control.type = "button";
    return control;
  }

  const root = node("section");
  root.setAttribute("aria-label", "Keyboard shortcuts");
  const toggle = button("Single-character shortcuts");
  const status = node("p");
  status.setAttribute("role", "status");
  const help = node("details");
  const summary = node("summary", "Keyboard help");
  summary.style.minBlockSize = "var(--control-min, 44px)";
  const list = node("ul");
  help.append(summary, list);
  const controls = node("div");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Action buttons");
  root.append(toggle, status, help, controls);

  let enabled = true;
  let destroyed = false;
  let composing = null;
  let pendingHelp;
  const buttons = new Map();
  const shadowKeys = new WeakSet();
  const listeners = new AbortController();

  function focusedSurface() {
    const focus = document.activeElement;
    if (destroyed || !root.isConnected || !focus?.isConnected || focus === composing ||
        shadowFor(focus)?.activeElement || typingTarget(focus)) {
      return null;
    }
    return focus;
  }

  function available(binding) {
    // Shift alone can be required to type the character.
    return enabled || binding.modifiers.some((modifier) => modifier !== "Shift");
  }

  function active(binding, focus) {
    return available(binding) && focus === surfaces.get(binding.context);
  }

  function getState() {
    const focus = focusedSurface();
    const rows = [];
    const missingAlternatives = [];
    for (const { id, label, control, missing, shortcuts } of actions.get(role).values()) {
      if (missing) missingAlternatives.push(id);
      rows.push({
        id, label, control,
        shortcuts: shortcuts.map((binding) => ({
          context: binding.context,
          shortcut: available(binding) ? [...binding.modifiers, binding.key].join("+") : null,
          active: active(binding, focus),
        })),
      });
    }
    return { role, enabled, actions: rows, missingAlternatives };
  }

  function renderHelp(state = getState()) {
    if (destroyed) return;
    const items = state.actions.map((action) => {
      const hints = new Set(action.shortcuts.map(({ context, shortcut, active }) => {
        if (!shortcut) return `${context} shortcut off`;
        return `${shortcut} in ${context} (${active ? "active" : "requires focus"})`;
      }));
      return node("li", `${action.label} — ${[...hints].join(", ")}. Use the “${action.control}” button.`);
    });
    list.replaceChildren(...items);
  }

  function refresh() {
    const state = getState();
    toggle.setAttribute("aria-pressed", String(state.enabled));
    const messages = [
      `Single-character shortcuts ${state.enabled ? "on" : "off"}, including those typed with Shift.`,
      "Shortcuts with Alt, Control or Meta are unchanged.",
    ];
    for (const id of state.missingAlternatives) {
      const action = actions.get(role).get(id);
      messages.push(`Missing alternative for ${action.label}. Use the “${action.control}” button provided here.`);
    }
    status.textContent = messages.join(" ");
    renderHelp(state);
  }

  function activate(event) {
    const id = buttons.get(event.currentTarget);
    if (!destroyed && root.isConnected && event.currentTarget.isConnected && id) onAction(id);
  }

  function clearControls() {
    for (const control of buttons.keys()) control.removeEventListener("click", activate);
    buttons.clear();
  }

  function renderControls() {
    const focused = buttons.get(document.activeElement);
    clearControls();
    let restore = toggle;
    for (const { id, control } of actions.get(role).values()) {
      const element = button(control);
      buttons.set(element, id);
      element.addEventListener("click", activate);
      if (id === focused) restore = element;
    }
    controls.replaceChildren(...buttons.keys());
    refresh();
    if (focused) restore.focus();
  }

  function keydown(event) {
    if (destroyed || shadowKeys.has(event) ||
        event.target !== event.currentTarget || event.composedPath()[0] !== event.target ||
        event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
        event.getModifierState?.("AltGraph")) return;
    const focus = focusedSurface();
    if (focus !== event.target) return;
    for (const action of actions.get(role).values()) {
      if (action.shortcuts.some((binding) => active(binding, focus) && matches(event, binding))) {
        event.preventDefault();
        onAction(action.id);
        return;
      }
    }
  }

  const options = { signal: listeners.signal };
  toggle.addEventListener("click", () => {
    if (destroyed || !root.isConnected) return;
    enabled = !enabled;
    refresh();
  }, options);
  for (const target of surfaces.values()) {
    const shadow = shadowFor(target);
    target.addEventListener("keydown", keydown, options);
    target.addEventListener("focus", () => renderHelp(), options);
    target.addEventListener("compositionstart", (event) => {
      if (event.target === target && focusedSurface() === target) {
        composing = target;
        renderHelp();
      }
    }, options);
    const reset = () => {
      if (composing === target) composing = null;
      renderHelp();
    };
    target.addEventListener("compositionend", reset, options);
    target.addEventListener("blur", reset, options);
    if (shadow) {
      const capture = { ...options, capture: true };
      // A field can refocus its host before the key bubbles out of a closed root.
      shadow.addEventListener("keydown", (event) => shadowKeys.add(event), capture);
      // Moving between a host and its shadow tree skips the host's focus events.
      shadow.addEventListener("focus", reset, capture);
      shadow.addEventListener("blur", () => {
        // Native Tab can leave activeElement on body through the blur microtasks.
        clearTimeout(pendingHelp);
        pendingHelp = setTimeout(renderHelp, 0);
      }, capture);
    }
  }
  container.append(root);
  renderControls();

  return {
    element: root,
    getState,
    setRole(next) {
      if (destroyed || next === role) return;
      if (!roles.includes(next)) throw new TypeError("Expected viewer or editor");
      role = next;
      renderControls();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listeners.abort();
      clearTimeout(pendingHelp);
      clearControls();
      root.remove();
    },
  };
}
