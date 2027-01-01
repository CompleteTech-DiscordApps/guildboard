const STATE_KEYS = ["pressed", "selected", "expanded", "mixed", "unavailable"];

function record(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${field} must be an object`);
  }
  return value;
}

function nonemptyString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${field} must be a nonempty string`);
  }
  return value;
}

function readCapture(value, field) {
  const input = record(value, field);
  if ((typeof input.generation !== "string" && typeof input.generation !== "number") ||
    (typeof input.generation === "string" && input.generation.length === 0) ||
    (typeof input.generation === "number" && !Number.isFinite(input.generation))) {
    throw new TypeError(`${field} generation must be a nonempty string or finite number`);
  }
  if (input.layout !== "compact" && input.layout !== "wide") {
    throw new TypeError(`${field} layout must be compact or wide`);
  }
  const viewId = nonemptyString(input.viewId, `${field} viewId`);
  nonemptyString(input.mountId, `${field} mountId`);
  if (!Array.isArray(input.controls)) throw new TypeError(`${field} controls must be an array`);

  const controls = new Map();
  for (const [index, raw] of input.controls.entries()) {
    const item = record(raw, `${field} controls[${index}]`);
    const actionId = nonemptyString(item.actionId, "actionId");
    const controlViewId = item.viewId === undefined
      ? viewId
      : nonemptyString(item.viewId, "control viewId");
    if (!Number.isSafeInteger(item.position) || item.position < 0) {
      throw new TypeError("position must be a nonnegative safe integer");
    }
    const state = record(item.state, "state");
    for (const key of STATE_KEYS) {
      if (state[key] !== undefined && typeof state[key] !== "boolean") {
        throw new TypeError(`${key} must be a boolean when supplied`);
      }
    }
    const identity = JSON.stringify([controlViewId, actionId, item.position]);
    if (controls.has(identity)) throw new TypeError("Control identities must be unique per capture");
    controls.set(identity, { viewId: controlViewId, actionId, position: item.position, state });
  }
  return { generation: input.generation, layout: input.layout, controls };
}

/**
 * Compare paired synthetic visible and accessibility observations by explicit
 * view and action, pairing repeated instances by their position order. A
 * control may override the capture-level viewId for multi-view observations.
 * Mount identity is ignored so remounts and layout moves can be compared.
 * Results expose state keys and positions, never labels or board text.
 */
export function compareToolbarStateCaptures({ visibleCapture, accessibilityCapture } = {}) {
  const visible = readCapture(visibleCapture, "visibleCapture");
  const accessibility = readCapture(accessibilityCapture, "accessibilityCapture");
  if (visible.generation !== accessibility.generation) {
    throw new TypeError("Capture generations must match");
  }

  const groupByAction = (controls) => {
    const groups = new Map();
    for (const control of controls.values()) {
      const identity = JSON.stringify([control.viewId, control.actionId]);
      const group = groups.get(identity) ?? [];
      group.push(control);
      groups.set(identity, group);
    }
    for (const group of groups.values()) group.sort((left, right) => left.position - right.position);
    return groups;
  };
  const visibleGroups = groupByAction(visible.controls);
  const accessibilityGroups = groupByAction(accessibility.controls);
  const identities = new Set([...visibleGroups.keys(), ...accessibilityGroups.keys()]);
  const comparisons = [];
  for (const identity of identities) {
    const visibleGroup = visibleGroups.get(identity) ?? [];
    const accessibilityGroup = accessibilityGroups.get(identity) ?? [];
    const count = Math.max(visibleGroup.length, accessibilityGroup.length);
    for (let index = 0; index < count; index += 1) {
      const visibleControl = visibleGroup[index];
      const accessibilityControl = accessibilityGroup[index];
      const control = visibleControl ?? accessibilityControl;
      const agreements = [];
      const missingEvidence = [];
      const disagreements = [];
      for (const key of STATE_KEYS) {
        const hasVisible = visibleControl?.state[key] !== undefined;
        const hasAccessibility = accessibilityControl?.state[key] !== undefined;
        if (!hasVisible || !hasAccessibility) {
          missingEvidence.push(key);
        } else if (visibleControl.state[key] === accessibilityControl.state[key]) {
          agreements.push(key);
        } else {
          disagreements.push(key);
        }
      }
      const comparison = {
        viewId: control.viewId,
        actionId: control.actionId,
        position: visibleControl?.position ?? accessibilityControl.position,
        agreements,
        missingEvidence,
        disagreements,
      };
      if (visibleControl && accessibilityControl && visibleControl.position !== accessibilityControl.position) {
        comparison.visiblePosition = visibleControl.position;
        comparison.accessibilityPosition = accessibilityControl.position;
      }
      comparisons.push(comparison);
    }
  }
  comparisons.sort((left, right) => left.viewId.localeCompare(right.viewId) ||
    left.actionId.localeCompare(right.actionId) || left.position - right.position);
  return {
    generation: visible.generation,
    layouts: { visible: visible.layout, accessibility: accessibility.layout },
    comparisons,
  };
}
