const MAX_OBSERVATIONS = 10_000;
const CAUSES = new Map([
  ["scope", []], ["mount", []], ["contact", []], ["keyboard", []],
  ["move", ["contact"]], ["cancel", ["contact"]], ["activate", ["contact"]],
  ["click", ["activate"]], ["proposal", ["activate", "click", "keyboard"]],
]);
const EXCLUDED = new Set(["cancelled", "moved-target", "remounted", "scope-changed"]);
const REFERENCES = ["scopeId", "controlId", "mountId", "causeId"];

function readObservation(input, at) {
  const type = input?.type;
  if (!input || typeof input !== "object" || Array.isArray(input) || !CAUSES.has(type)) {
    throw new TypeError(`Invalid observation at ${at}`);
  }
  const row = { at, type };
  for (const field of ["id", ...REFERENCES]) {
    const value = input[field];
    if (value == null) continue;
    if (typeof value !== "string" || value.length > 128 || !value.trim()) {
      throw new TypeError(`Invalid ${field} at ${at}`);
    }
    row[field] = value;
  }
  if (!row.id && (row.type === "scope" || row.type === "mount")) {
    throw new TypeError(`Missing lifetime ID at ${at}`);
  }
  return row;
}

/**
 * Review up to 10,000 ordered synthetic observations. Give each occurrence
 * a trace-wide string id (1–128 code units), reusing it only for another
 * observation of that same occurrence. Each causeId points to an earlier id.
 *
 * - "scope" starts a new visit, even on return to the same board. A "mount"
 *   names its scopeId and logical controlId. Mounting that slot again replaces
 *   the previous instance. Each input and callback names the instance by mountId.
 *   Any additional scopeId or controlId evidence must agree with that mount.
 * - "contact" starts a single lifetime. "activate" completes it by causeId.
 *   "cancel" and "move" (observed departure from the target) end it instead.
 * - A compatibility "click" cites the completed activation. "keyboard" is
 *   an independent activation. Each observed proposal callback supplies a
 *   distinct "proposal" id and cites its triggering activation or click.
 *
 * Results use one-based trace positions. Repeats identify re-observations,
 * gaps identify incomplete chains and excluded rows explain invalidated
 * input. Only extra observed callbacks for the same action are duplicates.
 * An empty proposal list means none observed, with no assumption about timing
 * or capture completeness.
 */
export function analyzeTouchActionSequences(observations) {
  if (!Array.isArray(observations)) throw new TypeError("Expected an array of observations");
  if (observations.length > MAX_OBSERVATIONS) throw new RangeError("Too many observations");

  const seen = new Map();
  const mounts = new Map();
  const pending = new Set();
  let scopeId;
  const actions = [];
  const duplicates = [];
  const gaps = [];
  const excluded = [];
  const repeats = [];

  function mountProblem(mount) {
    if (mount?.type !== "mount") return "missing-mount";
    if (mount.problem) return mount.problem;
    if (mount.scopeId !== scopeId) return "scope-changed";
    if (mounts.get(mount.controlId) !== mount) return "remounted";
  }

  function linkProblem(row, cause) {
    if (!row.id) return "missing-id";
    const expected = CAUSES.get(row.type);
    if (!expected.length && row.causeId) return "unexpected-cause";
    if (expected.length && !cause) return "missing-cause";
    if (cause && !expected.includes(cause.type)) return "wrong-cause";
    if (cause?.problem) return cause.problem;
    if (cause?.type === "contact" && !pending.has(cause)) return "contact-ended";

    const problem = mountProblem(row.mount) || (cause && mountProblem(cause.mount));
    if (problem) return problem;
    if (row.scopeId && row.scopeId !== scopeId) return "scope-changed";
    if (row.controlId && row.controlId !== row.mount.controlId) return "moved-target";
    if (cause && cause.mount !== row.mount) return "moved-target";
    if (row.type === "cancel") return "cancelled";
    if (row.type === "move") return "moved-target";
  }

  for (let index = 0; index < observations.length; index++) {
    const row = readObservation(observations[index], index + 1);
    const { type, id, at } = row;
    const previous = seen.get(id);
    if (previous) {
      if (previous.type !== type || REFERENCES.some(field => row[field] !== previous[field])) {
        throw new TypeError(`Conflicting observation at ${at}`);
      }
      repeats.push(at);
      continue;
    }

    // Only earlier observations can supply the cause or the mounted instance.
    const cause = seen.get(row.causeId);
    row.mount = seen.get(row.mountId);
    if (id) seen.set(id, row);
    if (type === "scope") {
      scopeId = id;
      mounts.clear();
      continue;
    }
    if (type === "mount") {
      if (!row.scopeId || seen.get(row.scopeId)?.type !== "scope") row.problem = "missing-scope";
      else if (row.scopeId !== scopeId) row.problem = "scope-changed";
      else if (!row.controlId) row.problem = "missing-control";
      else mounts.set(row.controlId, row);
    } else {
      row.problem = linkProblem(row, cause);
    }

    // A terminal observation consumes only its own contact. Keep the reason
    // so a late completion or click cannot revive a cancelled or moved contact.
    if (CAUSES.get(type).includes("contact") && pending.delete(cause)) {
      cause.problem = row.problem;
    }
    if (row.problem) {
      const findings = EXCLUDED.has(row.problem) ? excluded : gaps;
      findings.push({ at, type, reason: row.problem });
      continue;
    }

    if (type === "contact") {
      pending.add(row);
    } else if (type === "activate" || type === "keyboard") {
      row.action = {
        kind: type === "activate" ? "touch" : "keyboard",
        mount: row.mount.at, contact: cause?.at ?? null, activation: at, clicks: [], proposals: [],
      };
      actions.push(row.action);
    } else if (type === "click") {
      row.action = cause.action;
      row.action.clicks.push(at);
    } else if (type === "proposal") {
      const { activation, proposals } = cause.action;
      if (proposals.length) duplicates.push({ activation, first: proposals[0].at, extra: at });
      proposals.push({ at, cause: cause.at });
    }
  }

  for (const { at, type } of pending) gaps.push({ at, type, reason: "incomplete-contact" });
  return { actions, duplicates, gaps, excluded, repeats };
}
