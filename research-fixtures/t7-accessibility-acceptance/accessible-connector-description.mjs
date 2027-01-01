// Local presentation limits for GB-T7.04.02.T1.
const MAX_VERTICES = 10_000;
const MAX_BENDS = 16;
const SUMMARY_BENDS = 3;
const HEADINGS = ["right", "down-right", "down", "down-left", "left", "up-left", "up", "up-right"];

// Only use own data fields from the supplied snapshot.
function field(record, key) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return undefined;
  return Object.getOwnPropertyDescriptor(record, key)?.value;
}

function endpoint(value) {
  const state = field(value, "state");
  if (state === "free") return "a free point";
  if (state === "readable") {
    const label = field(value, "label");
    if (typeof label === "string" && label.length <= 80 && label.isWellFormed()) {
      const text = label.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").trim();
      if (text) return `“${text}”`;
    }
  }
  return "an unavailable endpoint";
}

function vertexAt(vertices, index) {
  const point = Object.getOwnPropertyDescriptor(vertices, index)?.value;
  const x = field(point, "x");
  const y = field(point, "y");
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Invalid path vertices");
  return { x, y };
}

function trace(vertices, reverse, limit) {
  if (!Array.isArray(vertices) || vertices.length < 1 || vertices.length > MAX_VERTICES) {
    throw new TypeError("Invalid path vertices");
  }
  const step = reverse ? -1 : 1;
  const startIndex = reverse ? vertices.length - 1 : 0;
  const start = vertexAt(vertices, startIndex);
  let end = start;
  let firstHeading;
  let lastHeading;
  let repeats = 0;
  let bendCount = 0;
  const bends = [];

  for (let i = startIndex + step; i >= 0 && i < vertices.length; i += step) {
    const next = vertexAt(vertices, i);
    const dx = next.x - end.x;
    const dy = next.y - end.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new TypeError("Invalid path vertices");
    if (dx === 0 && dy === 0) {
      repeats++;
      continue;
    }

    // A significant bend changes the nearest of eight screen directions.
    const octant = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    const heading = HEADINGS[(octant + 8) % 8];
    if (!firstHeading) firstHeading = heading;
    else if (heading !== lastHeading) {
      bendCount++;
      if (bends.length < limit) bends.push({ point: end, heading });
    }
    lastHeading = heading;
    end = next;
  }
  return { start, end, firstHeading, lastHeading, bends, bendCount, repeats };
}

function summarize({ start, end, firstHeading, lastHeading, bends, bendCount }) {
  if (!firstHeading) return "The path has zero length and no direction.";
  const route = bendCount <= SUMMARY_BENDS
    ? `It goes ${[firstHeading, ...bends.map(bend => bend.heading)].join(", then ")}.`
    : `It starts heading ${firstHeading}, makes ${bendCount} bends and finishes heading ${lastHeading}.`;
  return start.x === end.x && start.y === end.y ? `${route} It returns to its starting point.` : route;
}

function position({ x, y }) {
  return `(${x}, ${y})`;
}

function describeDetail({ start, end, firstHeading, bends, bendCount, repeats }, limit) {
  const parts = [];
  if (firstHeading) {
    parts.push(`Start at ${position(start)} heading ${firstHeading}.`);
    for (const bend of bends.slice(0, limit)) {
      parts.push(`At ${position(bend.point)}, head ${bend.heading}.`);
    }
    const omitted = bendCount - limit;
    if (omitted > 0) parts.push(`${omitted} more ${omitted === 1 ? "bend" : "bends"} omitted.`);
    parts.push(`End at ${position(end)}.`);
  } else {
    parts.push(`Start and end at ${position(start)}.`);
  }
  if (repeats) parts.push(`Skipped ${repeats} repeated ${repeats === 1 ? "point" : "points"}.`);
  return parts.join(" ");
}

/**
 * Describe one synthetic outline path as plain text. Supply a fresh scope string
 * for each readable view (including actor, board, lineage, policy or revision
 * changes). Discard old text and pass the current {scope, readAccess} again
 * for detail. The caller supplies visibility. This fixture retains no state.
 *
 * path.scope covers both the vertices and endpoint descriptions. start and end
 * correspond to the first and last of 1–10,000 ordered {x, y} vertices.
 * Headings use the diagram axes. Right increases x and down increases y.
 * Each endpoint is {state: "free"}, {state: "readable", label} (up to 80 UTF-16
 * units), or unavailable. arrow is "none", "start" or "end". Follow arrows
 * from tail to tip. Set bendLimit to 0 for a summary or 1–16 to add detail.
 */
export function describeConnector(path, current, bendLimit = 0) {
  const scope = field(current, "scope");
  if (field(current, "readAccess") !== true || typeof scope !== "string" || scope.length > 128
    || !scope.isWellFormed() || !scope.trim() || field(path, "scope") !== scope) {
    return { summary: "Path unavailable.", detail: null };
  }
  if (!Number.isInteger(bendLimit) || bendLimit < 0 || bendLimit > MAX_BENDS) {
    throw new TypeError("Invalid bend limit");
  }
  const arrow = field(path, "arrow");
  if (!["none", "start", "end"].includes(arrow)) throw new TypeError("Invalid arrow placement");

  const reverse = arrow === "start";
  const route = trace(field(path, "vertices"), reverse, Math.max(SUMMARY_BENDS, bendLimit));
  const from = endpoint(field(path, reverse ? "end" : "start"));
  const to = endpoint(field(path, reverse ? "start" : "end"));
  const kind = arrow === "none" ? "Line" : "Arrow";
  return {
    summary: `${kind} from ${from} to ${to}. ${summarize(route)}`,
    detail: bendLimit ? describeDetail(route, bendLimit) : null,
  };
}
