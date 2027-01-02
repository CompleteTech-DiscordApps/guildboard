const DEFAULT_MAX_RECORDS = 1024;
const MAX_RECORDS = 65536;
const TYPES = new Set(["attributes", "characterData", "childList"]);
const OPTION_KEYS = new Set(["attributes", "attributeFilter", "attributeOldValue", "characterData", "characterDataOldValue", "childList", "subtree"]);

function isObject(value) { return typeof value === "object" && value !== null; }

function parseOptions(value) {
  if (value === undefined) value = {};
  if (!isObject(value) || Array.isArray(value)) throw new TypeError("Invalid fixture mutation options");
  const result = {};
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !OPTION_KEYS.has(key) || !descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) throw new TypeError("Invalid fixture mutation options");
    result[key] = descriptor.value;
  }
  for (const key of ["attributes", "attributeOldValue", "characterData", "characterDataOldValue", "childList", "subtree"]) {
    if (result[key] !== undefined && typeof result[key] !== "boolean") throw new TypeError("Invalid fixture mutation options");
  }
  let attributeFilter;
  if (result.attributeFilter !== undefined) {
    if (!Array.isArray(result.attributeFilter) || result.attributeFilter.some((name) => typeof name !== "string")) throw new TypeError("Invalid fixture mutation attributeFilter");
    attributeFilter = new Set(result.attributeFilter);
  }
  const attributes = result.attributes === true || result.attributeOldValue === true || attributeFilter !== undefined;
  const characterData = result.characterData === true || result.characterDataOldValue === true;
  const childList = result.childList === true;
  if (!attributes && !characterData && !childList) throw new TypeError("At least one mutation type must be enabled");
  return { subtree: result.subtree === true, attributes, attributeFilter, attributeOldValue: result.attributeOldValue === true, characterData, characterDataOldValue: result.characterDataOldValue === true, childList };
}

function isWithin(target, root) {
  const seen = new Set();
  let current = target;
  while (isObject(current) && !seen.has(current)) {
    seen.add(current);
    current = current.parent;
    if (current === root) return true;
  }
  return false;
}

function matchingOptions(registrations, change) {
  let match;
  for (const { target, options } of registrations) {
    if (change.target !== target && (!options.subtree || !isWithin(change.target, target))) continue;
    if (!options[change.type]) continue;
    if (change.type === "attributes" && options.attributeFilter && !options.attributeFilter.has(change.attributeName)) continue;
    if (!match) match = { ...options };
    match.attributeOldValue ||= options.attributeOldValue;
    match.characterDataOldValue ||= options.characterDataOldValue;
  }
  return match;
}

function makeRecord(change, options) {
  const record = { type: change.type, target: change.target, attributeName: change.type === "attributes" ? change.attributeName : null, oldValue: null };
  if (change.type === "attributes" && options.attributeOldValue) record.oldValue = change.oldValue ?? null;
  if (change.type === "characterData" && options.characterDataOldValue) record.oldValue = change.oldValue ?? null;
  if (change.type === "childList") {
    record.addedNodes = Object.freeze([...(change.addedNodes ?? [])]);
    record.removedNodes = Object.freeze([...(change.removedNodes ?? [])]);
  }
  return Object.freeze(record);
}

/** Create an explicit, deterministic observer for synthetic test trees. */
export function createFixtureMutationObserver(callback, { maxRecords = DEFAULT_MAX_RECORDS } = {}) {
  if (typeof callback !== "function") throw new TypeError("Mutation callback must be a function");
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > MAX_RECORDS) throw new RangeError("Invalid fixture mutation queue bound");
  const registrations = [];
  const queue = [];
  let disconnected = false;
  let delivering = false;
  const observer = {
    observe(target, options = undefined) {
      if (!isObject(target)) throw new TypeError("Observed target must be an object");
      if (disconnected) return;
      const parsed = parseOptions(options);
      const index = registrations.findIndex((registration) => registration.target === target);
      const registration = { target, options: parsed };
      if (index === -1) registrations.push(registration);
      else registrations[index] = registration;
    },
    record(change) {
      if (disconnected) return;
      if (!isObject(change) || !TYPES.has(change.type) || !isObject(change.target)) throw new TypeError("Invalid fixture mutation record");
      if (change.type === "attributes" && typeof change.attributeName !== "string") throw new TypeError("Attribute mutation needs an attributeName");
      const options = matchingOptions(registrations, change);
      if (!options) return;
      if (queue.length >= maxRecords) throw new RangeError("Fixture mutation queue limit exceeded");
      queue.push(makeRecord(change, options));
    },
    takeRecords() { return queue.splice(0); },
    disconnect() {
      disconnected = true;
      registrations.length = 0;
      queue.length = 0;
    },
    flush() {
      if (delivering) throw new Error("Fixture mutation flush is not reentrant");
      const records = queue.splice(0);
      if (records.length === 0 || disconnected) return 0;
      delivering = true;
      try { callback(records, observer); } finally { delivering = false; }
      return records.length;
    },
  };
  return observer;
}

/** Create a node for synthetic parent-tree matching. */
export function createFixtureMutationTarget(parent = null) {
  if (parent !== null && !isObject(parent)) throw new TypeError("Invalid synthetic parent");
  return { parent };
}
