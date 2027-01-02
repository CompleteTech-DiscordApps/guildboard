const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_SCENE_SIZE = 10_000;

function readScene(scene) {
  if (!Array.isArray(scene) || scene.length > MAX_SCENE_SIZE) {
    throw new TypeError(`scene must be an array with at most ${MAX_SCENE_SIZE} elements`);
  }

  const ids = new Set();
  return scene.map((element) => {
    if (element === null || typeof element !== 'object'
      || typeof element.id !== 'string' || element.id.length === 0
      || typeof element.type !== 'string'
      || typeof element.isDeleted !== 'boolean'
      || (element.text !== undefined && typeof element.text !== 'string')) {
      throw new TypeError('scene contains an invalid canonical element');
    }
    if (ids.has(element.id)) throw new TypeError('scene contains duplicate element IDs');
    ids.add(element.id);

    return {
      id: element.id,
      type: element.type,
      text: element.text ?? '',
      isDeleted: element.isDeleted,
    };
  });
}

function copyElement(element) {
  return { id: element.id, type: element.type, text: element.text, isDeleted: element.isDeleted };
}

export function createObjectSearch({ boardId, canRead, scene = [], pageSize = DEFAULT_PAGE_SIZE }) {
  if (typeof boardId !== 'string' || boardId.length === 0) throw new TypeError('boardId must be a non-empty string');
  if (typeof canRead !== 'boolean') throw new TypeError('canRead must be a boolean');
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new TypeError('pageSize must be a positive safe integer');

  const boundedPageSize = Math.min(pageSize, MAX_PAGE_SIZE);
  let activeBoardId = boardId;
  let hasReadAccess = canRead;
  let acceptedScene = canRead ? readScene(scene) : [];
  let query = '';
  let matches = [];
  let activeId = null;
  let offset = 0;

  function reset() {
    query = '';
    matches = [];
    activeId = null;
    offset = 0;
  }

  function currentIndex() {
    return matches.findIndex((element) => element.id === activeId);
  }

  function makePage(pageOffset = offset) {
    const total = matches.length;
    const lastOffset = total === 0 ? 0 : Math.floor((total - 1) / boundedPageSize) * boundedPageSize;
    const safeOffset = Math.min(Math.max(0, pageOffset), lastOffset);
    const items = matches.slice(safeOffset, safeOffset + boundedPageSize).map(copyElement);
    const start = total === 0 ? 0 : safeOffset + 1;
    const end = total === 0 ? 0 : safeOffset + items.length;
    return {
      items,
      total,
      pageSize: boundedPageSize,
      offset: safeOffset,
      start,
      end,
      hasPrevious: safeOffset > 0,
      hasNext: end < total,
      activeId,
    };
  }

  function setActiveIndex(index) {
    if (index < 0 || index >= matches.length) {
      activeId = null;
      offset = 0;
      return null;
    }
    activeId = matches[index].id;
    offset = Math.floor(index / boundedPageSize) * boundedPageSize;
    return copyElement(matches[index]);
  }

  function search(nextQuery) {
    if (typeof nextQuery !== 'string') throw new TypeError('query must be a string');
    if (!hasReadAccess) {
      reset();
      return makePage();
    }

    query = nextQuery;
    const needle = query.toLowerCase();
    matches = needle === '' ? [] : acceptedScene.filter((element) => (
      !element.isDeleted
      && (element.text.toLowerCase().includes(needle) || element.type.toLowerCase().includes(needle))
    ));
    setActiveIndex(0);
    return makePage();
  }

  return {
    search,
    page(pageNumber) {
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 0) throw new TypeError('pageNumber must be a non-negative safe integer');
      const result = makePage(pageNumber * boundedPageSize);
      offset = result.offset;
      if (result.items.length > 0) {
        const index = result.offset;
        activeId = matches[index].id;
      } else {
        activeId = null;
      }
      return makePage(offset);
    },
    next() {
      if (!hasReadAccess || matches.length === 0) return null;
      return setActiveIndex((currentIndex() + 1) % matches.length);
    },
    previous() {
      if (!hasReadAccess || matches.length === 0) return null;
      const current = currentIndex();
      return setActiveIndex((current <= 0 ? matches.length : current) - 1);
    },
    current() {
      if (!hasReadAccess) return null;
      const index = currentIndex();
      return index < 0 ? null : copyElement(matches[index]);
    },
    snapshot() {
      return hasReadAccess ? makePage() : makePage();
    },
    updateScene(nextScene) {
      const validated = readScene(nextScene);
      if (!hasReadAccess) return makePage();

      const oldIndex = currentIndex();
      const priorActiveId = activeId;
      acceptedScene = validated;
      if (query === '') return makePage();
      const needle = query.toLowerCase();
      matches = acceptedScene.filter((element) => (
        !element.isDeleted
        && (element.text.toLowerCase().includes(needle) || element.type.toLowerCase().includes(needle))
      ));
      const preservedIndex = matches.findIndex((element) => element.id === priorActiveId);
      setActiveIndex(preservedIndex >= 0 ? preservedIndex : Math.min(Math.max(oldIndex, 0), matches.length - 1));
      return makePage();
    },
    setAccess(canRead, nextScene = []) {
      if (typeof canRead !== 'boolean') throw new TypeError('canRead must be a boolean');
      const validated = canRead ? readScene(nextScene) : [];
      hasReadAccess = canRead;
      acceptedScene = validated;
      if (!canRead) reset();
      return makePage();
    },
    setBoard(nextBoardId, nextScene = []) {
      if (typeof nextBoardId !== 'string' || nextBoardId.length === 0) throw new TypeError('boardId must be a non-empty string');
      const validated = hasReadAccess ? readScene(nextScene) : [];
      if (nextBoardId !== activeBoardId) reset();
      activeBoardId = nextBoardId;
      acceptedScene = validated;
      return makePage();
    },
  };
}
