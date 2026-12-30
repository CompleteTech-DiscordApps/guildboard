const MAX_COORDINATE = Number.MAX_SAFE_INTEGER;
const CONTRACT_COORDINATE = 1_000_000;

function fail(message) {
  throw new TypeError(message);
}

function checkedNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE) {
    fail(`${label} must be a finite, representable coordinate`);
  }
  return value;
}

function checkedContractCoordinate(value, label, minimum, maximum) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(`${label} must be within the element contract coordinate limit`);
  }
  return value;
}

function elementBounds(element) {
  const {x, y, width, height, angle = 0} = element;
  for (const [value, label] of [[x, 'x'], [y, 'y'], [width, 'width'], [height, 'height'], [angle, 'angle']]) {
    checkedNumber(value, label);
  }
  checkedContractCoordinate(x, 'x', -CONTRACT_COORDINATE, CONTRACT_COORDINATE);
  checkedContractCoordinate(y, 'y', -CONTRACT_COORDINATE, CONTRACT_COORDINATE);
  checkedContractCoordinate(width, 'width', 0, CONTRACT_COORDINATE);
  checkedContractCoordinate(height, 'height', 0, CONTRACT_COORDINATE);
  if (width < 0 || height < 0) fail('width and height must not be negative');

  const cosine = Math.abs(Math.cos(angle));
  const sine = Math.abs(Math.sin(angle));
  let extentX, extentY;
  if (element.type === 'rectangle' || element.type === 'text') {
    extentX = cosine * width + sine * height;
    extentY = sine * width + cosine * height;
  } else if (element.type === 'ellipse') {
    extentX = Math.hypot(cosine * width, sine * height);
    extentY = Math.hypot(sine * width, cosine * height);
  } else if (element.type === 'diamond') {
    extentX = Math.max(cosine * width, sine * height);
    extentY = Math.max(sine * width, cosine * height);
  } else {
    fail('unsupported element geometry');
  }
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const left = centerX - extentX / 2;
  const right = centerX + extentX / 2;
  const top = centerY - extentY / 2;
  const bottom = centerY + extentY / 2;
  for (const [value, label] of [[left, 'left extent'], [right, 'right extent'], [top, 'top extent'], [bottom, 'bottom extent']]) {
    checkedNumber(value, label);
  }
  return {left, right, top, bottom};
}

function validateUnits(scene, units) {
  if (!Array.isArray(scene) || !Array.isArray(units) || units.length < 2) {
    fail('scene and at least two selection units are required');
  }

  const byId = new Map();
  const seenIds = new Set();
  for (const element of scene) {
    if (!element || typeof element.id !== 'string' || element.id.length === 0 || seenIds.has(element.id)) {
      fail('scene identities must be present and unique');
    }
    seenIds.add(element.id);
    if (element.isDeleted !== true) byId.set(element.id, element);
  }

  const unitById = new Map();
  const liveUnits = [];
  for (const unit of units) {
    if (!Array.isArray(unit) || unit.length === 0) fail('each selection unit must contain identities');
    const members = [];
    for (const id of unit) {
      if (typeof id !== 'string' || id.length === 0) fail('selection identities must be nonempty strings');
      if (unitById.has(id)) fail('selection units must not overlap or repeat identities');
      const element = byId.get(id);
      if (!element) fail(`selection identity is not present in the live scene: ${id}`);
      unitById.set(id, unit);
      members.push(element);
    }
    liveUnits.push(members);
  }

  // Validate that caller supplied each complete group and sticky-note pair.
  const groupMembers = new Map();
  for (const element of byId.values()) {
    if (!Array.isArray(element.groupIds)) fail('groupIds must be an array');
    for (const groupId of element.groupIds) {
      if (typeof groupId !== 'string' || groupId.length === 0) fail('group identities must be nonempty strings');
      const members = groupMembers.get(groupId) ?? new Set();
      members.add(element.id);
      groupMembers.set(groupId, members);
    }
  }
  for (const [groupId, ids] of groupMembers) {
    const selected = [...ids].filter(id => unitById.has(id));
    if (selected.length > 0 && selected.length !== ids.size) fail(`selection contains a partial group: ${groupId}`);
    if (selected.length > 1 && selected.some(id => unitById.get(id) !== unitById.get(selected[0]))) {
      fail(`group members must be in one selection unit: ${groupId}`);
    }
  }

  for (const element of byId.values()) {
    if (element.boundTextId !== null && element.boundTextId !== undefined) {
      const text = byId.get(element.boundTextId);
      if (!text || text.containerId !== element.id) fail('bound text dependency is incomplete');
      if ((unitById.has(element.id) || unitById.has(text.id)) &&
          (!unitById.has(element.id) || !unitById.has(text.id) || unitById.get(element.id) !== unitById.get(text.id))) {
        fail('container and bound text must be in one complete selection unit');
      }
    }
    if (element.containerId !== null && element.containerId !== undefined) {
      const container = byId.get(element.containerId);
      if (!container || container.boundTextId !== element.id) fail('container dependency is incomplete');
    }
  }

  return {byId, liveUnits};
}

/** Return local translations for complete selected units; never mutate the scene. */
export function previewAlignment(scene, units, axis, alignment) {
  if (axis !== 'x' && axis !== 'y') fail('axis must be x or y');
  if (!['start', 'center', 'end'].includes(alignment)) fail('alignment must be start, center or end');
  const {liveUnits} = validateUnits(scene, units);
  const bounds = liveUnits.map(members => {
    const boxes = members.map(elementBounds);
    return {
      left: Math.min(...boxes.map(box => box.left)),
      right: Math.max(...boxes.map(box => box.right)),
      top: Math.min(...boxes.map(box => box.top)),
      bottom: Math.max(...boxes.map(box => box.bottom)),
    };
  });
  const startKey = axis === 'x' ? 'left' : 'top';
  const endKey = axis === 'x' ? 'right' : 'bottom';
  // The first complete unit is the caller's stable reference. This keeps a
  // second preview idempotent even when the selected extents are asymmetric.
  const reference = bounds[0];
  const target = alignment === 'start' ? reference[startKey]
    : alignment === 'end' ? reference[endKey]
      : (reference[startKey] + reference[endKey]) / 2;

  const translations = [];
  for (let index = 0; index < liveUnits.length; index++) {
    const box = bounds[index];
    const current = alignment === 'start' ? box[startKey]
      : alignment === 'end' ? box[endKey]
        : (box[startKey] + box[endKey]) / 2;
    const delta = target - current;
    checkedNumber(delta, 'translation');
    for (const element of liveUnits[index]) {
      const dx = axis === 'x' ? delta : 0;
      const dy = axis === 'y' ? delta : 0;
      elementBounds({...element, x: element.x + dx, y: element.y + dy});
      translations.push({id: element.id, dx, dy});
    }
  }
  return {axis, alignment, translations};
}
