const MAX_VIEWS = 8;
const MAX_LANDMARKS = 256;
const MAX_ID_LENGTH = 128;

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  return value;
}

function identity(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) {
    throw new RangeError(`${name} must be a nonempty string of at most ${MAX_ID_LENGTH} characters`);
  }
  return value;
}

function coordinate(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RangeError(`${name} must contain finite x and y coordinates`);
  }
  return {x: finite(value.x, `${name}.x`), y: finite(value.y, `${name}.y`)};
}

function uniqueById(items, name, normalize) {
  if (!Array.isArray(items) || items.length > MAX_LANDMARKS) {
    throw new RangeError(`${name} must be an array of at most ${MAX_LANDMARKS} entries`);
  }
  const result = new Map();
  for (let i = 0; i < items.length; i += 1) {
    const item = normalize(items[i], `${name}[${i}]`);
    if (result.has(item.id)) throw new RangeError(`${name} contains duplicate id ${item.id}`);
    result.set(item.id, item);
  }
  return result;
}

function normalizeView(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RangeError(`${name} must be a view`);
  const id = identity(value.id, `${name}.id`);
  const editorOffset = coordinate(value.editorOffset, `${name}.editorOffset`);
  const viewport = value.viewport;
  if (viewport === null || typeof viewport !== 'object' || Array.isArray(viewport)) {
    throw new RangeError(`${name}.viewport must contain finite scroll and zoom values`);
  }
  const normalizedViewport = {
    scrollX: finite(viewport.scrollX, `${name}.viewport.scrollX`),
    scrollY: finite(viewport.scrollY, `${name}.viewport.scrollY`),
    zoom: finite(viewport.zoom, `${name}.viewport.zoom`),
  };
  if (normalizedViewport.zoom <= 0) throw new RangeError(`${name}.viewport.zoom must be greater than zero`);
  const observations = uniqueById(value.observations, `${name}.observations`, (observation, observationName) => {
    if (observation === null || typeof observation !== 'object' || Array.isArray(observation)) {
      throw new RangeError(`${observationName} must be an observation`);
    }
    if (observation.clipped !== undefined && typeof observation.clipped !== 'boolean') {
      throw new RangeError(`${observationName}.clipped must be a boolean`);
    }
    return {
      id: identity(observation.id, `${observationName}.id`),
      clientPosition: coordinate(observation.clientPosition, `${observationName}.clientPosition`),
      clipped: observation.clipped === true,
    };
  });
  return {id, boardId: value.boardId, revision: value.revision, editorOffset, viewport: normalizedViewport, observations};
}

function project(scene, view) {
  const {editorOffset, viewport} = view;
  return {
    x: editorOffset.x + (scene.x + viewport.scrollX) * viewport.zoom,
    y: editorOffset.y + (scene.y + viewport.scrollY) * viewport.zoom,
  };
}

/** Compare shared scene landmarks through independently observed viewports. */
export function compareSceneMultiViewAgreement({boardId, revision, landmarks, views, tolerance = 0} = {}) {
  boardId = identity(boardId, 'boardId');
  if (!(typeof revision === 'string' && revision.length > 0 && revision.length <= MAX_ID_LENGTH)
      && !(typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0)) {
    throw new RangeError('revision must be a nonempty bounded string or nonnegative safe integer');
  }
  finite(tolerance, 'tolerance');
  if (tolerance < 0) throw new RangeError('tolerance must be nonnegative');
  const shared = uniqueById(landmarks, 'landmarks', (landmark, name) => {
    if (landmark === null || typeof landmark !== 'object' || Array.isArray(landmark)) throw new RangeError(`${name} must be a landmark`);
    return {id: identity(landmark.id, `${name}.id`), scenePosition: coordinate(landmark.scenePosition, `${name}.scenePosition`)};
  });
  if (!Array.isArray(views) || views.length < 2 || views.length > MAX_VIEWS) {
    throw new RangeError(`views must contain between 2 and ${MAX_VIEWS} entries`);
  }
  const viewList = views.map((view, index) => normalizeView(view, `views[${index}]`));
  if (new Set(viewList.map(view => view.id)).size !== viewList.length) throw new RangeError('views contains duplicate id');

  const boardMismatch = viewList.some(view => view.boardId !== undefined && view.boardId !== boardId);
  const revisionMismatch = viewList.some(view => view.revision !== undefined && view.revision !== revision);
  const compatible = !boardMismatch && !revisionMismatch;
  const previews = viewList.map(view => {
    const missing = [];
    const extra = [];
    const clipped = [];
    const displaced = [];
    const checked = [];
    for (const [id, landmark] of shared) {
      const observation = view.observations.get(id);
      if (!observation) missing.push(id);
      else if (observation.clipped) clipped.push(id);
      else {
        const expectedClientPosition = project(landmark.scenePosition, view);
        const dx = observation.clientPosition.x - expectedClientPosition.x;
        const dy = observation.clientPosition.y - expectedClientPosition.y;
        const pixelDistance = finite(Math.hypot(dx, dy), `views.${view.id}.${id}.distance`);
        const entry = {id, expectedClientPosition: {...expectedClientPosition},
          measuredClientPosition: {...observation.clientPosition}, pixelDistance, withinTolerance: pixelDistance <= tolerance};
        checked.push(entry);
        if (!entry.withinTolerance) displaced.push({...entry,
          expectedClientPosition: {...entry.expectedClientPosition}, measuredClientPosition: {...entry.measuredClientPosition}});
      }
    }
    for (const id of view.observations.keys()) if (!shared.has(id)) extra.push(id);
    return {viewId: view.id, missing, extra, clipped, displaced, checked};
  });
  const agreed = compatible && shared.size > 0 && previews.every(view =>
    view.checked.length === shared.size && view.missing.length === 0 && view.extra.length === 0 && view.displaced.length === 0);
  return {boardId, revision, tolerance, compatible,
    reason: boardMismatch ? 'board-mismatch' : revisionMismatch ? 'revision-mismatch' : null, agreed, views: previews};
}
