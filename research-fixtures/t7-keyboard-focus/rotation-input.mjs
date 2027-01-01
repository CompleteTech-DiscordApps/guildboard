const DEGREE_TO_RADIAN = Math.PI / 180;
const numberPattern = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
const incompletePattern = /^(?:-|\.|-\.)?$/;

function result(session, outcome, extra = {}) {
  return { ...session, outcome, ...extra };
}

function parseDegrees(value) {
  const trimmed = value.trim();
  if (incompletePattern.test(trimmed)) return { validity: "incomplete", degrees: null };
  if (!numberPattern.test(trimmed)) return { validity: "invalid", degrees: null };
  const degrees = Number(trimmed);
  return Number.isFinite(degrees)
    ? { validity: "valid", degrees }
    : { validity: "invalid", degrees: null };
}

function formatDegrees(degrees) {
  const rounded = String(Number(degrees.toPrecision(12)));
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(rounded);
  if (!match) return rounded;

  const [, sign, whole, fraction = "", exponentText] = match;
  const digits = whole + fraction;
  const decimalIndex = whole.length + Number(exponentText);
  if (decimalIndex <= 0) return `${sign}0.${"0".repeat(-decimalIndex)}${digits}`;
  if (decimalIndex >= digits.length) return `${sign}${digits}${"0".repeat(decimalIndex - digits.length)}`;
  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
}

function present(session, value) {
  const parsed = parseDegrees(value);
  return {
    ...session,
    value,
    validity: parsed.validity,
    ariaInvalid: parsed.validity === "invalid",
    description: parsed.validity === "invalid"
      ? "Enter an angle in degrees, such as -45 or 12.5."
      : "",
  };
}

/**
 * Start an isolated keyboard rotation edit for the currently authorized object.
 * Scene angles use radians; the editable value uses degrees. This fixture only
 * produces a detached preview intent and never changes the supplied object.
 */
export function createRotationInput({ object, selectedId, writeAllowed, focusTarget = null } = {}) {
  const session = { objectId: null, baseVersion: null, baseAngle: null, focusTarget };
  if (writeAllowed !== true) return result(session, "write-unavailable");
  if (!object || typeof object !== "object" || typeof object.id !== "string" ||
      object.id.length === 0 || object.id !== selectedId) return result(session, "selection-changed");
  if (!Number.isFinite(object.angle) || !Number.isFinite(object.version)) return result(session, "invalid-object");
  const degrees = object.angle / DEGREE_TO_RADIAN;
  if (!Number.isFinite(degrees)) return result(session, "invalid-object");
  return {
    ...present({
      objectId: object.id,
      baseVersion: object.version,
      baseAngle: object.angle,
      focusTarget,
      outcome: "editing",
    }, formatDegrees(degrees)),
  };
}

/** Keep user text verbatim, including incomplete or invalid pasted input. */
export function editRotationInput(session, value) {
  if (session?.outcome !== "editing" || typeof value !== "string") return result(session ?? {}, "invalid");
  return present(session, value);
}

/** Add a finite degree increment to a currently valid value. */
export function stepRotationInput(session, incrementDegrees) {
  if (!Number.isFinite(incrementDegrees) || incrementDegrees === 0) return result(session ?? {}, "invalid-step");
  if (session?.outcome !== "editing") return result(session ?? {}, "invalid");
  const parsed = parseDegrees(session.value);
  if (parsed.validity !== "valid") return result(session, "invalid");
  const next = parsed.degrees + incrementDegrees;
  if (!Number.isFinite(next)) return result(session, "invalid-step");
  return { ...present(session, formatDegrees(next)), outcome: "editing" };
}

/**
 * Confirm only while the same object, version, angle, and write access remain.
 * The returned intent is detached; applying it is the caller's responsibility.
 */
export function applyRotationInput(session, { selectedId, writeAllowed, object } = {}) {
  if (session?.outcome !== "editing") return result(session ?? {}, "invalid");
  const parsed = parseDegrees(session.value);
  if (parsed.validity !== "valid") return result(session, "invalid", {
    validity: parsed.validity,
    ariaInvalid: parsed.validity === "invalid",
    description: parsed.validity === "invalid"
      ? "Enter an angle in degrees, such as -45 or 12.5."
      : "Enter an angle in degrees to apply.",
  });
  if (writeAllowed !== true) return result(session, "write-unavailable");
  if (selectedId !== session.objectId || !object || object.id !== session.objectId) {
    return result(session, "selection-changed");
  }
  if (object.version !== session.baseVersion || !Object.is(object.angle, session.baseAngle)) {
    return result(session, "external-edit");
  }
  return result(session, "applied", {
    previewIntent: {
      kind: "rotation-preview",
      objectId: session.objectId,
      baseVersion: session.baseVersion,
      angle: parsed.degrees * DEGREE_TO_RADIAN,
    },
    focusTarget: session.focusTarget,
  });
}

/** Cancel the draft and return the caller's focus restoration target. */
export function cancelRotationInput(session) {
  if (session?.outcome !== "editing") return result(session ?? {}, "invalid");
  return result(session, "cancelled", { focusTarget: session.focusTarget });
}
