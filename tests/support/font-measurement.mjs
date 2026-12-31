const validDescriptor = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 128;
const validLabel = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(value);

function readMetrics(value) {
  if (
    !value ||
    typeof value !== "object" ||
    !Number.isFinite(value.width) ||
    value.width < 0 ||
    !Number.isFinite(value.ascent) ||
    value.ascent < 0 ||
    !Number.isFinite(value.descent) ||
    value.descent < 0
  ) {
    throw new TypeError("Invalid fixture text metrics");
  }
  return Object.freeze({ width: value.width, ascent: value.ascent, descent: value.descent });
}

/**
 * Inject `fixture.measureText.bind(fixture)` into a layout experiment's text-measurer port.
 * Supply complete runs and metrics for each descriptor before switching fonts; this fixture
 * models measured values and load completion, not browser text rendering.
 */
export function createFontMeasurementFixture({
  fallbackFont,
  measurements,
  maxOrderEntries = 256,
} = {}) {
  if (!validDescriptor(fallbackFont)) throw new TypeError("Invalid fallback font descriptor");
  if (!measurements || typeof measurements !== "object" || Array.isArray(measurements))
    throw new TypeError("Invalid fixture measurements");
  if (!Number.isSafeInteger(maxOrderEntries) || maxOrderEntries < 1 || maxOrderEntries > 4096)
    throw new TypeError("Invalid measurement order limit");

  const table = new Map();
  for (const [font, runs] of Object.entries(measurements)) {
    if (!validDescriptor(font) || !runs || typeof runs !== "object" || Array.isArray(runs))
      throw new TypeError("Invalid fixture measurement table");
    const fontRuns = new Map();
    for (const [text, value] of Object.entries(runs)) {
      if (text.length > 8192) throw new TypeError("Invalid fixture text run");
      fontRuns.set(text, readMetrics(value));
    }
    table.set(font, fontRuns);
  }
  if (!table.has(fallbackFont)) throw new TypeError("Fallback font has no fixture measurements");

  const order = [];
  let activeFont = fallbackFont;
  let targetFont = fallbackFont;
  let state = "ready";
  let disposed = false;
  let pending = [];

  function assertActive() {
    if (disposed) throw new Error("Font measurement fixture is disposed");
  }

  function lookup(font, text) {
    const value = table.get(font)?.get(text);
    if (!value) throw new RangeError("No fixture measurement for font and complete text run");
    return Object.freeze({ font, ...value });
  }

  function record(label, text) {
    if (!validLabel(label)) throw new TypeError("Invalid opaque measurement label");
    if (typeof text !== "string" || text.length > 8192)
      throw new TypeError("Invalid complete text run");
    if (order.length >= maxOrderEntries) throw new RangeError("Measurement order limit exceeded");
    order.push(label);
  }

  function settle(resultFont) {
    const requests = pending;
    pending = [];
    for (const request of requests) {
      try {
        request.resolve(lookup(resultFont, request.text));
      } catch (error) {
        request.reject(error);
      }
    }
  }

  return Object.freeze({
    measureText(label, text) {
      assertActive();
      record(label, text);
      if (state !== "loading") {
        try {
          return Promise.resolve(lookup(activeFont, text));
        } catch (error) {
          return Promise.reject(error);
        }
      }
      // Validate the requested target now so an absent run never becomes an invented width.
      lookup(targetFont, text);
      return new Promise((resolve, reject) => pending.push({ text, resolve, reject }));
    },
    switchFont(descriptor) {
      assertActive();
      if (!validDescriptor(descriptor) || !table.has(descriptor))
        throw new TypeError("Unknown fixture font descriptor");
      if (state === "loading") throw new Error("A font switch is already loading");
      targetFont = descriptor;
      state = "loading";
    },
    settleReady() {
      assertActive();
      if (state !== "loading") throw new Error("No font switch is pending");
      activeFont = targetFont;
      state = "ready";
      settle(activeFont);
    },
    settleFailed() {
      assertActive();
      if (state !== "loading") throw new Error("No font switch is pending");
      activeFont = fallbackFont;
      state = "failed";
      settle(fallbackFont);
    },
    snapshot() {
      return Object.freeze({ state, activeFont, targetFont, order: Object.freeze([...order]) });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const requests = pending;
      pending = [];
      for (const request of requests)
        request.reject(new Error("Font measurement fixture is disposed"));
    },
  });
}
