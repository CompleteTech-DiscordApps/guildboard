import { ELEMENT_LIMITS_V1, validateElementV1 } from "@guildboard/contracts/element";

const pathTypes = new Set(["freedraw", "line", "arrow"]);

const failure = (code) => ({ ok: false, code });

/** Build one canonical, local-offset path preview, or return no candidate. */
export function createPathDraft(samples, template, { cancelled = false } = {}) {
  if (cancelled) return failure("CANCELLED");
  if (!Array.isArray(samples) || samples.length < 2) return failure("TOO_FEW_POINTS");
  if (samples.length > ELEMENT_LIMITS_V1.points) return failure("TOO_MANY_POINTS");
  if (!validateElementV1(template) || !pathTypes.has(template.type)) return failure("INVALID_TEMPLATE");

  const copied = [];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < samples.length; i += 1) {
    if (!Object.hasOwn(samples, i)) return failure("INVALID_INPUT");
    const sample = samples[i];
    if (!Array.isArray(sample) || sample.length !== 2 || !Object.hasOwn(sample, 0) || !Object.hasOwn(sample, 1)) {
      return failure("INVALID_INPUT");
    }
    const x = sample[0];
    const y = sample[1];
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      Math.abs(x) > ELEMENT_LIMITS_V1.coordinate ||
      Math.abs(y) > ELEMENT_LIMITS_V1.coordinate
    ) {
      return failure("COORDINATE_OUT_OF_RANGE");
    }
    copied.push([x, y]);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  const width = maxX - minX;
  const height = maxY - minY;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width > ELEMENT_LIMITS_V1.coordinate ||
    height > ELEMENT_LIMITS_V1.coordinate
  ) {
    return failure("COORDINATE_OUT_OF_RANGE");
  }

  const points = copied.map(([x, y]) => [x - minX, y - minY]);
  const element = {
    ...template,
    x: minX,
    y: minY,
    width,
    height,
    angle: 0,
    points,
  };
  if (!validateElementV1(element)) return failure("INVALID_CANDIDATE");
  return { ok: true, element };
}
