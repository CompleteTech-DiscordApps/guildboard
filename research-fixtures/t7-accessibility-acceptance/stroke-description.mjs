const MAX_POINTS = 10_000;
const MAX_RUNS = 32;
const DIRECTIONS = ["east", "southeast", "south", "southwest", "west", "northwest", "north", "northeast"];

function fail(message) {
  throw new TypeError(message);
}

function validate(points, units, tolerance, runBudget) {
  if (!Array.isArray(points) || points.length === 0 || points.length > MAX_POINTS) {
    fail(`points must contain 1 to ${MAX_POINTS} scene points`);
  }
  if (typeof units !== "string" || !/^[A-Za-z][A-Za-z0-9 -]{0,23}$/.test(units)) {
    fail("units must be an explicit short unit name");
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) fail("tolerance must be a finite nonnegative number");
  if (!Number.isInteger(runBudget) || runBudget < 1 || runBudget > MAX_RUNS) {
    fail(`runBudget must be an integer from 1 to ${MAX_RUNS}`);
  }

  const clean = points.map((point) => {
    if (!point || typeof point !== "object" || Array.isArray(point)
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      fail("each point must have finite x and y coordinates");
    }
    return { x: point.x, y: point.y };
  });
  for (let index = 1; index < clean.length; index += 1) {
    const distance = Math.hypot(clean[index].x - clean[index - 1].x, clean[index].y - clean[index - 1].y);
    if (!Number.isFinite(distance)) fail("point distance is outside the supported numeric range");
  }
  return { points: clean, units };
}

function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function direction(dx, dy) {
  const angle = Math.atan2(dy, dx);
  const index = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return DIRECTIONS[index];
}

function format(value) {
  return Number(value.toFixed(2)).toString();
}

/** Describe a visible freehand outline from scene coordinates without retaining source objects. */
export function describeStroke({ points, units, tolerance = 0, runBudget = 8, visible = true } = {}) {
  if (visible === false) return { visible: false, description: "Stroke details are unavailable." };
  if (visible !== true) fail("visible must be a boolean");

  const input = validate(points, units, tolerance, runBudget);
  const kept = [input.points[0]];
  for (const point of input.points.slice(1)) {
    if (distance(kept.at(-1), point) > tolerance) kept.push(point);
  }

  const start = kept[0];
  const end = kept.at(-1);
  const extent = {
    width: Math.max(...kept.map((point) => point.x)) - Math.min(...kept.map((point) => point.x)),
    height: Math.max(...kept.map((point) => point.y)) - Math.min(...kept.map((point) => point.y)),
  };
  if (!Number.isFinite(extent.width) || !Number.isFinite(extent.height)) {
    fail("stroke extent is outside the supported numeric range");
  }
  const segments = kept.slice(1).map((point, index) => {
    const from = kept[index];
    return { direction: direction(point.x - from.x, point.y - from.y), length: distance(from, point) };
  });
  const merged = [];
  for (const segment of segments) {
    const previous = merged.at(-1);
    if (previous?.direction === segment.direction) previous.length += segment.length;
    else merged.push({ ...segment });
  }
  const length = segments.reduce((sum, segment) => {
    const next = sum + segment.length;
    if (!Number.isFinite(next)) fail("travelled length is outside the supported numeric range");
    return next;
  }, 0);
  const isDot = length === 0;
  const closed = !isDot && distance(start, end) <= tolerance;
  const runs = merged.slice(0, runBudget).map((run) => ({ direction: run.direction, length: Number(format(run.length)) }));
  const omittedRuns = Math.max(0, merged.length - runs.length);
  const pointText = (point) => `(${format(point.x)}, ${format(point.y)})`;

  let description;
  if (isDot) {
    description = `Dot at ${pointText(start)} ${input.units}.`;
  } else {
    const runText = runs.map((run) => `${run.direction} about ${format(run.length)} ${input.units}`).join(", then ");
    description = `${closed ? "Closed stroke" : "Stroke"} from ${pointText(start)} to ${pointText(end)} ${input.units}; extent ${format(extent.width)} by ${format(extent.height)} ${input.units}; travelled about ${format(length)} ${input.units}.`;
    if (runText) description += ` Directional runs: ${runText}.`;
    if (omittedRuns > 0) description += ` ${omittedRuns} additional directional ${omittedRuns === 1 ? "run is" : "runs are"} omitted.`;
  }

  return {
    visible: true,
    kind: isDot ? "dot" : closed ? "closed-stroke" : "stroke",
    start: { ...start },
    end: { ...end },
    extent: { width: Number(format(extent.width)), height: Number(format(extent.height)) },
    travelled: Number(format(length)),
    units: input.units,
    runs,
    omittedRuns,
    description,
  };
}
