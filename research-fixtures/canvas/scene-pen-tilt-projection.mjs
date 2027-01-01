// Synthetic fixture budget, independent of any device or stored stroke limits.
export const MAX_PEN_SAMPLES = 4096;
const DEGREE = Math.PI / 180;
const UPRIGHT = Math.PI / 2;
const FULL_TURN = 2 * Math.PI;

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function azimuth(angle) {
  const positive = angle < 0 ? angle + FULL_TURN : angle;
  return positive === FULL_TURN || positive === 0 ? 0 : positive;
}

// Signed clockwise change in (-pi, pi]. A missing endpoint breaks continuity.
function turn(from, to) {
  if (from == null || to == null) return null;
  const delta = to - from;
  if (delta > Math.PI) return delta - FULL_TURN;
  if (delta <= -Math.PI) return delta + FULL_TURN;
  return delta;
}

function upright() {
  return { direction: { x: 0, y: 0, z: 1 }, altitudeAngle: UPRIGHT, azimuthAngle: null };
}

function slope(degrees) {
  // Use the complement near horizontal to preserve small differences from 90°.
  if (Math.abs(degrees) <= 45) return Math.tan(degrees * DEGREE);
  return Math.sign(degrees) / Math.tan((90 - Math.abs(degrees)) * DEGREE);
}

function projectVector(x, y, z) {
  const horizontal = Math.hypot(x, y);
  if (horizontal === 0) return upright();
  const length = Math.hypot(horizontal, z);
  return {
    direction: { x: x / length, y: y / length, z: z / length },
    altitudeAngle: Math.atan2(z, horizontal),
    azimuthAngle: azimuth(Math.atan2(y, x)),
  };
}

function fromTilt({ tiltX, tiltY }, issues) {
  if (tiltX === undefined && tiltY === undefined) return null;
  if (!inRange(tiltX, -90, 90) || !inRange(tiltY, -90, 90)) {
    issues.push('invalid-tilt');
    return null;
  }

  // One infinite slope dominates a finite one. Two give signs but no ratio.
  const flatX = Math.abs(tiltX) === 90;
  const flatY = Math.abs(tiltY) === 90;
  if (flatX && flatY) {
    issues.push('ambiguous-tilt');
    return null;
  }
  if (flatX) return projectVector(Math.sign(tiltX), 0, 0);
  if (flatY) return projectVector(0, Math.sign(tiltY), 0);
  return projectVector(slope(tiltX), slope(tiltY), 1);
}

function fromAngles({ altitudeAngle, azimuthAngle }, issues) {
  if (altitudeAngle === undefined && azimuthAngle === undefined) return null;
  const validAzimuth = azimuthAngle === undefined
    ? altitudeAngle === UPRIGHT
    : inRange(azimuthAngle, 0, FULL_TURN);
  if (!inRange(altitudeAngle, 0, UPRIGHT) || !validAzimuth) {
    issues.push('invalid-angles');
    return null;
  }
  if (altitudeAngle === UPRIGHT) return upright();
  const angle = azimuth(azimuthAngle);
  const horizontal = Math.cos(altitudeAngle);
  return {
    direction: {
      x: horizontal * Math.cos(angle),
      y: horizontal * Math.sin(angle),
      z: Math.sin(altitudeAngle),
    },
    altitudeAngle,
    azimuthAngle: angle,
  };
}

function compare(tilt, angles) {
  const a = tilt.direction;
  const b = angles.direction;
  // Half-angle formula remains sensitive near both parallel and opposite vectors.
  const difference = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const sum = Math.hypot(a.x + b.x, a.y + b.y, a.z + b.z);
  return {
    altitudeDelta: angles.altitudeAngle - tilt.altitudeAngle,
    azimuthDelta: turn(tilt.azimuthAngle, angles.azimuthAngle),
    separation: 2 * Math.atan2(difference, sum),
  };
}

/**
 * Project synthetic pen samples in trace order. The unit vector points from
 * tip to barrel, with +x right, +y down and +z away from the surface.
 * Supply tiltX and tiltY together in [-90°, 90°] from +z in the xz and yz
 * planes. For z > 0, x/z = tan(tiltX) and y/z = tan(tiltY).
 * All other angles use radians. altitudeAngle rises from the surface to π/2.
 * azimuthAngle runs clockwise from +x in [0, 2π], with 2π mapped to 0.
 * Only an upright pen can supply altitude alone.
 *
 * Each row keeps pressure in [0, 1] and the two orientations independently.
 * Missing, invalid and ambiguous readings are null. Invalid and ambiguous
 * readings also add an issue. Tilt is ambiguous when both axes reach ±90°.
 * Upright pens have a direction but no azimuth.
 *
 * Turns compare azimuths of the same kind in adjacent samples only. A returned
 * orientation has a null turn on the first sample or if either reading of
 * that kind is missing, invalid, ambiguous or upright.
 *
 * Comparison gives signed differences (angles minus tilt) and unsigned 3D
 * separation, with no acceptance threshold.
 */
export function projectPenTiltTrace(samples) {
  if (!Array.isArray(samples)) throw new TypeError('samples must be an array');
  const count = samples.length;
  if (count > MAX_PEN_SAMPLES) throw new RangeError('too many pen samples');

  const rows = [];
  for (let index = 0; index < count; index++) {
    const sample = samples[index];
    if (sample === null || typeof sample !== 'object' || Array.isArray(sample)) {
      throw new TypeError(`sample ${index} must be a record`);
    }
    const issues = [];
    const pressure = sample.pressure;
    const validPressure = inRange(pressure, 0, 1);
    if (pressure !== undefined && !validPressure) issues.push('invalid-pressure');
    const tilt = fromTilt(sample, issues);
    const angles = fromAngles(sample, issues);
    const previous = rows.at(-1);
    if (tilt) tilt.turn = turn(previous?.tilt?.azimuthAngle, tilt.azimuthAngle);
    if (angles) angles.turn = turn(previous?.angles?.azimuthAngle, angles.azimuthAngle);
    rows.push({
      pressure: validPressure ? pressure : null,
      tilt,
      angles,
      comparison: tilt && angles ? compare(tilt, angles) : null,
      issues,
    });
  }
  return rows;
}
