const DEFAULTS = Object.freeze({cellSize: 256, maxCellsPerElement: 64, maxQueryCells: 4096});

/** Build an ephemeral spatial index for validated drawing elements. */
export function createVisibleWorkset(elements, options = {}) {
  const settings = {...DEFAULTS, ...options};
  if (![settings.cellSize, settings.maxCellsPerElement, settings.maxQueryCells].every(Number.isFinite) ||
      settings.cellSize <= 0 || settings.maxCellsPerElement < 1 || settings.maxQueryCells < 1) {
    throw new RangeError('workset limits must be finite and positive');
  }

  const records = new Map();
  const cells = new Map();
  const overflow = new Set();
  const uncertain = new Set();
  let relations = new Map();

  const removeFromIndex = id => {
    const record = records.get(id);
    if (!record) return;
    if (record.cellKeys) {
      for (const key of record.cellKeys) {
        const ids = cells.get(key);
        ids?.delete(id);
        if (ids?.size === 0) cells.delete(key);
      }
    }
    overflow.delete(id);
    uncertain.delete(id);
  };

  const addToIndex = (id, element) => {
    if (element.isDeleted === true) return;
    const bounds = boundsFor(element);
    const record = {element, bounds, cellKeys: null};
    records.set(id, record);
    if (!bounds) {
      uncertain.add(id);
      return;
    }
    const minCol = Math.floor(bounds.minX / settings.cellSize);
    const maxCol = Math.floor(bounds.maxX / settings.cellSize);
    const minRow = Math.floor(bounds.minY / settings.cellSize);
    const maxRow = Math.floor(bounds.maxY / settings.cellSize);
    const cellCount = (maxCol - minCol + 1) * (maxRow - minRow + 1);
    if (!Number.isSafeInteger(cellCount) || cellCount > settings.maxCellsPerElement) {
      overflow.add(id);
      return;
    }
    const keys = [];
    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        const key = `${col},${row}`;
        let ids = cells.get(key);
        if (!ids) cells.set(key, ids = new Set());
        ids.add(id);
        keys.push(key);
      }
    }
    record.cellKeys = keys;
  };

  const order = [];
  const install = element => {
    if (!element || typeof element.id !== 'string' || element.id.length === 0) return;
    removeFromIndex(element.id);
    records.delete(element.id);
    if (element.isDeleted === true) return;
    addToIndex(element.id, element);
  };

  for (const element of elements) {
    if (!element || typeof element.id !== 'string' || element.id.length === 0) continue;
    if (!order.includes(element.id)) order.push(element.id);
    install(element);
  }
  rebuildRelations();

  function rebuildRelations() {
    relations = new Map([...records.keys()].map(id => [id, new Set()]));
    const link = (left, right) => {
      if (records.has(left) && records.has(right)) {
        relations.get(left).add(right);
        relations.get(right).add(left);
      }
    };
    for (const [id, {element}] of records) {
      if (typeof element.containerId === 'string') link(id, element.containerId);
      if (Array.isArray(element.boundElements)) {
        for (const bound of element.boundElements) if (typeof bound?.id === 'string') link(id, bound.id);
      }
    }
  }

  function update({upsert = [], removeIds = []} = {}) {
    for (const id of removeIds) {
      if (typeof id !== 'string') continue;
      removeFromIndex(id);
      records.delete(id);
      const index = order.indexOf(id);
      if (index !== -1) order.splice(index, 1);
    }
    for (const element of upsert) {
      if (!element || typeof element.id !== 'string' || element.id.length === 0) continue;
      if (!order.includes(element.id)) order.push(element.id);
      install(element);
    }
    rebuildRelations();
  }

  function query(viewport) {
    const view = validViewport(viewport);
    const queryIds = new Set([...overflow, ...uncertain]);
    if (!view) {
      for (const id of records.keys()) queryIds.add(id);
    } else {
      const minCol = Math.floor(view.x / settings.cellSize);
      const maxCol = Math.floor((view.x + view.width) / settings.cellSize);
      const minRow = Math.floor(view.y / settings.cellSize);
      const maxRow = Math.floor((view.y + view.height) / settings.cellSize);
      const cellCount = (maxCol - minCol + 1) * (maxRow - minRow + 1);
      if (!Number.isSafeInteger(cellCount) || cellCount > settings.maxQueryCells) {
        for (const id of records.keys()) queryIds.add(id);
      } else {
        for (let col = minCol; col <= maxCol; col++) {
          for (let row = minRow; row <= maxRow; row++) {
            for (const id of cells.get(`${col},${row}`) ?? []) queryIds.add(id);
          }
        }
      }
    }

    const visible = new Set();
    let uncertainCount = 0;
    let testedCount = 0;
    for (const id of queryIds) {
      const record = records.get(id);
      if (!record) continue;
      testedCount++;
      if (!record.bounds || !view || overlaps(record.bounds, view)) {
        visible.add(id);
        if (!record.bounds) uncertainCount++;
      }
    }

    const expanded = new Set(visible);
    const pending = [...visible];
    while (pending.length) {
      const id = pending.pop();
      for (const relatedId of relations.get(id) ?? []) {
        if (!expanded.has(relatedId)) {
          expanded.add(relatedId);
          pending.push(relatedId);
        }
      }
    }

    const ids = order.filter(id => expanded.has(id) && records.has(id));
    return {
      ids,
      elementCount: order.length,
      liveCount: records.size,
      visibleCount: visible.size,
      candidateCount: ids.length,
      relatedCount: ids.length - visible.size,
      uncertainCount,
      testedCount,
      indexCellCount: cells.size,
      overflowCount: overflow.size,
    };
  }

  return {update, query};
}

function validViewport(viewport) {
  if (!viewport || ![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite) ||
      viewport.width < 0 || viewport.height < 0 || !Number.isFinite(viewport.x + viewport.width) ||
      !Number.isFinite(viewport.y + viewport.height)) return null;
  return viewport;
}

function boundsFor(element) {
  const strokeWidth = element.strokeWidth ?? 0;
  if (!Number.isFinite(strokeWidth) || strokeWidth < 0) return null;
  const padding = strokeWidth / 2;
  let points;
  if (element.points !== undefined) {
    if (!Array.isArray(element.points) || element.points.length === 0 ||
        !Number.isFinite(element.x) || !Number.isFinite(element.y)) return null;
    const angle = element.angle ?? 0;
    if (!Number.isFinite(angle) || angle !== 0) return null;
    points = [];
    for (const point of element.points) {
      const px = Array.isArray(point) ? point[0] : point?.x;
      const py = Array.isArray(point) ? point[1] : point?.y;
      if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
      points.push({x: element.x + px, y: element.y + py});
    }
  } else {
    const {x, y, width, height} = element;
    const angle = element.angle ?? 0;
    if (![x, y, width, height, angle].every(Number.isFinite) || width < 0 || height < 0) return null;
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    if (![centerX, centerY].every(Number.isFinite)) return null;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    points = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([px, py]) => {
      const dx = px - centerX;
      const dy = py - centerY;
      return {x: centerX + dx * cosine - dy * sine, y: centerY + dx * sine + dy * cosine};
    });
  }
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  const bounds = {
    minX: Math.min(...xs) - padding,
    minY: Math.min(...ys) - padding,
    maxX: Math.max(...xs) + padding,
    maxY: Math.max(...ys) + padding,
  };
  return Object.values(bounds).every(Number.isFinite) ? bounds : null;
}

function overlaps(bounds, viewport) {
  return bounds.minX <= viewport.x + viewport.width && bounds.maxX >= viewport.x &&
    bounds.minY <= viewport.y + viewport.height && bounds.maxY >= viewport.y;
}
