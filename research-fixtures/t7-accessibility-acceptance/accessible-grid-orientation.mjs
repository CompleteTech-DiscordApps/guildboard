const REGIONS = Object.freeze([
  ["top-left", "Top left"], ["top-center", "Top center"], ["top-right", "Top right"],
  ["middle-left", "Middle left"], ["center", "Center"], ["middle-right", "Middle right"],
  ["bottom-left", "Bottom left"], ["bottom-center", "Bottom center"], ["bottom-right", "Bottom right"],
].map(([id, label]) => Object.freeze({ id, label })));

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value;
}

// Every finite Number is a multiple of Number.MIN_VALUE (2^-1074). Six ticks
// per multiple keep both grid thirds and clipped midpoints exact.
const FRACTION_BITS = 1074;
const TICKS_PER_MIN_VALUE = 6n;

function ticks(value) {
  // Scale in at most two steps. A noninteger has magnitude below 2^52,
  // so multiplying it by 2^537 cannot overflow or lose any bits.
  const step = FRACTION_BITS / 2;
  let shift = FRACTION_BITS;
  while (!Number.isInteger(value)) {
    value *= 2 ** step;
    shift -= step;
  }
  return (BigInt(value) << BigInt(shift)) * TICKS_PER_MIN_VALUE;
}

function centerNumber(center) {
  // Round once to the nearest Number, breaking halfway ties toward even.
  // Keep 53 significant bits with a minimum spacing of Number.MIN_VALUE.
  const magnitude = center < 0n ? -center : center;
  const bits = (magnitude / TICKS_PER_MIN_VALUE).toString(2).length;
  const shift = Math.max(0, bits - 53);
  const spacing = TICKS_PER_MIN_VALUE << BigInt(shift);
  let significand = magnitude / spacing;
  const twiceRemainder = 2n * (magnitude % spacing);
  if (twiceRemainder > spacing || (twiceRemainder === spacing && significand % 2n === 1n)) {
    significand++;
  }
  const rounded = Number(significand) * 2 ** (shift - FRACTION_BITS);
  return center < 0n ? -rounded : rounded;
}

function axis(origin, size) {
  const start = ticks(origin);
  return { start, end: start + ticks(size) };
}

function positiveBounds(value, label) {
  requireObject(value, label);
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0
    || !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
    throw new TypeError(`${label} must have finite positive dimensions`);
  }
  return { x: axis(x, width), y: axis(y, height) };
}

function gridEdges({ start, end }) {
  const step = (end - start) / 3n;
  return [start, start + step, start + 2n * step, end];
}

function cellIndex(position, edges) {
  return position < edges[1] ? 0 : position < edges[2] ? 1 : 2;
}

function clipAxis(box, view) {
  const start = box.start > view.start ? box.start : view.start;
  const end = box.end < view.end ? box.end : view.end;
  if (end <= start) return null;
  return { start, end, center: (start + end) / 2n };
}

function overlaps(start, end, cellStart, cellEnd) {
  return start < cellEnd && end > cellStart;
}

function withdrawn() {
  return {
    summary: "Spatial summary unavailable.",
    regions: REGIONS.map(({ id, label }) => ({ id, label, count: 0 })),
    selectedRegion: null,
    objects: [],
    spanning: [],
  };
}

/**
 * Offline synthetic summary of an already-readable object projection. This
 * helper does not establish or renew read authority; call it only with the
 * current authorized view and pass readAccess:false immediately on withdrawal.
 * It describes locations using text and has no focus, viewport, or export side
 * effects.
 *
 * Clipping and cell comparisons use the exact values of the supplied scene
 * coordinates. Zero-area edge contact is omitted. Each object counts once in
 * the cell containing its clipped center, while spanning separately lists
 * every cell it overlaps. Internal grid-line ties go right or below. Outer
 * maximum edges belong to the last column/row. Selected items sort by the
 * returned center coordinates (rounded once), top to bottom, then left to
 * right, then by ID in UTF-16 code unit order.
 */
export function summarizeAccessibleGrid({ viewport, objects, region, readAccess } = {}) {
  if (readAccess !== true) return withdrawn();
  const view = positiveBounds(viewport, "viewport");
  if (!Array.isArray(objects)) throw new TypeError("objects must be an array");
  if (region !== undefined && !REGIONS.some(({ id }) => id === region)) {
    throw new TypeError("region must be a labelled grid region");
  }

  // Share exact cuts between center assignment and overlap checks.
  const xEdges = gridEdges(view.x);
  const yEdges = gridEdges(view.y);
  const counts = Object.fromEntries(REGIONS.map(({ id }) => [id, 0]));
  const seen = new Set();
  const placements = [];
  for (const raw of objects) {
    requireObject(raw, "projected object");
    if (raw.readable !== true) continue;
    if (typeof raw.id !== "string" || raw.id.length === 0 || seen.has(raw.id)) {
      throw new TypeError("readable object IDs must be nonempty and unique");
    }
    seen.add(raw.id);
    const box = positiveBounds(raw.bounds, "object bounds");
    const x = clipAxis(box.x, view.x);
    const y = clipAxis(box.y, view.y);
    if (!x || !y) continue;

    const center = { x: x.center, y: y.center };
    const home = REGIONS[cellIndex(center.y, yEdges) * 3 + cellIndex(center.x, xEdges)];
    counts[home.id]++;
    const covered = [];
    for (const [index, cell] of REGIONS.entries()) {
      const column = index % 3;
      const row = Math.floor(index / 3);
      if (overlaps(x.start, x.end, xEdges[column], xEdges[column + 1])
        && overlaps(y.start, y.end, yEdges[row], yEdges[row + 1])) {
        covered.push(cell.id);
      }
    }
    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label : "Object";
    placements.push({ id: raw.id, label, center, home: home.id, covered });
  }

  const regionCounts = REGIONS.map(({ id, label }) => ({ id, label, count: counts[id] }));
  const total = placements.length;
  const countSummary = total === 0
    ? `No readable objects are visible. ${regionCounts.map(({ label, count }) => `${label}: ${count}`).join("; ")}.`
    : `${total} readable ${total === 1 ? "object is" : "objects are"} visible. ${regionCounts.map(({ label, count }) => `${label}: ${count}`).join("; ")}.`;
  const selected = regionCounts.find(({ id }) => id === region) ?? null;
  const selectedObjects = region === undefined ? [] : placements
    .filter(({ home }) => home === region)
    .map(({ id, label, center }) => ({
      id, label, center: { x: centerNumber(center.x), y: centerNumber(center.y) },
    }))
    .sort((a, b) => a.center.y - b.center.y || a.center.x - b.center.x
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const spanning = placements.filter(({ covered }) => covered.length > 1)
    .map(({ id, label, covered }) => ({ id, label, regions: covered }));
  const selectedText = selected === null ? "" : selectedObjects.length === 0
    ? ` No readable objects are centered in ${selected.label}.`
    : ` Objects centered in ${selected.label} are ordered top to bottom, then left to right. Objects at the same position use stable ID order. ${selectedObjects.map(({ label }) => label).join("; ")}.`;
  const spanningText = spanning.length === 0 ? "" : ` ${spanning.length} ${spanning.length === 1 ? "object spans" : "objects span"} multiple regions; each is counted once by its clipped center.`;

  return {
    summary: `${countSummary}${selectedText}${spanningText}`,
    regions: regionCounts,
    selectedRegion: selected,
    objects: selectedObjects,
    spanning,
  };
}
