import { Buffer } from "node:buffer";

function normalize(format) {
  if (typeof format !== "string" || !/^[!-~]{1,128}$/.test(format)) {
    throw new TypeError("Expected a short printable ASCII format without spaces");
  }
  return format.toLowerCase();
}

/**
 * Synthetic strings only. Pass the current view to the consumer and keep the
 * phase controls in the test. Clipboard tests can go straight to makeReadable().
 * The byte budget includes normalized format names and payloads in UTF-8.
 */
export function createFixtureDragTransfer({ maxBytes = 65_536 } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 1_048_576) {
    throw new RangeError("Invalid transfer byte limit");
  }

  const entries = new Map();
  let phase = "writable";

  function store(type, data) {
    if (typeof data !== "string") throw new TypeError("Expected string data");
    if (entries.size >= 16 && !entries.has(type)) throw new RangeError("Too many formats");

    // Check the proposed contents before touching the map. Updating an existing
    // key in place keeps its position and charges only the new representation.
    if (data.length > maxBytes) throw new RangeError("Transfer byte limit exceeded");
    let bytes = type.length + Buffer.byteLength(data);
    for (const [key, value] of entries) {
      if (key !== type) bytes += key.length + Buffer.byteLength(value);
    }
    if (bytes > maxBytes) throw new RangeError("Transfer byte limit exceeded");
    entries.set(type, data);
  }

  function view(mode) {
    function requireActive() {
      if (phase !== mode) throw new Error("Transfer view expired");
    }

    function requireWritable() {
      requireActive();
      if (mode !== "writable") throw new Error("Transfer is not writable");
    }

    return Object.freeze({
      get types() {
        requireActive();
        return Object.freeze([...entries.keys()]);
      },
      getData(format) {
        requireActive();
        if (mode === "protected") return "";
        return entries.get(normalize(format)) ?? "";
      },
      setData(format, data) {
        requireWritable();
        store(normalize(format), data);
      },
      clearData(format) {
        requireWritable();
        if (arguments.length === 0) entries.clear();
        else entries.delete(normalize(format));
      },
      snapshot() {
        requireActive();
        if (mode === "protected") throw new Error("Transfer data is protected");
        return Object.freeze(Array.from(entries, ([type, data]) => Object.freeze({ type, data })));
      },
    });
  }

  return Object.freeze({
    writable: view(phase),
    protect() {
      if (phase !== "writable") throw new Error("Invalid transfer phase");
      phase = "protected";
      return view(phase);
    },
    makeReadable() {
      if (phase !== "writable" && phase !== "protected") throw new Error("Invalid transfer phase");
      phase = "readable";
      return view(phase);
    },
    end() {
      phase = "ended";
      entries.clear();
    },
  });
}
