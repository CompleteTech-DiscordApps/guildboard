// GB-T7.03.01.T1 · Offline audit of recorded keyboard-focus observations.
// This bounded fixture does not drive a browser or implement a focus trap.

const MAX_STEPS = 10_000;
const id = (value, label) => {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`Invalid ${label}`);
  return value;
};

function readInventory(inventory) {
  if (!Array.isArray(inventory)) throw new TypeError("Invalid inventory");
  const eligible = [];
  const seen = new Set();
  for (const item of inventory) {
    const entry = typeof item === "string" ? { id: item } : item;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new TypeError("Invalid inventory entry");
    }
    const controlId = id(entry.id, "inventory identity");
    if (seen.has(controlId)) throw new TypeError("duplicate inventory identity");
    seen.add(controlId);
    if (entry.disabled !== true) eligible.push(controlId);
  }
  return eligible;
}

function signature(step) {
  return JSON.stringify([step.view, step.scope, step.inventory]);
}

function repeatedExcludedCycle(steps, inventory, key) {
  const inventorySet = new Set(inventory);
  for (let start = 0; start < steps.length; start++) {
    if (steps[start].key !== key || !inventorySet.has(steps[start].from)
      || !inventorySet.has(steps[start].to)) continue;
    const nodes = [];
    const visited = new Set();
    for (let end = start; end < steps.length; end++) {
      const step = steps[end];
      if (step.key !== key || !inventorySet.has(step.from) || !inventorySet.has(step.to)
        || (end > start && step.from !== steps[end - 1].to) || visited.has(step.from)) break;
      visited.add(step.from);
      nodes.push(step.from);
      const length = end - start + 1;
      if (step.to !== steps[start].from) continue;
      if (nodes.length === inventory.length) break;
      const secondStart = end + 1;
      if (secondStart + length > steps.length) break;
      let repeated = true;
      for (let offset = 0; offset < length; offset++) {
        const first = steps[start + offset];
        const second = steps[secondStart + offset];
        if (second.key !== key || second.from !== first.from || second.to !== first.to) {
          repeated = false;
          break;
        }
      }
      if (!repeated) break;
      const excluded = inventory.filter((control) => !visited.has(control));
      if (excluded.length) return { cycle: nodes, excluded, repetitions: 2 };
      break;
    }
  }
  return undefined;
}

function completeForwardCycle(steps, inventory) {
  if (!inventory.length) return undefined;
  for (let start = 0; start < steps.length; start++) {
    if (steps[start].key !== "Tab") continue;
    const first = steps[start].from;
    const visited = [first];
    const edges = new Map();
    for (let index = start; index < steps.length; index++) {
      const step = steps[index];
      if (step.key !== "Tab" || (index > start && step.from !== steps[index - 1].to)) break;
      edges.set(step.from, step.to);
      if (step.to === first) {
        if (visited.length === inventory.length
          && inventory.every((control) => visited.includes(control))) {
          return { order: [...visited], next: edges };
        }
        break;
      }
      if (visited.includes(step.to)) break;
      visited.push(step.to);
    }
  }
  return undefined;
}

function auditSegment(steps, inventory) {
  const findings = [];
  const incomplete = [];
  const inventorySet = new Set(inventory);
  for (const key of ["Tab", "Shift+Tab"]) {
    const cycle = repeatedExcludedCycle(steps, inventory, key);
    if (cycle) findings.push({ type: "repeated-cycle-excludes-controls", witness: { key, ...cycle } });
  }

  const forward = completeForwardCycle(steps, inventory);
  if (forward) {
    const previous = new Map([...forward.next].map(([from, to]) => [to, from]));
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      if (step.key === "Shift+Tab" && previous.has(step.from) && inventorySet.has(step.to)
        && step.to !== previous.get(step.from)) {
        findings.push({
          type: "backwards-inconsistent-with-forward-cycle",
          witness: { step: index, from: step.from, expected: previous.get(step.from), observed: step.to },
        });
        break;
      }
    }
  }

  steps.forEach((step, index) => {
    if (index > 0 && typeof steps[index - 1].to === "string"
      && step.from !== steps[index - 1].to) {
      incomplete.push({ type: "focus-discontinuity", step: index });
    }
    if (!Object.hasOwn(step, "to")) {
      incomplete.push({ type: "missing-key-result", step: index, key: step.key });
    } else if (step.to === null) {
      if (step.outcome === "dead-end") {
        findings.push({ type: "dead-end", witness: { step: index, key: step.key, from: step.from } });
      } else {
        incomplete.push({ type: "focus-left-document", step: index, key: step.key });
      }
    } else if (!inventorySet.has(step.to)) {
      incomplete.push({ type: "focus-outside-inventory", step: index, focus: step.to });
    }
  });
  return { findings, incomplete };
}

/**
 * Audit key results grouped by stable view, explicit scope and eligible inventory.
 * A step is {view, scope?, inventory, key, from, to}; `to` may be null for an
 * explicit dead end (`outcome: "dead-end"`) or focus leaving the document.
 * Omitting `to` records a missing result. Disabled inventory items are ignored.
 */
export function auditFocusLoop(request) {
  if (request === null || typeof request !== "object" || Array.isArray(request)
    || !Array.isArray(request.steps) || request.steps.length > MAX_STEPS) {
    throw new TypeError("Invalid audit request");
  }
  const steps = request.steps.map((raw) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("Invalid step");
    const view = id(raw.view, "view");
    const scope = raw.scope === undefined ? "document" : id(raw.scope, "scope");
    if (raw.key !== "Tab" && raw.key !== "Shift+Tab") throw new TypeError("Invalid key");
    const from = id(raw.from, "source focus");
    if (raw.to !== undefined && raw.to !== null) id(raw.to, "result focus");
    return { ...raw, view, scope, inventory: readInventory(raw.inventory), from };
  });

  const segments = [];
  for (const step of steps) {
    const last = segments.at(-1);
    if (!last || last.signature !== signature(step)) {
      if (last) last.incomplete.push({ type: "inventory-or-boundary-changed", afterStep: last.endStep });
      const segment = {
        view: step.view, scope: step.scope, inventory: [...step.inventory],
        startStep: segments.length ? segments.at(-1).endStep + 1 : 0,
        endStep: 0, signature: signature(step), steps: [], findings: [], incomplete: [],
      };
      if (last) segment.incomplete.push({ type: "inventory-or-boundary-changed", beforeStep: segment.startStep });
      segments.push(segment);
    }
    lastOrCurrent(segments).steps.push(step);
    lastOrCurrent(segments).endStep = segments.at(-1).startStep + segments.at(-1).steps.length - 1;
  }

  for (const segment of segments) {
    const result = auditSegment(segment.steps, segment.inventory);
    segment.findings.push(...result.findings);
    segment.incomplete.push(...result.incomplete);
    delete segment.signature;
    delete segment.steps;
  }
  return { segments };
}

function lastOrCurrent(segments) {
  return segments[segments.length - 1];
}
