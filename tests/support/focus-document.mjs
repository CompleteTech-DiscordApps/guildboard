const controlState = new WeakMap();
const sectionState = new WeakMap();

function invalid(message) {
  throw new TypeError(message);
}

function readEntry(entry, parent, ids, owner) {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    invalid("Invalid focus document entry");
  }
  const type = entry.type ?? "control";
  if (type !== "control" && type !== "section") {
    invalid("Invalid focus document entry");
  }
  if (typeof entry.id !== "string" || entry.id.length === 0 || ids.has(entry.id)) {
    invalid("Invalid focus document identity");
  }
  ids.add(entry.id);
  if (type === "section") {
    if (!Array.isArray(entry.children)) invalid("Invalid focus document section");
    if (entry.inert !== undefined && typeof entry.inert !== "boolean") {
      invalid("Invalid focus document section");
    }
    const section = Object.freeze({ id: entry.id, type: "section" });
    owner.nodes.set(entry.id, section);
    const state = { owner, parent, inert: entry.inert === true, children: [] };
    sectionState.set(section, state);
    state.children = entry.children.map((child) => readEntry(child, section, ids, owner));
    return section;
  }
  if (typeof entry.label !== "string") invalid("Invalid focus control label");
  for (const key of ["disabled", "hidden", "inert"]) {
    if (entry[key] !== undefined && typeof entry[key] !== "boolean") {
      invalid("Invalid focus control state");
    }
  }
  const tabIndex = entry.tabIndex ?? 0;
  if (!Number.isInteger(tabIndex)) invalid("Invalid focus control tabIndex");
  if (entry.onFocus !== undefined && typeof entry.onFocus !== "function") {
    invalid("Invalid focus control handler");
  }
  const control = Object.freeze({ id: entry.id, type: "control", label: entry.label });
  owner.nodes.set(entry.id, control);
  controlState.set(control, {
    owner,
    parent,
    disabled: entry.disabled === true,
    hidden: entry.hidden === true,
    inert: entry.inert === true,
    tabIndex,
    onFocus: entry.onFocus,
  });
  return control;
}

export function createFocusDocument(entries = []) {
  if (!Array.isArray(entries)) invalid("Invalid focus document entries");
  const owner = { nodes: new Map() };
  const root = Object.freeze({ id: "", type: "root" });
  const rootState = { owner, parent: null, inert: false, children: [] };
  sectionState.set(root, rootState);
  const ids = new Set();
  rootState.children = entries.map((entry) => readEntry(entry, root, ids, owner));
  let active = null;
  const attempts = [];

  function parentState(node) {
    const state = controlState.get(node) ?? sectionState.get(node);
    return state?.owner === owner ? state : undefined;
  }

  function attached(node) {
    let current = node;
    while (current !== root) {
      const state = parentState(current);
      if (!state?.parent) return false;
      const parent = parentState(state.parent);
      if (!parent?.children.includes(current)) return false;
      current = state.parent;
    }
    return true;
  }

  function inertByAncestry(node) {
    let current = node;
    while (current !== root) {
      const state = parentState(current);
      if (!state || state.inert) return true;
      current = state.parent;
    }
    return false;
  }

  function isFocusable(control) {
    const state = controlState.get(control);
    return Boolean(
      state?.owner === owner &&
        attached(control) &&
        !state.disabled &&
        !state.hidden &&
        !inertByAncestry(control),
    );
  }

  function walk(node, result) {
    const state = sectionState.get(node);
    for (const child of state.children) {
      if (controlState.has(child)) result.push(child);
      else walk(child, result);
    }
    return result;
  }

  function controls() {
    return walk(root, []);
  }

  function remove(node) {
    const state = parentState(node);
    if (!state || node === root || !attached(node)) return false;
    const parent = parentState(state.parent);
    const index = parent.children.indexOf(node);
    if (index < 0) return false;
    parent.children.splice(index, 1);
    function forget(removed) {
      owner.nodes.delete(removed.id);
      if (!controlState.has(removed)) {
        for (const child of sectionState.get(removed).children) forget(child);
      }
    }
    forget(node);
    if (active === node || (controlState.has(active) && !attached(active))) active = null;
    return true;
  }

  function focus(control) {
    const focused = isFocusable(control);
    attempts.push(Object.freeze({ target: control, focused }));
    if (!focused) return false;
    active = control;
    const handler = controlState.get(control).onFocus;
    if (handler) handler(Object.freeze({ document: api, control }));
    if (active === control && !attached(control)) active = null;
    return active === control;
  }

  function tab(direction = "forward") {
    if (direction !== "forward" && direction !== "backward") {
      throw new TypeError("Invalid focus direction");
    }
    const order = controls();
    const sequential = order.filter((control) => isFocusable(control) && controlState.get(control).tabIndex >= 0);
    if (sequential.length === 0) return false;
    const step = direction === "forward" ? 1 : -1;
    let next;
    const activeIndex = sequential.indexOf(active);
    if (activeIndex >= 0) {
      next = sequential[(activeIndex + step + sequential.length) % sequential.length];
    } else {
      const position = order.indexOf(active);
      const candidates = direction === "forward" ? sequential : [...sequential].reverse();
      next = candidates.find((control) => direction === "forward"
        ? order.indexOf(control) > position
        : order.indexOf(control) < position);
      next ??= candidates[0];
    }
    return focus(next);
  }

  function replaceChildren(section, entries) {
    const state = parentState(section);
    if (!state || !sectionState.has(section) || !attached(section) || !Array.isArray(entries)) {
      throw new TypeError("Invalid focus document replacement");
    }
    const existing = new Set();
    for (const node of controls()) existing.add(node.id);
    function collectSections(node) {
      if (!controlState.has(node)) {
        existing.add(node.id);
        for (const child of sectionState.get(node).children) collectSections(child);
      }
    }
    collectSections(root);
    function collectIds(node) {
      existing.delete(node.id);
      if (!controlState.has(node)) for (const child of sectionState.get(node).children) collectIds(child);
    }
    for (const child of state.children) collectIds(child);
    const previousNodes = new Map(owner.nodes);
    let replacements;
    try {
      replacements = entries.map((entry) => readEntry(entry, section, existing, owner));
    } catch (error) {
      owner.nodes.clear();
      for (const [id, node] of previousNodes) owner.nodes.set(id, node);
      throw error;
    }
    for (const child of state.children) {
      function forget(node) {
        owner.nodes.delete(node.id);
        if (!controlState.has(node)) for (const nested of sectionState.get(node).children) forget(nested);
      }
      forget(child);
    }
    for (const replacement of replacements) {
      function remember(node) {
        owner.nodes.set(node.id, node);
        if (!controlState.has(node)) for (const nested of sectionState.get(node).children) remember(nested);
      }
      remember(replacement);
    }
    state.children = replacements;
    if (controlState.has(active) && !attached(active)) active = null;
    return Object.freeze(replacements.slice());
  }

  function focusAttempts() {
    return Object.freeze(attempts.slice());
  }

  const api = Object.freeze({
    activeElement: () => active,
    controls,
    focus,
    focusAttempts,
    get: (id) => owner.nodes.get(id),
    remove,
    replaceChildren,
    tab,
  });
  return api;
}
