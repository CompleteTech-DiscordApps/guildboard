/**
 * Create an in-memory storage model for offline recovery tests.
 *
 * This is a fixture contract, not a claim about filesystem or crash durability.
 * `syncFile` persists bytes by file identity; `syncDirectory` persists the
 * namespace's path-to-identity map. Restart restores only those two stable
 * inventories. Calls are synchronous so tests can place a restart at an exact
 * boundary. Fault call numbers are one-based per operation kind.
 */
export function createFixtureStorage({ faults = [] } = {}) {
  if (!Array.isArray(faults)) throw new TypeError("Invalid fixture faults");

  const operations = new Set(["write", "syncFile", "syncDirectory", "rename"]);
  const faultByCall = new Map();
  for (const fault of faults) {
    if (
      !fault ||
      !operations.has(fault.operation) ||
      !Number.isSafeInteger(fault.call) ||
      fault.call < 1 ||
      !["short-write", "fail"].includes(fault.kind) ||
      (fault.kind === "short-write" &&
        (!Number.isSafeInteger(fault.bytesWritten) || fault.bytesWritten < 0))
    ) {
      throw new TypeError("Invalid fixture fault");
    }
    const key = `${fault.operation}:${fault.call}`;
    if (faultByCall.has(key)) throw new TypeError("Duplicate fixture fault");
    if (fault.kind === "short-write" && fault.operation !== "write") {
      throw new TypeError("Short writes only apply to write calls");
    }
    faultByCall.set(key, Object.freeze({ ...fault }));
  }

  let nextFileId = 1;
  const calls = new Map();
  const volatileFiles = new Map();
  const volatileEntries = new Map();
  const stableContents = new Map();
  const stableEntries = new Map();
  const fileNamespaces = new Map();
  const history = [];

  const scopeKey = (namespace, path) => `${namespace}\u0000${path}`;
  const validateLabel = (label) =>
    typeof label === "string" && label.length > 0 && !label.includes("\u0000");
  const fail = (code) => Object.freeze({ ok: false, code });
  const succeed = (extra = {}) => Object.freeze({ ok: true, ...extra });

  function record(operation, namespace, path, outcome) {
    const call = (calls.get(operation) ?? 0) + 1;
    calls.set(operation, call);
    const fault = faultByCall.get(`${operation}:${call}`);
    history.push(Object.freeze({ operation, call, namespace, path, outcome }));
    return { call, fault };
  }

  function getEntry(namespace, path) {
    return volatileEntries.get(scopeKey(namespace, path));
  }

  function write(namespace, path, bytes) {
    if (!validateLabel(namespace) || !validateLabel(path) || !(bytes instanceof Uint8Array)) {
      throw new TypeError("Invalid fixture write");
    }
    const copied = Uint8Array.from(bytes);
    const { call, fault } = record("write", namespace, path, "started");
    if (fault?.kind === "fail") {
      history[history.length - 1] = Object.freeze({ operation: "write", call, namespace, path, outcome: "failed" });
      return fail("WRITE_FAILED");
    }

    const written = fault?.kind === "short-write"
      ? Math.min(fault.bytesWritten, copied.length)
      : copied.length;
    const key = scopeKey(namespace, path);
    let entry = volatileEntries.get(key);
    if (!entry) {
      entry = Object.freeze({ id: nextFileId++ });
      volatileEntries.set(key, entry);
      fileNamespaces.set(entry.id, namespace);
    }
    volatileFiles.set(entry.id, copied.slice(0, written));
    const short = written !== copied.length;
    history[history.length - 1] = Object.freeze({
      operation: "write",
      call,
      namespace,
      path,
      outcome: short ? "short" : "complete",
      bytesWritten: written,
    });
    return short ? fail("SHORT_WRITE") : succeed({ bytesWritten: written });
  }

  function syncFile(namespace, path) {
    if (!validateLabel(namespace) || !validateLabel(path)) throw new TypeError("Invalid fixture path");
    const { call, fault } = record("syncFile", namespace, path, "started");
    const entry = getEntry(namespace, path);
    if (fault?.kind === "fail") {
      history[history.length - 1] = Object.freeze({ operation: "syncFile", call, namespace, path, outcome: "failed" });
      return fail("SYNC_FAILED");
    }
    if (!entry || !volatileFiles.has(entry.id)) {
      history[history.length - 1] = Object.freeze({ operation: "syncFile", call, namespace, path, outcome: "missing" });
      return fail("FILE_MISSING");
    }
    stableContents.set(entry.id, Uint8Array.from(volatileFiles.get(entry.id)));
    history[history.length - 1] = Object.freeze({ operation: "syncFile", call, namespace, path, outcome: "synced" });
    return succeed();
  }

  function syncDirectory(namespace) {
    if (!validateLabel(namespace)) throw new TypeError("Invalid fixture namespace");
    const { call, fault } = record("syncDirectory", namespace, "", "started");
    if (fault?.kind === "fail") {
      history[history.length - 1] = Object.freeze({ operation: "syncDirectory", call, namespace, path: "", outcome: "failed" });
      return fail("SYNC_FAILED");
    }
    const prefix = `${namespace}\u0000`;
    for (const key of stableEntries.keys()) {
      if (key.startsWith(prefix)) stableEntries.delete(key);
    }
    for (const [key, entry] of volatileEntries) {
      if (key.startsWith(prefix)) stableEntries.set(key, Object.freeze({ ...entry }));
    }
    history[history.length - 1] = Object.freeze({ operation: "syncDirectory", call, namespace, path: "", outcome: "synced" });
    return succeed();
  }

  function rename(namespace, from, to) {
    if (!validateLabel(namespace) || !validateLabel(from) || !validateLabel(to)) {
      throw new TypeError("Invalid fixture rename");
    }
    const { call, fault } = record("rename", namespace, `${from}->${to}`, "started");
    if (fault?.kind === "fail") {
      history[history.length - 1] = Object.freeze({ operation: "rename", call, namespace, path: `${from}->${to}`, outcome: "failed" });
      return fail("RENAME_FAILED");
    }
    const sourceKey = scopeKey(namespace, from);
    const source = volatileEntries.get(sourceKey);
    if (!source) {
      history[history.length - 1] = Object.freeze({ operation: "rename", call, namespace, path: `${from}->${to}`, outcome: "missing" });
      return fail("FILE_MISSING");
    }
    volatileEntries.delete(sourceKey);
    volatileEntries.set(scopeKey(namespace, to), source);
    history[history.length - 1] = Object.freeze({ operation: "rename", call, namespace, path: `${from}->${to}`, outcome: "renamed" });
    return succeed();
  }

  function read(namespace, path) {
    if (!validateLabel(namespace) || !validateLabel(path)) throw new TypeError("Invalid fixture path");
    const entry = getEntry(namespace, path);
    const bytes = entry && volatileFiles.get(entry.id);
    return bytes ? Uint8Array.from(bytes) : undefined;
  }

  function stableInventory(namespace) {
    if (!validateLabel(namespace)) throw new TypeError("Invalid fixture namespace");
    const prefix = `${namespace}\u0000`;
    const entries = [];
    const contents = [];
    for (const [key, entry] of stableEntries) {
      if (key.startsWith(prefix)) entries.push(Object.freeze({ path: key.slice(prefix.length), fileId: entry.id }));
    }
    for (const [fileId, bytes] of stableContents) {
      if (fileNamespaces.get(fileId) === namespace) {
        contents.push(Object.freeze({ fileId, bytes: Uint8Array.from(bytes) }));
      }
    }
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    contents.sort((a, b) => a.fileId - b.fileId);
    return Object.freeze({
      entries: Object.freeze(entries),
      contents: Object.freeze(contents),
    });
  }

  function restart(namespace) {
    if (!validateLabel(namespace)) throw new TypeError("Invalid fixture namespace");
    const prefix = `${namespace}\u0000`;
    const affectedIds = new Set();
    for (const [key, entry] of volatileEntries) {
      if (key.startsWith(prefix)) {
        affectedIds.add(entry.id);
        volatileEntries.delete(key);
      }
    }
    for (const [key, entry] of stableEntries) {
      if (key.startsWith(prefix)) affectedIds.add(entry.id);
    }
    for (const id of affectedIds) volatileFiles.delete(id);
    for (const [key, entry] of stableEntries) {
      if (!key.startsWith(prefix)) continue;
      volatileEntries.set(key, Object.freeze({ ...entry }));
      if (stableContents.has(entry.id)) volatileFiles.set(entry.id, Uint8Array.from(stableContents.get(entry.id)));
    }
    const call = (calls.get("restart") ?? 0) + 1;
    calls.set("restart", call);
    history.push(Object.freeze({ operation: "restart", call, namespace, path: "", outcome: "restarted" }));
  }

  return Object.freeze({
    write,
    syncFile,
    syncDirectory,
    rename,
    read,
    restart,
    stableInventory,
    history: () => Object.freeze([...history]),
  });
}
