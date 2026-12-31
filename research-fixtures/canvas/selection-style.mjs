const STYLE_FIELDS = new Set(['strokeColor', 'backgroundColor', 'opacity', 'strokeWidth']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function validateStyleField(property, value) {
  if (property === 'strokeColor') return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
  if (property === 'backgroundColor') {
    return value === 'transparent' || (typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value));
  }
  if (property === 'opacity') return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  if (property === 'strokeWidth') return typeof value === 'number' && Number.isFinite(value) && value >= 0.1 && value <= 100;
  return false;
}

function validateScene(scene) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  const byId = new Map();
  for (const element of scene) {
    if (!element || typeof element !== 'object' || Array.isArray(element) || typeof element.id !== 'string') {
      throw new TypeError('scene elements must have string IDs');
    }
    if (byId.has(element.id)) throw new TypeError('scene IDs must be unique');
    for (const property of STYLE_FIELDS) {
      if (!own(element, property) || !validateStyleField(property, element[property])) {
        throw new TypeError(`scene has invalid ${property}`);
      }
    }
    byId.set(element.id, element);
  }
  return byId;
}

function normalizeSelection(selectedIds) {
  if (!Array.isArray(selectedIds) || selectedIds.some((id) => typeof id !== 'string')) {
    throw new TypeError('selectedIds must be an array of strings');
  }
  return [...new Set(selectedIds)];
}

function resolveLive(sceneById, selectedIds) {
  const live = [];
  for (const id of selectedIds) {
    const element = sceneById.get(id);
    if (!element || element.isDeleted) throw new RangeError(`selection member is missing or deleted: ${id}`);
    live.push(element);
  }
  return live;
}

/** Return the common canonical value for one supported style field. */
export function inspectSelectionStyle(scene, selectedIds, property) {
  if (!STYLE_FIELDS.has(property)) throw new TypeError('unsupported style property');
  const ids = normalizeSelection(selectedIds);
  if (ids.length === 0) return { status: 'empty', value: null };
  const live = resolveLive(validateScene(scene), ids);
  const first = live[0][property];
  return live.every((element) => element[property] === first)
    ? { status: 'shared', value: first }
    : { status: 'mixed', value: null };
}

/** Preview one atomic style-field update without mutating the supplied scene. */
export function previewSelectionStyle(scene, selectedIds, property, value) {
  if (!STYLE_FIELDS.has(property)) throw new TypeError('unsupported style property');
  if (!validateStyleField(property, value)) throw new TypeError(`invalid ${property}`);
  const ids = normalizeSelection(selectedIds);
  const sceneById = validateScene(scene);
  const live = resolveLive(sceneById, ids);
  const changed = new Set(live.filter((element) => element[property] !== value).map((element) => element.id));
  return {
    scene: scene.map((element) => changed.has(element.id) ? { ...element, [property]: value } : element),
    changedIds: ids.filter((id) => changed.has(id)),
  };
}
