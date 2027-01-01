const REGIONS = Object.freeze([
  ["top-left", "Top left"], ["top-center", "Top center"], ["top-right", "Top right"],
  ["middle-left", "Middle left"], ["center", "Center"], ["middle-right", "Middle right"],
  ["bottom-left", "Bottom left"], ["bottom-center", "Bottom center"], ["bottom-right", "Bottom right"],
].map(([id, label]) => Object.freeze({ id, label })));

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value;
}

function positiveBounds(value, label) {
  requireObject(value, label);
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0
    || !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
    throw new TypeError(`${label} must have finite positive dimensions`);
  }
  return { left: x, top: y, right: x + width, bottom: y + height };
}

function regionAt(x, y, view) {
  const column = Math.min(2, Math.floor(((x - view.left) / (view.right - view.left)) * 3));
  const row = Math.min(2, Math.floor(((y - view.top) / (view.bottom - view.top)) * 3));
  return REGIONS[row * 3 + column];
}

function overlaps(a, b, c, d, left, top, right, bottom) {
  return Math.min(c, right) > Math.max(a, left) && Math.min(d, bottom) > Math.max(b, top);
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
 * Geometry uses scene-coordinate rectangles. Objects are clipped to the
 * viewport; zero-area edge contact is omitted. Each object counts once in the
 * cell containing its clipped center, while spanning separately lists every
 * cell it overlaps. Internal grid-line ties go right or below; outer maximum
 * edges belong to the last column/row. Selected-region items sort by clipped
 * center from top to bottom, then left to right, then ID in code-point order.
 */
export function summarizeAccessibleGrid({ viewport, objects, region, readAccess } = {}) {
  if (readAccess !== true) return withdrawn();
  const view = positiveBounds(viewport, "viewport");
  if (!Array.isArray(objects)) throw new TypeError("objects must be an array");
  if (region !== undefined && !REGIONS.some(({ id }) => id === region)) {
    throw new TypeError("region must be a labelled grid region");
  }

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
    const left = Math.max(box.left, view.left);
    const top = Math.max(box.top, view.top);
    const right = Math.min(box.right, view.right);
    const bottom = Math.min(box.bottom, view.bottom);
    if (right <= left || bottom <= top) continue;

    const center = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const home = regionAt(center.x, center.y, view);
    counts[home.id]++;
    const cellWidth = (view.right - view.left) / 3;
    const cellHeight = (view.bottom - view.top) / 3;
    const covered = [];
    for (const cell of REGIONS) {
      const column = REGIONS.indexOf(cell) % 3;
      const row = Math.floor(REGIONS.indexOf(cell) / 3);
      const cellLeft = view.left + column * cellWidth;
      const cellTop = view.top + row * cellHeight;
      const cellRight = column === 2 ? view.right : cellLeft + cellWidth;
      const cellBottom = row === 2 ? view.bottom : cellTop + cellHeight;
      if (overlaps(left, top, right, bottom, cellLeft, cellTop, cellRight, cellBottom)) covered.push(cell.id);
    }
    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label : "Object";
    placements.push({ id: raw.id, label, center, home: home.id, covered });
  }

  const regionCounts = REGIONS.map(({ id, label }) => ({ id, label, count: counts[id] }));
  const total = placements.length;
  const countSummary = total === 0
    ? `No readable objects are visible. ${regionCounts.map(({ label, count }) => `${label}: ${count}`).join("; ")}.`
    : `${total} readable ${total === 1 ? "object" : "objects"} are visible. ${regionCounts.map(({ label, count }) => `${label}: ${count}`).join("; ")}.`;
  const selected = regionCounts.find(({ id }) => id === region) ?? null;
  const selectedObjects = region === undefined ? [] : placements
    .filter(({ home }) => home === region)
    .sort((a, b) => a.center.y - b.center.y || a.center.x - b.center.x
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(({ id, label, center }) => ({ id, label, center }));
  const spanning = placements.filter(({ covered }) => covered.length > 1)
    .map(({ id, label, covered }) => ({ id, label, regions: covered }));
  const selectedText = selected === null ? "" : selectedObjects.length === 0
    ? ` No readable objects are in ${selected.label}.`
    : ` In ${selected.label}, objects are ordered top to bottom, then left to right; objects at the same position use stable ID order: ${selectedObjects.map(({ label }) => label).join("; ")}.`;
  const spanningText = spanning.length === 0 ? "" : ` ${spanning.length} ${spanning.length === 1 ? "object spans" : "objects span"} multiple regions; each is counted once by its clipped center.`;

  return {
    summary: `${countSummary}${selectedText}${spanningText}`,
    regions: regionCounts,
    selectedRegion: selected,
    objects: selectedObjects,
    spanning,
  };
}
