import { mkdtemp, open, lstat, readdir, rmdir, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DEFAULT_MAX_ENTRIES = 64;
const MAX_MAX_ENTRIES = 256;
const DEFAULT_MAX_BYTES = 1_048_576;
const MAX_MAX_BYTES = 16_777_216;
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$(?![\s\S])/;
const OPTION_KEYS = new Set(["root", "maxEntries", "maxBytes"]);

function parseOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Invalid local file fixture options");
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid local file fixture options");
  }
  const fields = Object.create(null);
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== "string" || !OPTION_KEYS.has(key)) {
      throw new TypeError("Invalid local file fixture options");
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !("value" in descriptor)) {
      throw new TypeError("Invalid local file fixture options");
    }
    fields[key] = descriptor.value;
  }
  if (fields.root !== undefined && (typeof fields.root !== "string" || fields.root.length === 0)) {
    throw new TypeError("Invalid local file fixture root");
  }
  if (fields.maxEntries !== undefined &&
      (!Number.isSafeInteger(fields.maxEntries) || fields.maxEntries < 1 || fields.maxEntries > MAX_MAX_ENTRIES)) {
    throw new RangeError("Invalid local file fixture entry bound");
  }
  if (fields.maxBytes !== undefined &&
      (!Number.isSafeInteger(fields.maxBytes) || fields.maxBytes < 0 || fields.maxBytes > MAX_MAX_BYTES)) {
    throw new RangeError("Invalid local file fixture byte bound");
  }
  return fields;
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.ctimeNs === right.ctimeNs &&
    left.size === right.size && left.isFile() && right.isFile();
}

function sameFileNode(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.isFile() && right.isFile();
}

function sameDirectory(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.isDirectory() && right.isDirectory();
}

function validateName(name) {
  if (typeof name !== "string" || !NAME_PATTERN.test(name)) {
    throw new TypeError("Invalid synthetic object name");
  }
  return name;
}

function copyBytes(bytes, maxBytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes) {
    throw new TypeError("Invalid local file fixture bytes");
  }
  return Buffer.from(bytes);
}

/** Create a private real-filesystem fixture for synthetic binary round trips. */
export async function createFixtureLocalFileRoundtrip(options = undefined) {
  const fields = parseOptions(options);
  const maxEntries = fields.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = fields.maxBytes ?? DEFAULT_MAX_BYTES;
  const parent = fields.root === undefined ? os.tmpdir() : path.resolve(fields.root);
  const directoryPath = await mkdtemp(path.join(parent, "guildboard-roundtrip-"));
  const directoryStat = await lstat(directoryPath, { bigint: true });
  const entries = new Map();
  let disposed = false;

  function entryPath(name) {
    return path.join(directoryPath, name);
  }

  async function write(name, input) {
    validateName(name);
    const bytes = copyBytes(input, maxBytes);
    if (disposed) throw new Error("Local file fixture is disposed");
    if (entries.has(name)) throw new Error("Synthetic object already exists");
    if (entries.size >= maxEntries) throw new RangeError("Local file fixture entry limit exceeded");

    const handle = await open(entryPath(name), "wx", 0o600);
    let creationIdentity;
    try {
      creationIdentity = await handle.stat({ bigint: true });
      await handle.writeFile(bytes);
      const identity = await handle.stat({ bigint: true });
      entries.set(name, identity);
    } catch (error) {
      if (creationIdentity) {
        try {
          const current = await lstat(entryPath(name), { bigint: true });
          if (sameFileNode(creationIdentity, current)) await unlink(entryPath(name));
        } catch (cleanupError) {
          if (cleanupError?.code !== "ENOENT") throw cleanupError;
        }
      }
      throw error;
    } finally {
      await handle.close();
    }
  }

  async function read(name) {
    validateName(name);
    if (disposed) throw new Error("Local file fixture is disposed");
    const identity = entries.get(name);
    if (!identity) throw new Error("Unknown synthetic object");
    const current = await lstat(entryPath(name), { bigint: true });
    if (!sameFile(identity, current)) throw new Error("Synthetic object was replaced");
    const handle = await open(entryPath(name), "r");
    try {
      const opened = await handle.stat({ bigint: true });
      if (!sameFile(identity, opened)) throw new Error("Synthetic object was replaced");
      return Buffer.from(await handle.readFile());
    } finally {
      await handle.close();
    }
  }

  async function dispose() {
    const removed = [];
    const preserved = [];
    for (const [name, identity] of entries) {
      try {
        const current = await lstat(entryPath(name), { bigint: true });
        if (!sameFile(identity, current)) {
          preserved.push(name);
          continue;
        }
        await unlink(entryPath(name));
        removed.push(name);
        entries.delete(name);
      } catch (error) {
        if (error?.code === "ENOENT") entries.delete(name);
        else preserved.push(name);
      }
    }
    let remaining = [];
    try {
      const currentDirectory = await lstat(directoryPath, { bigint: true });
      if (!sameDirectory(directoryStat, currentDirectory)) {
        preserved.push(".");
      } else {
        remaining = await readdir(directoryPath);
        if (remaining.length === 0) {
          await rmdir(directoryPath);
          disposed = true;
        } else {
          preserved.push(...remaining.filter((name) => !preserved.includes(name)));
        }
      }
    } catch (error) {
      if (error?.code === "ENOENT") disposed = true;
      else if (!preserved.includes(".")) preserved.push(".");
    }
    if (remaining.length > 0 || preserved.length > 0) disposed = true;
    return Object.freeze({ removed: Object.freeze(removed), preserved: Object.freeze(preserved) });
  }

  return Object.freeze({
    directoryPath,
    write,
    read,
    dispose,
    inventory() {
      return Object.freeze([...entries.keys()]);
    },
  });
}
