const MAX_EVENTS = 512;

function requireId(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name} must be a nonempty string`);
  }
  return value;
}

function observation(index, reason) {
  return { index, reason };
}

/**
 * Audit a bounded synthetic trace of busy-region and feedback observations.
 * The result deliberately omits region names, operation IDs, and feedback text.
 */
export function auditAccessibleBusyRegionTrace(events) {
  if (!Array.isArray(events) || events.length > MAX_EVENTS) {
    throw new RangeError(`events must be an array of at most ${MAX_EVENTS} observations`);
  }

  const findings = [];
  const current = new Map();
  const instances = [];
  let nextInstance = 0;

  function active(regionId, index) {
    const instance = current.get(regionId);
    if (!instance) {
      findings.push(observation(index, "region-not-mounted"));
      return null;
    }
    return instance;
  }

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new TypeError(`observation ${index} must be an object`);
    }
    const regionId = requireId(event.regionId, "regionId");

    if (event.type === "mount") {
      if (current.has(regionId)) {
        findings.push(observation(index, "region-mounted-more-than-once"));
        continue;
      }
      const instance = {
        token: nextInstance++,
        operations: new Set(),
        busy: false,
        feedbackAvailable: false,
        feedbackAvailableAfterIdle: false,
        removed: false,
      };
      current.set(regionId, instance);
      instances.push(instance);
      continue;
    }

    const instance = active(regionId, index);
    if (!instance) continue;

    if (event.type === "remove") {
      instance.removed = true;
      if (instance.operations.size > 0) {
        findings.push(observation(index, "region-removed-with-running-operations"));
      }
      current.delete(regionId);
    } else if (event.type === "start") {
      const operationId = requireId(event.operationId, "operationId");
      if (instance.operations.has(operationId)) {
        findings.push(observation(index, "operation-started-more-than-once"));
      } else {
        instance.operations.add(operationId);
      }
    } else if (event.type === "end" || event.type === "cancel") {
      const operationId = requireId(event.operationId, "operationId");
      if (!instance.operations.delete(operationId)) {
        findings.push(observation(index, "duplicate-or-unmatched-operation-ending"));
      }
    } else if (event.type === "busy") {
      if (typeof event.value !== "boolean") throw new TypeError("busy value must be boolean");
      if (!event.value && instance.operations.size > 0) {
        findings.push(observation(index, "region-cleared-busy-with-running-operations"));
      }
      instance.busy = event.value;
      if (instance.feedbackAvailable && !instance.busy && instance.operations.size === 0) {
        instance.feedbackAvailableAfterIdle = true;
      }
    } else if (event.type === "feedback") {
      if (typeof event.available !== "boolean") throw new TypeError("feedback available must be boolean");
      instance.feedbackAvailable = event.available;
      if (event.available && !instance.busy && instance.operations.size === 0) {
        instance.feedbackAvailableAfterIdle = true;
      }
    } else {
      throw new TypeError(`unknown observation type at index ${index}`);
    }
  }

  const captureEndIndex = events.length;
  for (const instance of instances) {
    if (instance.removed) continue;
    if (instance.operations.size > 0) {
      findings.push(observation(captureEndIndex, "operation-still-running-at-capture-end"));
      continue;
    }
    if (instance.busy) {
      findings.push(observation(captureEndIndex, "region-remains-busy-after-completion"));
      continue;
    }
    if (!instance.feedbackAvailableAfterIdle) {
      findings.push(observation(captureEndIndex, "final-feedback-not-observed-after-idle"));
    }
  }

  return { findings };
}
