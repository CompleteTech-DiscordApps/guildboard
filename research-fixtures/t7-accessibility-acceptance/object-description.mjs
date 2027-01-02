const KINDS = new Set(["text", "shape", "path", "image"]);
const TYPE_NAMES = Object.freeze({
  text: "Text object",
  shape: "Shape object",
  path: "Path object",
  image: "Image object",
});

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function emptyProjection() {
  return { name: "", details: [] };
}

function addDetail(details, label, value) {
  if (hasText(value)) details.push({ label, value });
}

/**
 * Project only the public description fields of one currently authorized row.
 * `styleLabel` and `geometryLabel` must already be human-readable labels; this
 * function does not derive spatial values or inspect the canvas object.
 *
 * @param {{row: object, boardId: string, currentBoardId: string, styleLabel?: string, geometryLabel?: string}} request
 * @returns {{name: string, details: Array<{label: string, value: string}>}}
 */
export function projectObjectDescription(request) {
  const { row, boardId, currentBoardId, styleLabel, geometryLabel } = request ?? {};
  if (
    !row || typeof row !== "object" || Array.isArray(row) ||
    row.kind !== "object" || row.visible === false || !KINDS.has(row.objectType) ||
    typeof boardId !== "string" || boardId.length === 0 ||
    typeof currentBoardId !== "string" || currentBoardId !== boardId ||
    row.boardId !== boardId
  ) return emptyProjection();

  const details = [];
  addDetail(details, "Description", row.description);
  addDetail(details, "Decorative label", row.title);
  if (row.objectType === "text") addDetail(details, "Text", row.text);
  addDetail(details, "Style", styleLabel);
  addDetail(details, "Geometry", geometryLabel);

  const name = hasText(row.description)
    ? row.description
    : hasText(row.title)
      ? row.title
      : TYPE_NAMES[row.objectType];

  return { name, details };
}
