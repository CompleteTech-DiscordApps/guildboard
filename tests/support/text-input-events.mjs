const EVENT_KINDS = Object.freeze([
  "compositionstart",
  "compositionupdate",
  "compositionend",
  "beforeinput",
  "input",
  "selectionchange",
]);
const EVENT_KIND_SET = new Set(EVENT_KINDS);
const MAX_EVENTS = 256;
const MAX_TEXT_LENGTH = 65536;
const MAX_DATA_LENGTH = 4096;
const EVENT_FIELDS = new Set([
  "kind",
  "data",
  "inputType",
  "cancelled",
  "text",
  "selectionStart",
  "selectionEnd",
]);

function invalid() {
  throw new TypeError("Invalid text input event script");
}

function snapshot(events) {
  if (!Array.isArray(events) || events.length > MAX_EVENTS) invalid();
  return events.map((event) => {
    if (event === null || typeof event !== "object" || Array.isArray(event)) invalid();
    const keys = Reflect.ownKeys(event);
    if (keys.some((key) => typeof key !== "string" || !EVENT_FIELDS.has(key))) invalid();
    const kind = event.kind;
    if (!EVENT_KIND_SET.has(kind)) invalid();
    const copy = { kind };
    if (Object.hasOwn(event, "data")) {
      if (typeof event.data !== "string" || event.data.length > MAX_DATA_LENGTH) invalid();
      copy.data = event.data;
    }
    if (Object.hasOwn(event, "inputType")) {
      if (typeof event.inputType !== "string" || event.inputType.length > 64) invalid();
      copy.inputType = event.inputType;
    }
    if (Object.hasOwn(event, "cancelled")) {
      if (kind !== "beforeinput" || typeof event.cancelled !== "boolean") invalid();
      copy.cancelled = event.cancelled;
    }
    if (Object.hasOwn(event, "text")) {
      if (typeof event.text !== "string" || event.text.length > MAX_TEXT_LENGTH) invalid();
      copy.text = event.text;
    }
    for (const key of ["selectionStart", "selectionEnd"]) {
      if (Object.hasOwn(event, key)) {
        if (!Number.isSafeInteger(event[key]) || event[key] < 0 || event[key] > MAX_TEXT_LENGTH)
          invalid();
        copy[key] = event[key];
      }
    }
    if (Object.hasOwn(copy, "selectionStart") !== Object.hasOwn(copy, "selectionEnd")) invalid();
    if (
      Object.hasOwn(copy, "selectionStart") &&
      copy.selectionEnd < copy.selectionStart
    ) {
      invalid();
    }
    return Object.freeze(copy);
  });
}

export function createTextInputEvents(target, { maxPending = MAX_EVENTS } = {}) {
  if (!target || typeof target.receive !== "function") invalid();
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > MAX_EVENTS) invalid();

  const counts = Object.fromEntries(EVENT_KINDS.map((kind) => [kind, 0]));
  let disposed = false;
  let pending = 0;
  let delivered = 0;
  let tail = Promise.resolve();

  return Object.freeze({
    replay(events) {
      if (disposed) return Promise.reject(new Error("Text input source disposed"));
      const script = snapshot(events);
      if (script.length > maxPending - pending) invalid();
      pending += script.length;
      const run = tail.then(async () => {
        let outstanding = script.length;
        try {
          for (const event of script) {
            if (disposed) break;
            const observation = Object.freeze({ sequence: delivered + 1, ...event });
            await target.receive(observation);
            delivered++;
            counts[event.kind]++;
            pending--;
            outstanding--;
          }
        } finally {
          // Release queued capacity after disposal or a rejected target callback.
          pending -= outstanding;
        }
      });
      tail = run.catch(() => {});
      return run;
    },
    dispose() {
      disposed = true;
    },
    diagnostics() {
      return Object.freeze({ delivered, pending, disposed, byKind: Object.freeze({ ...counts }) });
    },
  });
}
