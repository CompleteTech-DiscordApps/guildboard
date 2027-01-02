const DEFAULT_UNIT = "scene units";
const CENTER_ALIGNMENT_TOLERANCE = 1e-9;

function validateObjects(objects) {
  if (!Array.isArray(objects)) throw new TypeError("objects must be an array");
  const ids = new Set();
  return objects.map((object) => {
    if (!object || typeof object !== "object") throw new TypeError("each object must be a record");
    if (typeof object.id !== "string" || object.id.length === 0) {
      throw new TypeError("each object needs a nonempty string id");
    }
    if (ids.has(object.id)) throw new TypeError(`duplicate object id: ${object.id}`);
    ids.add(object.id);
    if (typeof object.name !== "string" || object.name.trim().length === 0) {
      throw new TypeError(`object ${object.id} needs a nonempty name`);
    }
    const { x, y, width, height } = object.bounds ?? {};
    if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) {
      throw new TypeError(`object ${object.id} needs finite bounds with nonnegative size`);
    }
    return { id: object.id, name: object.name.trim(), bounds: { x, y, width, height } };
  });
}

function objectLabel(object) {
  return `${object.name} [${object.id}]`;
}

function axisRelation(start, size, referenceStart, referenceSize, axis, unit) {
  const end = start + size;
  const referenceEnd = referenceStart + referenceSize;
  const centerDelta = start + size / 2 - (referenceStart + referenceSize / 2);
  const centerDistance = Math.abs(centerDelta);

  if (start >= referenceEnd) {
    const gap = start - referenceEnd;
    const direction = axis === "horizontal" ? "right" : "below";
    return gap === 0
      ? `touching at the ${axis} edge`
      : `${format(gap)} ${unit} ${direction}`;
  }
  if (end <= referenceStart) {
    const gap = referenceStart - end;
    const direction = axis === "horizontal" ? "left" : "above";
    return gap === 0
      ? `touching at the ${axis} edge`
      : `${format(gap)} ${unit} ${direction}`;
  }

  const overlap = Math.min(end, referenceEnd) - Math.max(start, referenceStart);
  if (Math.abs(centerDelta) <= CENTER_ALIGNMENT_TOLERANCE && size === referenceSize) {
    return `aligned (${axis} centers match)`;
  }
  if (Math.abs(centerDelta) <= CENTER_ALIGNMENT_TOLERANCE) {
    return `center-aligned, overlapping by ${format(overlap)} ${unit}`;
  }
  const direction = centerDelta > 0
    ? axis === "horizontal" ? "right" : "below"
    : axis === "horizontal" ? "left" : "above";
  return `overlapping by ${format(overlap)} ${unit}, with center ${format(centerDistance)} ${unit} ${direction}`;
}

function format(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

export function describeRelativeBounds(objects, referenceId, subjectId, unit = DEFAULT_UNIT) {
  const validated = validateObjects(objects);
  if (typeof unit !== "string" || unit.trim().length === 0) {
    throw new TypeError("unit must be a nonempty string");
  }
  const reference = validated.find((object) => object.id === referenceId);
  const subject = validated.find((object) => object.id === subjectId);
  if (!reference) throw new RangeError("reference object is not authorized");
  if (!subject) throw new RangeError("subject object is not authorized");
  if (reference.id === subject.id) throw new RangeError("reference and subject must be different objects");

  const unitLabel = unit.trim();
  const horizontal = axisRelation(
    subject.bounds.x, subject.bounds.width,
    reference.bounds.x, reference.bounds.width,
    "horizontal", unitLabel,
  );
  const vertical = axisRelation(
    subject.bounds.y, subject.bounds.height,
    reference.bounds.y, reference.bounds.height,
    "vertical", unitLabel,
  );
  return `${objectLabel(subject)} is ${horizontal} and ${vertical} relative to ${objectLabel(reference)}.`;
}

export function createCoordinateInspector({ unit = DEFAULT_UNIT } = {}) {
  if (typeof unit !== "string" || unit.trim().length === 0) {
    throw new TypeError("unit must be a nonempty string");
  }
  let objects = [];
  let referenceId = null;

  return {
    setObjects(nextObjects) {
      objects = validateObjects(nextObjects);
      if (referenceId !== null && !objects.some((object) => object.id === referenceId)) {
        referenceId = null;
      }
    },
    setReference(id) {
      if (!objects.some((object) => object.id === id)) {
        referenceId = null;
        return false;
      }
      referenceId = id;
      return true;
    },
    clearReference() {
      referenceId = null;
    },
    describe(subjectId) {
      if (referenceId === null) return null;
      return describeRelativeBounds(objects, referenceId, subjectId, unit);
    },
    get referenceId() {
      return referenceId;
    },
  };
}
