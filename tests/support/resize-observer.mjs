const DEFAULT_CONTENT_BOX = Object.freeze({ inlineSize: 0, blockSize: 0 });

function copyBox(box, name) {
  if (
    box === null ||
    typeof box !== "object" ||
    !Number.isFinite(box.inlineSize) ||
    !Number.isFinite(box.blockSize) ||
    box.inlineSize < 0 ||
    box.blockSize < 0
  ) {
    throw new TypeError(`${name} must contain finite, non-negative inlineSize and blockSize`);
  }
  return Object.freeze({ inlineSize: box.inlineSize, blockSize: box.blockSize });
}

function sameBox(left, right) {
  return left.inlineSize === right.inlineSize && left.blockSize === right.blockSize;
}

function copyMeasurement(measurement) {
  if (measurement === null || typeof measurement !== "object") {
    throw new TypeError("measurement must be an object");
  }
  const contentBox = copyBox(measurement.contentBox ?? DEFAULT_CONTENT_BOX, "contentBox");
  const borderBox = copyBox(measurement.borderBox ?? contentBox, "borderBox");
  return Object.freeze({ contentBox, borderBox });
}

function copyEntry(target, measurement) {
  const { contentBox, borderBox } = measurement;
  const contentRect = Object.freeze({
    x: 0,
    y: 0,
    width: contentBox.inlineSize,
    height: contentBox.blockSize,
    top: 0,
    right: contentBox.inlineSize,
    bottom: contentBox.blockSize,
    left: 0,
    toJSON() {
      return {
        x: 0,
        y: 0,
        width: this.width,
        height: this.height,
        top: 0,
        right: this.right,
        bottom: this.bottom,
        left: 0,
      };
    },
  });
  return Object.freeze({
    target,
    contentRect,
    contentBoxSize: Object.freeze([contentBox]),
    borderBoxSize: Object.freeze([borderBox]),
    devicePixelContentBoxSize: Object.freeze([contentBox]),
  });
}

/** A deterministic, explicitly stepped ResizeObserver test harness. */
export function createResizeObserverController({ maxDeliveriesPerStep = 100 } = {}) {
  if (!Number.isSafeInteger(maxDeliveriesPerStep) || maxDeliveriesPerStep < 1) {
    throw new RangeError("maxDeliveriesPerStep must be a positive safe integer");
  }

  const measurements = new Map();
  const observers = new Set();
  let stepping = false;

  class FakeResizeObserver {
    #callback;
    #targets = new Map();
    #active = true;

    constructor(callback) {
      if (typeof callback !== "function") throw new TypeError("callback must be a function");
      this.#callback = callback;
      observers.add(this);
    }

    observe(target, options = {}) {
      if ((typeof target !== "object" && typeof target !== "function") || target === null) {
        throw new TypeError("target must be an object");
      }
      const box = options?.box ?? "content-box";
      if (box !== "content-box" && box !== "border-box" && box !== "device-pixel-content-box") {
        throw new TypeError("unsupported observation box");
      }
      this.#active = true;
      observers.add(this);
      const previous = this.#targets.get(target);
      if (!previous || previous.box !== box) this.#targets.set(target, { box, last: undefined });
    }

    unobserve(target) {
      this.#targets.delete(target);
    }

    disconnect() {
      this.#targets.clear();
      this.#active = false;
      observers.delete(this);
    }

    _collect() {
      if (!this.#active) return undefined;
      const entries = [];
      for (const [target, subscription] of this.#targets) {
        const measurement = measurements.get(target) ?? copyMeasurement({});
        const current =
          subscription.box === "border-box" ? measurement.borderBox : measurement.contentBox;
        if (subscription.last && sameBox(subscription.last, current)) continue;
        entries.push({
          entry: copyEntry(target, measurement),
          target,
          subscription,
          size: current,
        });
      }
      return entries.length ? entries : undefined;
    }

    _deliver(batch) {
      if (!this.#active) return false;
      const current = batch.filter(
        ({ target, subscription }) => this.#targets.get(target) === subscription,
      );
      if (current.length === 0) return false;
      for (const { subscription, size } of current) {
        subscription.last = size;
      }
      this.#callback(Object.freeze(current.map(({ entry }) => entry)), this);
      return true;
    }
  }

  function setSize(target, measurement) {
    if ((typeof target !== "object" && typeof target !== "function") || target === null) {
      throw new TypeError("target must be an object");
    }
    measurements.set(target, copyMeasurement(measurement));
  }

  function step() {
    if (stepping) throw new Error("resize observer steps cannot be nested");
    const batches = [];
    for (const observer of observers) {
      const batch = observer._collect();
      if (batch) batches.push([observer, batch]);
    }
    if (batches.length > maxDeliveriesPerStep) {
      throw new RangeError(`resize observer delivery limit exceeded (${maxDeliveriesPerStep})`);
    }
    stepping = true;
    let deliveries = 0;
    try {
      for (const [observer, batch] of batches) {
        if (observer._deliver(batch)) deliveries += 1;
      }
    } finally {
      stepping = false;
    }
    return deliveries;
  }

  return Object.freeze({ FakeResizeObserver, setSize, step });
}

export { createResizeObserverController as createResizeObserverHarness };
