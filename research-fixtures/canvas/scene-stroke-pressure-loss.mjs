const MAX_SAMPLES = 2048;
const MAX_COORDINATE = 1_000_000;
const MAX_BREAKPOINTS = MAX_SAMPLES * 2;

function normalize(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  if (samples.length > MAX_SAMPLES) return 'sample-limit';
  const points = [];
  for (const sample of samples) {
    if (!sample || typeof sample !== 'object' || Array.isArray(sample) ||
        !Number.isFinite(sample.x) || !Number.isFinite(sample.y) ||
        Math.abs(sample.x) > MAX_COORDINATE || Math.abs(sample.y) > MAX_COORDINATE ||
        (Object.hasOwn(sample, 'pressure') &&
          (!Number.isFinite(sample.pressure) || sample.pressure < 0 || sample.pressure > 1))) return null;
    points.push({ x: sample.x, y: sample.y, pressure: sample.pressure,
      hasPressure: Object.hasOwn(sample, 'pressure') });
  }

  const lengths = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const length = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    lengths.push(length);
    total += length;
  }
  if (!Number.isFinite(total)) return null;

  let distance = 0;
  const segments = [];
  const ambiguousChanges = [];
  const missingAtRuns = [];
  for (let i = 0; i < lengths.length; i++) {
    const start = distance / (total || 1);
    distance += lengths[i];
    const end = distance / (total || 1);
    const left = points[i];
    const right = points[i + 1];
    if (lengths[i] === 0) continue;
    if (!(end > start)) return 'arc-length-resolution';
    segments.push({ start, end, p0: left.pressure, p1: right.pressure,
      known: left.hasPressure && right.hasPressure, sampleIndex: i });
  }
  distance = 0;
  for (let start = 0; start < points.length;) {
    let end = start;
    while (end < lengths.length && lengths[end] === 0) end++;
    if (end > start) {
      const location = distance / (total || 1);
      let firstKnown = -1;
      let different = -1;
      let missing = false;
      for (let i = start; i <= end; i++) {
        if (!points[i].hasPressure) missing = true;
        else if (firstKnown === -1) firstKnown = i;
        else if (different === -1 && points[i].pressure !== points[firstKnown].pressure) different = i;
      }
      if (missing) missingAtRuns.push({ start: location, end: location, reason: 'repeated-coordinate-pressure-missing' });
      if (different !== -1) ambiguousChanges.push({ location, sampleIndices: [firstKnown, different],
        pressures: [points[firstKnown].pressure, points[different].pressure] });
    }
    if (end < lengths.length) distance += lengths[end];
    start = end + 1;
  }
  const constantStationaryPressure = total === 0 && points.every(point => point.hasPressure && point.pressure === points[0].pressure);
  return { total, points, segments, ambiguousChanges, missingAtRuns,
    stationaryPressure: constantStationaryPressure ? points[0].pressure : undefined,
    stationaryKnown: constantStationaryPressure };
}

function segmentAt(path, location) {
  return path.segments.find(segment => location >= segment.start && location <= segment.end);
}

function valueAt(segment, location) {
  const fraction = (location - segment.start) / (segment.end - segment.start);
  return segment.p0 + (segment.p1 - segment.p0) * fraction;
}

function hasAmbiguity(path, location) {
  return path.ambiguousChanges.some(change => change.location === location);
}

/**
 * Compare optional [0, 1] pressure samples along each trace's normalized
 * cumulative geometric arc length. Shared breakpoints make every compared
 * difference linear on each interval, so its largest absolute value is at an
 * interval endpoint. Explicit zero is pressure evidence; an absent property
 * is not. Pressure changes between repeated coordinates have no geometric
 * location and are reported as ambiguous. Missing pressure in a repeated
 * coordinate run is reported at that location. Unrepresentable positive
 * arc-length intervals make the comparison incomplete. This bounded fixture does not
 * define an application or persisted stroke format.
 */
export function measureStrokePressureLoss(original, candidate) {
  const a = normalize(original);
  const b = normalize(candidate);
  if (a === 'sample-limit' || b === 'sample-limit') return { status: 'incomplete', reason: 'sample-limit' };
  if (!a || !b) return { status: 'invalid', reason: 'invalid-input' };
  if (a === 'arc-length-resolution' || b === 'arc-length-resolution') {
    return { status: 'incomplete', reason: 'arc-length-resolution' };
  }

  const ambiguousChanges = [
    ...a.ambiguousChanges.map(change => ({ trace: 'original', ...change })),
    ...b.ambiguousChanges.map(change => ({ trace: 'candidate', ...change })),
  ];
  const lackingEvidence = [
    ...a.missingAtRuns.map(item => ({ trace: 'original', ...item })),
    ...b.missingAtRuns.map(item => ({ trace: 'candidate', ...item })),
  ];
  const locations = [...new Set([
    0, 1,
    ...a.segments.flatMap(segment => [segment.start, segment.end]),
    ...b.segments.flatMap(segment => [segment.start, segment.end]),
  ])].sort((left, right) => left - right);
  if (locations.length > MAX_BREAKPOINTS) return { status: 'incomplete', reason: 'breakpoint-limit' };

  let maxDeviation = null;
  let maxLocation = null;
  function observe(location, left, right) {
    if (!Number.isFinite(left) || !Number.isFinite(right)) return;
    const deviation = Math.abs(left - right);
    if (maxDeviation === null || deviation > maxDeviation) {
      maxDeviation = deviation;
      maxLocation = location;
    }
  }

  if (a.total === 0 && b.total === 0) {
    if (a.stationaryKnown && b.stationaryKnown) observe(0, a.stationaryPressure, b.stationaryPressure);
    else lackingEvidence.push({ start: 0, end: 0, reason: 'stationary-pressure-not-uniquely-known' });
  } else {
    for (let i = 0; i < locations.length; i++) {
      const location = locations[i];
      const sa = segmentAt(a, location);
      const sb = segmentAt(b, location);
      if (sa?.known && sb?.known && !hasAmbiguity(a, location) && !hasAmbiguity(b, location)) {
        observe(location, valueAt(sa, location), valueAt(sb, location));
      }
    }
    for (let i = 1; i < locations.length; i++) {
      const start = locations[i - 1];
      const end = locations[i];
      if (start === end) continue;
      const sa = a.segments.find(segment => segment.start <= start && segment.end >= end);
      const sb = b.segments.find(segment => segment.start <= start && segment.end >= end);
      if (!sa?.known || !sb?.known) {
        lackingEvidence.push({ start, end });
        continue;
      }
      observe(start, valueAt(sa, start), valueAt(sb, start));
      observe(end, valueAt(sa, end), valueAt(sb, end));
    }
  }
  return {
    status: lackingEvidence.length || ambiguousChanges.length ? 'incomplete' : 'complete',
    maxDeviation,
    location: maxLocation,
    breakpoints: locations,
    lackingEvidence,
    ambiguousChanges,
  };
}
