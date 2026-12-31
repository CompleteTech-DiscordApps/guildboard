function requireName(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value;
}

function copyBytes(value) {
  if (!(value instanceof Uint8Array)) throw new TypeError("contents must be a Uint8Array");
  return Uint8Array.from(value);
}

function key(directory, basename) {
  return `${directory.length}:${directory}${basename.length}:${basename}`;
}

/**
 * Create an in-memory file-publication model. File sync makes staged bytes
 * durable; rename changes only the volatile directory view; directory sync
 * makes that view durable. A crash before directory sync may retain either
 * the prior or renamed directory entry, but never partial file contents.
 */
export function createDurableFileFixture() {
  const durableFiles = new Map();
  const volatileFiles = new Map();
  const durableEntries = new Map();
  const volatileEntries = new Map();
  const trace = [];

  function record(operation, directory, basename) {
    trace.push(Object.freeze({ operation, directory, basename }));
  }

  function readFrom(files, entries, directory, basename) {
    const fileKey = key(directory, basename);
    const fileId = entries.get(fileKey);
    if (fileId === undefined) return undefined;
    const bytes = files.get(fileId);
    return bytes === undefined ? undefined : Uint8Array.from(bytes);
  }

  function reader() {
    const files = new Map([...durableFiles].map(([id, bytes]) => [id, Uint8Array.from(bytes)]));
    const entries = new Map(durableEntries);
    return Object.freeze({
      read(directory, basename) {
        return readFrom(files, entries, requireName(directory, "directory"), requireName(basename, "basename"));
      },
    });
  }

  let nextFileId = 0;
  const pendingNames = new Map();
  const pendingRenames = new Map();
  const failures = new Set();
  return Object.freeze({
    write(directory, basename, contents) {
      directory = requireName(directory, "directory");
      basename = requireName(basename, "basename");
      const bytes = copyBytes(contents);
      const id = `file-${++nextFileId}`;
      volatileFiles.set(id, bytes);
      pendingNames.set(key(directory, basename), id);
      record("write", directory, basename);
      return id;
    },
    syncFile(directory, basename) {
      directory = requireName(directory, "directory");
      basename = requireName(basename, "basename");
      const id = pendingNames.get(key(directory, basename));
      if (id === undefined) throw new Error("no staged file for file sync");
      if (failures.delete("file")) throw new Error("synthetic file sync failure");
      durableFiles.set(id, Uint8Array.from(volatileFiles.get(id)));
      record("file-sync", directory, basename);
    },
    rename(directory, fromBasename, toBasename) {
      directory = requireName(directory, "directory");
      fromBasename = requireName(fromBasename, "source basename");
      toBasename = requireName(toBasename, "target basename");
      const sourceKey = key(directory, fromBasename);
      const id = pendingNames.get(sourceKey);
      if (id === undefined || !durableFiles.has(id)) throw new Error("source file is not synced");
      const targetKey = key(directory, toBasename);
      const previous = volatileEntries.get(targetKey);
      volatileEntries.set(targetKey, id);
      const old = durableEntries.get(targetKey);
      pendingNames.delete(sourceKey);
      pendingNames.set(targetKey, id);
      record("rename", directory, toBasename);
      // Store the candidate rename separately so crash can choose either
      // permitted namespace state without exposing file contents in events.
      pendingRenames.set(targetKey, { old, next: id, previous });
    },
    syncDirectory(directory) {
      directory = requireName(directory, "directory");
      if (failures.delete("directory")) throw new Error("synthetic directory sync failure");
      for (const [entryKey, value] of volatileEntries) {
        if (entryKey.startsWith(`${directory.length}:${directory}`)) durableEntries.set(entryKey, value);
      }
      for (const entryKey of [...durableEntries.keys()]) {
        if (entryKey.startsWith(`${directory.length}:${directory}`) && !volatileEntries.has(entryKey)) {
          durableEntries.delete(entryKey);
        }
      }
      for (const entryKey of [...pendingRenames.keys()]) {
        if (entryKey.startsWith(`${directory.length}:${directory}`)) pendingRenames.delete(entryKey);
      }
      record("directory-sync", directory, "");
    },
    crash(pendingRename = "old") {
      if (pendingRename !== "old" && pendingRename !== "new") {
        throw new TypeError('pendingRename must be "old" or "new"');
      }
      volatileFiles.clear();
      for (const [id, bytes] of durableFiles) volatileFiles.set(id, Uint8Array.from(bytes));
      volatileEntries.clear();
      for (const [id, name] of durableEntries) volatileEntries.set(id, name);
      if (pendingRename === "new") {
        for (const [entryKey, rename] of pendingRenames) durableEntries.set(entryKey, rename.next);
      }
      pendingRenames.clear();
      for (const [id, name] of durableEntries) volatileEntries.set(id, name);
      pendingNames.clear();
      record("crash", "", "");
      return reader();
    },
    reader,
    observations() {
      return trace.slice();
    },
    failNextSync(kind) {
      if (kind !== "file" && kind !== "directory") throw new TypeError('kind must be "file" or "directory"');
      failures.add(kind);
    },
  });
}
