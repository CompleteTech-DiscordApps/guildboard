// Local fixture bounds. Even when every pair collides, the report is bounded.
const MAX_CAPTURES = 64;
const MAX_CONTROLS = 512;
const MAX_TEXT = 4096;
const ROW_KINDS = new Set(["board", "participant", "request"]);

function requireRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Expected a fixture record");
  }
}

function text(value) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > MAX_TEXT) {
    throw new TypeError("Invalid fixture text");
  }
  return value;
}

function normalized(value) {
  return text(value).normalize("NFC").trim().replace(/\s+/gu, " ");
}

function readControl(control) {
  if (control == null) return { missing: "missing-control" };
  requireRecord(control);
  if (control.active === false) return null;
  if (control.active == null) return { missing: "missing-activity" };
  if (control.active !== true) throw new TypeError("Expected boolean activity");

  const { scopeId, row } = control;
  if (!text(scopeId).trim()) return { missing: "missing-scope" };
  if (row == null) return { missing: "missing-row" };
  requireRecord(row);
  if (!text(row.kind).trim()) return { missing: "missing-row" };
  if (!ROW_KINDS.has(row.kind)) throw new TypeError("Unknown row kind");
  if (!text(row.targetId).trim()) return { missing: "missing-target" };

  const role = normalized(control.role);
  const name = normalized(control.computedName);
  if (!role) return { missing: "missing-role" };
  if (!name) return { missing: "missing-name" };

  let groupName = "";
  const { group } = row;
  if (group != null) {
    requireRecord(group);
    if (group.exposed == null || (group.exposed === true && group.computedName == null)) {
      return { missing: "missing-group-observation" };
    }
    if (typeof group.exposed !== "boolean") throw new TypeError("Expected boolean group exposure");
    if (group.exposed) groupName = normalized(group.computedName);
  }

  return {
    key: JSON.stringify([scopeId, row.kind, role, name]),
    targetId: row.targetId,
    groupName,
  };
}

/**
 * GB-T7.04.02.T1 synthetic audit. Each {layout, controls} capture is a separate
 * instant. Supply one slot per expected control (null for a missed observation).
 * An active control supplies scopeId (the scoped list), role, computedName and
 * its current row {kind, targetId, group?}. Use the logical board, participant
 * or request identity as targetId, never a recycled slot or display name.
 *
 * Only distinct, nonblank group names captured as exposed distinguish rows.
 * Omit group for an ungrouped row. A supplied group needs an exposure observation
 * and, when exposed, a computedName. Compare names case-sensitively after NFC
 * and whitespace folding. This neither computes names nor predicts speech.
 * Return every ambiguous pair of control positions and the first missing
 * observation per incomplete slot. Capture and control indices are zero-based.
 */
export function auditControlNameAmbiguity({ captures } = {}) {
  if (!Array.isArray(captures)) throw new TypeError("Expected an array of captures");
  if (captures.length > MAX_CAPTURES) throw new RangeError("Too many captures");

  const ambiguous = [];
  const missing = [];
  let total = 0;
  for (const [capture, snapshot] of captures.entries()) {
    requireRecord(snapshot);
    const { layout, controls } = snapshot;
    if (layout !== "compact" && layout !== "expanded") throw new TypeError("Unknown layout");
    if (!Array.isArray(controls)) throw new TypeError("Expected an array of controls");
    total += controls.length;
    if (total > MAX_CONTROLS) throw new RangeError("Too many control slots");

    const peers = new Map();
    for (const [position, control] of controls.entries()) {
      const current = readControl(control);
      if (!current) continue;
      if (current.missing) {
        missing.push({ capture, position, reason: current.missing });
        continue;
      }

      const matches = peers.get(current.key) ?? [];
      for (const prior of matches) {
        if (prior.targetId === current.targetId) continue;
        const bothNamed = prior.groupName !== "" && current.groupName !== "";
        if (bothNamed && prior.groupName !== current.groupName) continue;
        ambiguous.push({
          capture,
          positions: [prior.position, position],
          reason: bothNamed ? "duplicate-group-name" : "no-distinguishing-group",
        });
      }
      matches.push({ position, targetId: current.targetId, groupName: current.groupName });
      peers.set(current.key, matches);
    }
  }
  return { ambiguous, missing };
}
