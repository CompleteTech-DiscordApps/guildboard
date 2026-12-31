const finite = value => typeof value === 'number' && Number.isFinite(value);

function readPoint(value, name) {
  if (value === null || typeof value !== 'object' || !finite(value.x) || !finite(value.y)) {
    throw new TypeError(`${name} must have finite x and y coordinates`);
  }
  return {x: value.x, y: value.y};
}

function readCamera(value) {
  if (value === null || typeof value !== 'object' || !finite(value.scrollX) ||
      !finite(value.scrollY) || !finite(value.zoom) || value.zoom <= 0) {
    throw new TypeError('camera must have finite scroll values and a positive finite zoom');
  }
  return {scrollX: value.scrollX, scrollY: value.scrollY, zoom: value.zoom};
}

function readContacts(value) {
  if (!Array.isArray(value)) throw new TypeError('navigation contacts must be an array');
  const ids = new Set();
  const contacts = value.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id.length === 0) {
      throw new TypeError(`navigation contact ${index} must have a nonempty string id`);
    }
    if (ids.has(entry.id)) throw new TypeError('navigation contact ids must be unique');
    ids.add(entry.id);
    const position = readPoint(entry, `navigation contact ${index}`);
    return {id: entry.id, ...position};
  });
  return contacts;
}

const midpoint = (a, b) => ({x: a.x / 2 + b.x / 2, y: a.y / 2 + b.y / 2});
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Pure camera fixture for contacts already classified as navigation input.
 * It accepts no scene and never promotes unclassified contacts into navigation.
 */
export function createScenePinchHandoff({camera, editorOffset} = {}) {
  let currentCamera = readCamera(camera);
  const offset = readPoint(editorOffset, 'editorOffset');
  let mode = 'none';
  let singleId;
  let singleAnchor;
  let pinchIds;
  let pinchAnchor;
  let pinchMidpoint;
  let pinchDistance;
  let pinchZoom;

  const sceneAt = (point, view = currentCamera) => ({
    x: (point.x - offset.x) / view.zoom - view.scrollX,
    y: (point.y - offset.y) / view.zoom - view.scrollY,
  });

  const cameraAt = (anchor, point, zoom) => {
    const next = {
      scrollX: (point.x - offset.x) / zoom - anchor.x,
      scrollY: (point.y - offset.y) / zoom - anchor.y,
      zoom,
    };
    if (!finite(next.scrollX) || !finite(next.scrollY) || !finite(next.zoom) || next.zoom <= 0) {
      throw new RangeError('contact update would produce a nonfinite camera');
    }
    return next;
  };

  const beginSingle = contact => {
    singleId = contact.id;
    singleAnchor = sceneAt(contact);
    mode = 'single';
  };

  const beginPinch = (first, second) => {
    const center = midpoint(first, second);
    const span = distance(first, second);
    if (!finite(center.x) || !finite(center.y) || !finite(span)) {
      throw new RangeError('contacts produce nonfinite pinch geometry');
    }
    pinchIds = [first.id, second.id];
    pinchAnchor = sceneAt(center);
    pinchMidpoint = center;
    pinchDistance = span;
    pinchZoom = currentCamera.zoom;
    mode = 'pinch';
  };

  const update = rawContacts => {
    const contacts = readContacts(rawContacts);
    const byId = new Map(contacts.map(contact => [contact.id, contact]));

    if (mode === 'none') {
      if (contacts.length > 0) beginSingle(contacts[0]);
      if (contacts.length > 1) beginPinch(contacts[0], contacts[1]);
      return {...currentCamera};
    }

    if (mode === 'single') {
      const tracked = byId.get(singleId);
      if (!tracked) {
        mode = 'none';
        singleId = undefined;
        singleAnchor = undefined;
        return {...currentCamera};
      }
      const partner = contacts.find(contact => contact.id !== singleId);
      if (partner) {
        beginPinch(tracked, partner);
        return {...currentCamera};
      }
      const next = cameraAt(singleAnchor, tracked, currentCamera.zoom);
      currentCamera = next;
      return {...currentCamera};
    }

    const first = byId.get(pinchIds[0]);
    const second = byId.get(pinchIds[1]);
    if (!first && !second) {
      mode = 'none';
      pinchIds = undefined;
      return {...currentCamera};
    }
    if (!first || !second) {
      const survivor = first || second;
      beginSingle(survivor);
      return {...currentCamera};
    }

    const center = midpoint(first, second);
    const span = distance(first, second);
    if (!finite(center.x) || !finite(center.y) || !finite(span)) {
      throw new RangeError('contacts produce nonfinite pinch geometry');
    }
    if (pinchDistance === 0 && span > 0) {
      pinchAnchor = sceneAt(center);
      pinchMidpoint = center;
      pinchDistance = span;
      pinchZoom = currentCamera.zoom;
      return {...currentCamera};
    }
    const zoom = pinchDistance === 0 ? pinchZoom : pinchZoom * span / pinchDistance;
    const next = cameraAt(pinchAnchor, center, zoom);
    currentCamera = next;
    pinchMidpoint = center;
    return {...currentCamera};
  };

  const cancel = () => {
    mode = 'none';
    singleId = undefined;
    singleAnchor = undefined;
    pinchIds = undefined;
    pinchAnchor = undefined;
    pinchMidpoint = undefined;
    pinchDistance = undefined;
    pinchZoom = undefined;
    return {...currentCamera};
  };

  return {
    update,
    cancel,
    get camera() { return {...currentCamera}; },
  };
}
