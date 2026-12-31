const INVENTORY_KINDS = ["viewer", "editor"];
const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);

// Local fixture bounds keep the combinations × bindings scan small.
function list(values, name, limit = 256) {
  if (!Array.isArray(values) || values.length > limit) {
    throw new TypeError(`${name} must be an array of at most ${limit} entries`);
  }
  return values;
}

function identifier(value) {
  if (typeof value !== "string" || value.length > 128 || !value.trim()) {
    throw new TypeError("expected a nonempty identifier of at most 128 characters");
  }
  return value;
}

function normalizeContexts(values, combination = false) {
  const contexts = new Set();
  for (const value of list(values, "contexts", 16)) {
    if (identifier(value) !== value.trim() || contexts.has(value)) {
      throw new TypeError("padded or duplicate context");
    }
    contexts.add(value);
  }
  const roles = INVENTORY_KINDS.filter((kind) => contexts.has(kind));
  if (roles.length > 1 || (combination && roles.length === 0)) {
    throw new TypeError("each combination requires exactly one of viewer or editor");
  }
  return [...contexts].sort();
}

function normalizeChord(chord) {
  if (!chord || typeof chord !== "object" || Array.isArray(chord)
    || Object.hasOwn(chord, "key") === Object.hasOwn(chord, "code")
    || !Object.hasOwn(chord, "modifiers") || Reflect.ownKeys(chord).length !== 2) {
    throw new TypeError("a chord needs modifiers and exactly one key or code");
  }
  const field = Object.hasOwn(chord, "key") ? "key" : "code";
  const value = chord[field];
  if (typeof value !== "string" || !value || value.length > 128
    || (/\s/u.test(value) && !(field === "key" && value === " "))) {
    throw new TypeError("invalid chord key or code");
  }
  const pressed = new Set();
  for (const name of list(chord.modifiers, "modifiers", MODIFIERS.size)) {
    if (!MODIFIERS.has(name) || pressed.has(name)) throw new TypeError("unknown or repeated modifier");
    pressed.add(name);
  }
  return { [field]: value, modifiers: [...pressed].sort() };
}

function groupBindings(bindings, reservedBindings) {
  const groups = new Map();
  function add({ chord, contexts }, id, reserved) {
    const normalized = normalizeChord(chord);
    const key = JSON.stringify(normalized);
    if (!groups.has(key)) groups.set(key, { chord: normalized, bindings: [] });
    groups.get(key).bindings.push({ id: identifier(id), contexts: normalizeContexts(contexts), reserved });
  }
  for (const action of list(bindings, "bindings")) add(action, action.actionId, false);
  for (const host of list(reservedBindings, "reservedBindings")) add(host, host.id, true);
  return [...groups.keys()].sort().map((key) => groups.get(key));
}

function helpIds(inventories) {
  if (!inventories || typeof inventories !== "object" || Array.isArray(inventories)
    || Object.keys(inventories).some((kind) => !INVENTORY_KINDS.includes(kind))) {
    throw new TypeError("expected viewer and/or editor help inventories");
  }
  const result = new Map();
  for (const kind of INVENTORY_KINDS) {
    const ids = new Set();
    for (const row of list(inventories[kind] ?? [], kind)) {
      const id = identifier(row.id);
      if (ids.has(id)) throw new TypeError("duplicate help action ID");
      ids.add(id);
    }
    result.set(kind, ids);
  }
  return result;
}

/**
 * Audit before passing the same inventories to createAccessibleShortcutHelp.
 * Only help row IDs participate. Display labels and shortcut strings are opaque.
 * Each context combination contains viewer OR editor plus any active contexts.
 * An action { actionId, contexts, chord } or host { id, contexts, chord } requires
 * all listed contexts, with [] applying everywhere. Chords use a literal key or
 * physical code and an array of unique Alt, Control, Meta or Shift modifiers.
 * A help row needs a matching action in at least one combination for its role.
 */
export function auditShortcutInventory({ inventories, bindings, contextCombinations, reservedBindings }) {
  const unmatched = helpIds(inventories);
  const combinations = new Map();
  for (const values of list(contextCombinations, "contextCombinations", 64)) {
    const contexts = normalizeContexts(values, true);
    combinations.set(JSON.stringify(contexts), contexts);
  }
  if (!combinations.size) throw new TypeError("supply at least one context combination");

  const groups = groupBindings(bindings, reservedBindings);
  const ambiguous = [];
  const reservedCollisions = [];
  for (const key of [...combinations.keys()].sort()) {
    const contexts = combinations.get(key);
    const inventory = contexts.includes("viewer") ? "viewer" : "editor";
    for (const group of groups) {
      const actions = new Set();
      const hosts = new Set();
      for (const binding of group.bindings) {
        if (!binding.contexts.every((name) => contexts.includes(name))) continue;
        if (binding.reserved) hosts.add(binding.id);
        else {
          actions.add(binding.id);
          unmatched.get(inventory).delete(binding.id);
        }
      }
      if (!actions.size || (actions.size === 1 && !hosts.size)) continue;
      const conflict = { contexts, chord: group.chord, actionIds: [...actions].sort() };
      if (actions.size > 1) ambiguous.push(conflict);
      if (hosts.size) reservedCollisions.push({ ...conflict, reservedIds: [...hosts].sort() });
    }
  }
  const unmatchedHelp = INVENTORY_KINDS.flatMap((inventory) =>
    [...unmatched.get(inventory)].sort().map((actionId) => ({ inventory, actionId })));
  return { ambiguous, reservedCollisions, unmatchedHelp };
}
