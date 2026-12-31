import { nextSpatialObject } from "./spatial-navigation.mjs";

const DIRECTIONS = ["left", "right", "up", "down"];
const MAX_LABEL_CODE_POINTS = 30;
const MAX_DESCRIPTION_LENGTH = 120;
const emptyPreview = () => ({ left: null, right: null, up: null, down: null });

function literalLabel(value) {
  if (typeof value !== "string") return "Untitled item";
  const normalized = value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim();
  if (!normalized) return "Untitled item";

  const characters = Array.from(normalized);
  if (characters.length <= MAX_LABEL_CODE_POINTS) return normalized;
  return `${characters.slice(0, MAX_LABEL_CODE_POINTS - 1).join("")}…`;
}

function destinationDescription(object) {
  const suffix = ` at (${object.x}, ${object.y})`;
  const label = literalLabel(object.label);
  const availableCodeUnits = MAX_DESCRIPTION_LENGTH - suffix.length;
  if (label.length <= availableCodeUnits) return `${label}${suffix}`;

  const characters = Array.from(label);
  let shortened = "";
  for (const character of characters) {
    if (shortened.length + character.length + 1 > availableCodeUnits) break;
    shortened += character;
  }
  return `${shortened.trimEnd()}…${suffix}`;
}

/**
 * Project bounded, identifier-free descriptions for the four spatial moves in
 * one currently authorized outline snapshot. Callers must replace this value
 * when access or the current outline changes; denied or stale snapshots return
 * an empty preview so old descriptions can be cleared.
 *
 * @param {{authorized: boolean, outline: Array<{id: string, label?: string, x: number, y: number, width: number, height: number}>, currentId: string}} snapshot
 * @returns {{left: string|null, right: string|null, up: string|null, down: string|null}}
 */
export function previewSpatialDestinations(snapshot) {
  if (snapshot?.authorized !== true || !Array.isArray(snapshot.outline) || typeof snapshot.currentId !== "string") {
    return emptyPreview();
  }

  const { outline, currentId } = snapshot;
  if (!outline.some((object) => object?.id === currentId)) return emptyPreview();

  const preview = emptyPreview();
  for (const direction of DIRECTIONS) {
    const result = nextSpatialObject(outline, currentId, direction);
    if (result.status === "moved") {
      const destination = outline.find((object) => object.id === result.id);
      if (destination) preview[direction] = destinationDescription(destination);
    }
  }
  return preview;
}
