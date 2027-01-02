import { auditShortcutInventory } from "./shortcut-inventory-conflicts.mjs";

const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);
const UNSUPPORTED_KEYS = new Set(["Dead", "Process", "Unidentified"]);

function sortedDistinct(values) {
  const distinct = new Map();
  for (const value of values) distinct.set(JSON.stringify(value), value);
  return [...distinct.keys()].sort().map((name) => distinct.get(name));
}

function normalizeSample(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || !["key", "code", "modifiers"].every((name) => Object.hasOwn(value, name))
    || Reflect.ownKeys(value).some((name) => !["key", "code", "modifiers", "isComposing"].includes(name))) {
    throw new TypeError("expected key, code, modifiers and optional isComposing");
  }
  const { key, code, modifiers, isComposing = false } = value;
  if (typeof key !== "string" || !key || key.length > 128 || (key !== " " && /\s/u.test(key))
    || typeof code !== "string" || !code || code.length > 128 || /\s/u.test(code)
    || typeof isComposing !== "boolean") {
    throw new TypeError("invalid layout sample");
  }
  if (!Array.isArray(modifiers) || modifiers.length > MODIFIERS.size) {
    throw new TypeError("invalid sample modifiers");
  }
  const pressed = new Set(modifiers);
  if (pressed.size !== modifiers.length || !pressed.isSubsetOf(MODIFIERS)) {
    throw new TypeError("invalid sample modifiers");
  }
  if (isComposing || UNSUPPORTED_KEYS.has(key) || code === "Unidentified") return null;
  return { key, code, modifiers: [...pressed].sort() };
}

function normalizeLayouts(layouts) {
  if (!Array.isArray(layouts) || layouts.length > 16) throw new TypeError("expected up to 16 layouts");
  const byId = new Map();
  let remaining = 256;
  for (const { id, samples = [] } of layouts) {
    if (typeof id !== "string" || !id || id.length > 128 || id !== id.trim() || byId.has(id)) {
      throw new TypeError("expected a unique layout ID");
    }
    if (!Array.isArray(samples) || samples.length > remaining) {
      throw new TypeError("expected sample arrays with at most 256 entries in total");
    }
    remaining -= samples.length;
    byId.set(id, sortedDistinct(Array.from(samples, normalizeSample).filter(Boolean)));
  }
  if (!byId.size) byId.set(null, []);
  return [...byId.keys()].sort().map((id) => ({ id, samples: byId.get(id) }));
}

function indexChords(bindings, reservedBindings) {
  const groups = new Map();
  function group(input) {
    const field = Object.hasOwn(input, "key") ? "key" : "code";
    const chord = { [field]: input[field], modifiers: input.modifiers.toSorted() };
    const token = JSON.stringify(chord);
    if (!groups.has(token)) groups.set(token, { chord, actions: [], hosts: [] });
    return groups.get(token);
  }
  for (const binding of bindings) group(binding.chord).actions.push(binding);
  for (const host of reservedBindings) group(host.chord).hosts.push(host);
  return groups;
}

// Project both sides onto the sampled physical chord. Temporary row IDs let
// the inventory checker retain the side of each simultaneous binding, even
// when several rows share an action ID. Only original IDs leave the audit.
function project(logical, physical, chord, field) {
  const rows = [...logical, ...physical];
  return {
    bindings: rows.map(({ contexts }, index) => ({ contexts, chord, [field]: String(index) })),
    split(ids) {
      const key = new Set();
      const code = new Set();
      for (const index of ids) {
        const side = Number(index) < logical.length ? key : code;
        side.add(rows[index][field]);
      }
      return { key, code };
    },
  };
}

// A key binding needs a code reservation, and vice versa.
function crossingIds(group, other) {
  return [...new Set([
    ...(other.code.size ? group.key : []),
    ...(other.key.size ? group.code : []),
  ])].sort();
}

function auditPair(event, logical, physical, contextCombinations, result) {
  const actions = project(logical.actions, physical.actions, physical.chord, "actionId");
  const hosts = project(logical.hosts, physical.hosts, physical.chord, "id");
  const { ambiguous, reservedCollisions } = auditShortcutInventory({
    inventories: {}, bindings: actions.bindings, reservedBindings: hosts.bindings, contextCombinations,
  });
  for (const { contexts, actionIds } of ambiguous) {
    const { key, code } = actions.split(actionIds);
    if (!key.size || !code.size) continue;
    const distinct = key.union(code);
    const aliases = key.intersection(code);
    if (distinct.size > 1) result.ambiguous.push({ ...event, contexts, actionIds: [...distinct].sort() });
    if (aliases.size) result.aliases.push({ ...event, contexts, actionIds: [...aliases].sort() });
  }
  for (const { contexts, actionIds, reservedIds } of reservedCollisions) {
    const active = actions.split(actionIds);
    const reserved = hosts.split(reservedIds);
    const ids = crossingIds(active, reserved);
    if (ids.length) {
      result.reservedCollisions.push({
        ...event, contexts, actionIds: ids, reservedIds: crossingIds(reserved, active),
      });
    }
  }
}

function reportUnknown(layoutId, groups, missing, combinations, unknown) {
  for (const token of [...missing].sort()) {
    const { chord, actions, hosts } = groups.get(token);
    for (const contexts of combinations) {
      const active = (row) => row.contexts.every((required) => contexts.includes(required));
      const actionIds = new Set(actions.filter(active).map((row) => row.actionId));
      const reservedIds = new Set(hosts.filter(active).map((row) => row.id));
      if (actionIds.size || reservedIds.size) {
        unknown.push({
          layoutId, chord, contexts, actionIds: [...actionIds].sort(), reservedIds: [...reservedIds].sort(),
        });
      }
    }
  }
}

/**
 * Audit overlaps between key and code bindings. Same-kind conflicts stay
 * in auditShortcutInventory.
 * Use its bindings, reservedBindings and explicit contextCombinations, plus
 * up to 16 synthetic layouts { id, samples: [{ key, code, modifiers, isComposing? }] }.
 * The 256-sample budget includes repeated and unsupported input across all layouts.
 * A sample is one literal pairing, never a rule for other keys or modifiers.
 *
 * Each layout, sample and simultaneous context has at most one entry per
 * category. "ambiguous" lists competing actions, "aliases" lists actions
 * active on both sides, and "reservedCollisions" lists actions and host IDs.
 * "unknown" groups active bindings by uncovered chord. Composing, Dead,
 * Process and Unidentified samples provide no coverage. A missing sample
 * list leaves the layout uncovered. With no layouts, layoutId is null.
 */
export function auditShortcutLayoutCollisions({
  bindings, reservedBindings = [], contextCombinations, layouts = [],
}) {
  // Validate the entire inventory, including inactive and unmapped chords.
  auditShortcutInventory({ inventories: {}, bindings, reservedBindings, contextCombinations });
  const groups = indexChords(bindings, reservedBindings);
  const combinations = sortedDistinct(contextCombinations.map((values) => values.toSorted()));
  const result = { ambiguous: [], reservedCollisions: [], aliases: [], unknown: [] };
  for (const { id: layoutId, samples } of normalizeLayouts(layouts)) {
    const missing = new Set(groups.keys());
    for (const sample of samples) {
      const { key, code, modifiers } = sample;
      const logical = JSON.stringify({ key, modifiers });
      const physical = JSON.stringify({ code, modifiers });
      missing.delete(logical);
      missing.delete(physical);
      if (groups.has(logical) && groups.has(physical)) {
        auditPair({ layoutId, sample }, groups.get(logical), groups.get(physical), combinations, result);
      }
    }
    reportUnknown(layoutId, groups, missing, combinations, result.unknown);
  }
  return result;
}
