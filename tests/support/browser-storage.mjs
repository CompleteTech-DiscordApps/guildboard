import { types } from "node:util";

const OPTION_KEYS = new Set(["backingStore", "accessAllowed", "quotaUnits"]);
const DEFAULT_QUOTA_UNITS = Number.MAX_SAFE_INTEGER;

function readOptions(value) {
  if (value === undefined) return Object.create(null);
  if (typeof value !== "object" || value === null || types.isProxy(value)) {
    throw new TypeError("Invalid browser storage options");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid browser storage options");
  }
  const fields = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !OPTION_KEYS.has(key)) {
      throw new TypeError("Invalid browser storage options");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid browser storage options");
    }
    fields[key] = descriptor.value;
  }
  return fields;
}

function storageError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

/**
 * Creates a synchronous Storage-shaped test double.
 * `quotaUnits` counts UTF-16 code units across every key and value in the store.
 * Reusing a backing Map intentionally shares entries between wrappers.
 */
export function createBrowserStorage(options = undefined) {
  const fields = readOptions(options);
  const backingStore = fields.backingStore === undefined ? new Map() : fields.backingStore;
  if (!(backingStore instanceof Map) || types.isProxy(backingStore)) {
    throw new TypeError("Invalid browser storage backing store");
  }
  for (const [key, value] of backingStore) {
    if (typeof key !== "string" || typeof value !== "string") {
      throw new TypeError("Invalid browser storage backing store");
    }
  }

  const accessAllowed = fields.accessAllowed === undefined ? true : fields.accessAllowed;
  if (typeof accessAllowed !== "boolean") {
    throw new TypeError("Invalid browser storage access setting");
  }
  const quotaUnits = fields.quotaUnits === undefined ? DEFAULT_QUOTA_UNITS : fields.quotaUnits;
  if (!Number.isSafeInteger(quotaUnits) || quotaUnits < 0) {
    throw new RangeError("Invalid browser storage quota");
  }

  function requireAccess() {
    if (!accessAllowed) {
      throw storageError("SecurityError", "Storage access is denied");
    }
  }

  function usedUnits(exceptKey = undefined) {
    let units = 0;
    for (const [key, value] of backingStore) {
      if (key !== exceptKey) units += key.length + value.length;
    }
    return units;
  }

  return Object.freeze({
    get length() {
      requireAccess();
      return backingStore.size;
    },
    key(index) {
      requireAccess();
      if (!Number.isSafeInteger(index) || index < 0 || index >= backingStore.size) return null;
      let position = 0;
      for (const key of backingStore.keys()) {
        if (position === index) return key;
        position++;
      }
      return null;
    },
    getItem(key) {
      requireAccess();
      const normalizedKey = String(key);
      return backingStore.has(normalizedKey) ? backingStore.get(normalizedKey) : null;
    },
    setItem(key, value) {
      requireAccess();
      const normalizedKey = String(key);
      const normalizedValue = String(value);
      const nextUnits = usedUnits(normalizedKey) + normalizedKey.length + normalizedValue.length;
      if (nextUnits > quotaUnits) {
        throw storageError("QuotaExceededError", "Storage quota exceeded");
      }
      backingStore.set(normalizedKey, normalizedValue);
    },
    removeItem(key) {
      requireAccess();
      backingStore.delete(String(key));
    },
    clear() {
      requireAccess();
      backingStore.clear();
    },
  });
}
