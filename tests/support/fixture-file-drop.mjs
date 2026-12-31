const eventTypes = new Set(["dragenter", "dragover", "dragleave", "drop", "dragend"]);
const maxFileCount = 16;
const maxFileNameLength = 255;
const maxMimeTypeLength = 128;
const maxTextLength = 4096;

const invalid = () => {
  throw new TypeError("Invalid file drop fixture input");
};

function copyFiles(files) {
  if (!Array.isArray(files) || files.length > maxFileCount) invalid();
  return Object.freeze(
    files.map((file) => {
      if (
        file === null ||
        typeof file !== "object" ||
        typeof file.name !== "string" ||
        file.name.length < 1 ||
        file.name.length > maxFileNameLength ||
        (file.type !== undefined &&
          (typeof file.type !== "string" || file.type.length > maxMimeTypeLength)) ||
        (file.size !== undefined && (!Number.isSafeInteger(file.size) || file.size < 0))
      )
        invalid();
      return Object.freeze({
        name: file.name,
        type: file.type ?? "",
        size: file.size ?? 0,
      });
    }),
  );
}

function copyReadAccess(readAccess, hasText) {
  const result = new Map();
  if (readAccess === undefined) {
    result.set("drop", Object.freeze({ files: true, text: hasText }));
    return result;
  }
  if (readAccess === null || typeof readAccess !== "object" || Array.isArray(readAccess)) invalid();
  for (const [type, access] of Object.entries(readAccess)) {
    if (
      !eventTypes.has(type) ||
      access === null ||
      typeof access !== "object" ||
      Array.isArray(access) ||
      (access.files !== undefined && typeof access.files !== "boolean") ||
      (access.text !== undefined && typeof access.text !== "boolean")
    )
      invalid();
    result.set(
      type,
      Object.freeze({ files: access.files === true, text: access.text === true && hasText }),
    );
  }
  return result;
}

export function createFixtureFileDrop({ files = [], text, readAccess } = {}) {
  if (text !== undefined && (typeof text !== "string" || text.length > maxTextLength)) invalid();
  const fileSnapshot = copyFiles(files);
  const hasText = text !== undefined;
  const textSnapshot = text;
  const accessByType = copyReadAccess(readAccess, hasText);
  const types = Object.freeze([
    ...(fileSnapshot.length > 0 ? ["Files"] : []),
    ...(hasText ? ["text/plain"] : []),
  ]);
  const listeners = new Map([...eventTypes].map((type) => [type, new Set()]));
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("File drop fixture is disposed");
  }

  function on(type, listener) {
    assertActive();
    if (!eventTypes.has(type) || typeof listener !== "function") invalid();
    const typeListeners = listeners.get(type);
    typeListeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      typeListeners.delete(listener);
    };
  }

  function dispatch(type, target, { relatedTarget = null } = {}) {
    assertActive();
    if (!eventTypes.has(type)) invalid();
    let dispatching = true;
    let defaultPrevented = false;
    const access = accessByType.get(type) ?? Object.freeze({ files: false, text: false });
    const assertReadable = () => {
      if (!dispatching) throw new Error("Drag data is unavailable after dispatch");
    };
    const dataTransfer = Object.freeze({
      get types() {
        assertReadable();
        return types;
      },
      get files() {
        assertReadable();
        if (!access.files) throw new Error("File data is unavailable for this event");
        return fileSnapshot;
      },
      getData(format) {
        assertReadable();
        if (format !== "text/plain") return "";
        if (!access.text) throw new Error("Text data is unavailable for this event");
        return textSnapshot;
      },
    });
    const event = {
      type,
      target,
      relatedTarget,
      cancelled: type === "dragend",
      dataTransfer,
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        if (dispatching) defaultPrevented = true;
      },
    };
    try {
      for (const listener of [...listeners.get(type)]) listener(event);
    } finally {
      dispatching = false;
    }
    return Object.freeze(event);
  }

  return Object.freeze({
    types,
    on,
    dispatch,
    cancel(target, relatedTarget = null) {
      return dispatch("dragend", target, { relatedTarget });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const typeListeners of listeners.values()) typeListeners.clear();
    },
  });
}
