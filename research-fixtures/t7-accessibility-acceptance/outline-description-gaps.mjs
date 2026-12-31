// Local observation and reporting budgets, independent of canvas or storage limits.
const MAX_ROWS = 10_000;
const MAX_FINDINGS = 100;
const MAX_DESCRIPTION = 4096;
const TARGETS = new Set(["image", "freehand", "freedraw"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isId(value) {
  return typeof value === "string" && value.length <= 128 && value.trim().length > 0;
}

function isRevision(value) {
  return typeof value === "string" && value.length <= 20 && /^(0|[1-9][0-9]*)$/.test(value)
    && BigInt(value) <= 18446744073709551615n;
}

function readable(snapshot) {
  return isRecord(snapshot) && snapshot.readAccess === true
    && isId(snapshot.guildId) && isId(snapshot.boardId) && isId(snapshot.lineageId)
    && isRevision(snapshot.revision);
}

function coverageOf(description) {
  if (description == null) return "absent";
  if (!isRecord(description) || !["generated", "authored"].includes(description.source)
    || typeof description.text !== "string" || description.text.length > MAX_DESCRIPTION) {
    throw new TypeError("Invalid outline");
  }
  if (!description.text.length) return "absent";
  if (!description.text.trim()) return "whitespace-only";
  return description.source === "generated" ? "generated-fallback" : "authored-needs-review";
}

function visibleTargets(objects) {
  if (!Array.isArray(objects) || objects.length > MAX_ROWS) throw new TypeError("Invalid outline");
  const seen = new Set();
  const targets = new Map();
  for (const row of objects) {
    if (!isRecord(row)) throw new TypeError("Invalid outline");
    if (row.deleted === true || row.visible === false) continue;
    if (row.visible !== true || (row.deleted !== undefined && row.deleted !== false)
      || !isId(row.id) || seen.has(row.id) || !isId(row.kind)) {
      throw new TypeError("Invalid outline");
    }
    seen.add(row.id);
    if (!TARGETS.has(row.kind)) continue;
    if (!isRevision(row.contentRevision)) throw new TypeError("Invalid outline");
    targets.set(row.id, { row, coverage: coverageOf(row.description) });
  }
  return targets;
}

function changeSince(previous, row, coverage) {
  if (!previous) return { change: "initial", possiblyStale: false };
  const prior = previous.get(row.id)?.row;
  if (!prior) return { change: "added", possiblyStale: false };
  const contentChanged = prior.kind !== row.kind || prior.contentRevision !== row.contentRevision;
  const sameText = prior.description?.text === row.description?.text;
  const descriptionChanged = !sameText || prior.description?.source !== row.description?.source;
  if (!contentChanged) {
    return { change: descriptionChanged ? "description-only" : "unchanged", possiblyStale: false };
  }
  return {
    change: descriptionChanged ? "both" : "content-only",
    possiblyStale: sameText && coverage !== "absent" && coverage !== "whitespace-only",
  };
}

/**
 * GB-T7.04.02.T1 offline observations only. The caller supplies authorized
 * {guildId, boardId, lineageId, revision, readAccess, objects} snapshots.
 * Visible image and freehand (including freedraw) rows supply a stable id,
 * kind, contentRevision and optional description {source, text}. The caller
 * changes contentRevision for image/ink changes independently of label edits.
 * Images here are synthetic, outside the v1 canvas schema (ADR 0201).
 *
 * Compare exact text and provenance. A retained nonblank alternative after a
 * content change warrants another look. Only a person can judge meaning.
 * Counts include all current targets; possiblyStale overlaps coverage counts.
 */
export function auditOutlineDescriptions({ current, previous } = {}) {
  if (!readable(current) || (previous !== undefined && (
    !readable(previous) || previous.guildId !== current.guildId || previous.boardId !== current.boardId
    || previous.lineageId !== current.lineageId || BigInt(previous.revision) >= BigInt(current.revision)
  ))) {
    throw new TypeError("Outline unavailable");
  }

  const baseline = previous && visibleTargets(previous.objects);
  const targets = visibleTargets(current.objects);
  const findings = [];
  const counts = {
    absent: 0, "whitespace-only": 0, "generated-fallback": 0, "authored-needs-review": 0, possiblyStale: 0,
  };
  for (const [id, { row, coverage }] of targets) {
    const { change, possiblyStale } = changeSince(baseline, row, coverage);
    counts[coverage]++;
    if (possiblyStale) counts.possiblyStale++;
    if (findings.length < MAX_FINDINGS) {
      findings.push({ id, kind: row.kind, coverage, change, possiblyStale });
    }
  }
  return { findings, omitted: targets.size - findings.length, counts };
}
