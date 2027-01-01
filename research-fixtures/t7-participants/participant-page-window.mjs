const DEFAULT_PAGE_SIZE = 20;
const MIN_PAGE_SIZE = 1;
const MAX_PAGE_SIZE = 100;

/** Create the bounded paging cursor for one authorized participant list. */
export function createParticipantPageWindowState({ pageSize = DEFAULT_PAGE_SIZE } = {}) {
  return { pageSize: clampPageSize(pageSize), startIndex: 0 };
}

/**
 * Project an authorized full-list view into a page. `list` is the result of
 * projectParticipantList from list.mjs, so its labels already account for all
 * participants, including rows outside this page.
 */
export function projectParticipantPageWindow(state, list) {
  const rows = authorizedRows(list);
  const pageSize = clampPageSize(state?.pageSize);
  const startIndex = boundedStartIndex(state?.startIndex, rows.length, pageSize);
  const endIndex = Math.min(rows.length, startIndex + pageSize);
  const visibleRows = rows.slice(startIndex, endIndex).map((row, index) => ({
    ...row,
    positionInSet: startIndex + index + 1,
    setSize: rows.length,
  }));
  const previousTarget = startIndex > 0 ? { startIndex: Math.max(0, startIndex - pageSize) } : null;
  const nextTarget = endIndex < rows.length ? { startIndex: endIndex } : null;

  return {
    pageSize,
    pageIndex: Math.floor(startIndex / pageSize),
    startIndex,
    rows: visibleRows,
    accessibleCount: rows.length,
    hasPreviousPage: previousTarget !== null,
    hasNextPage: nextTarget !== null,
    previousTarget,
    nextTarget,
    focusedIdentity: visibleRows.find((row) => row.focused)?.identity ?? null,
  };
}

/** Change page size, retaining the focused row on the resulting page. */
export function setParticipantPageSize(state, pageSize, list) {
  const nextSize = clampPageSize(pageSize);
  const rows = authorizedRows(list);
  const oldStart = boundedStartIndex(state?.startIndex, rows.length, clampPageSize(state?.pageSize));
  const oldEnd = Math.min(rows.length, oldStart + clampPageSize(state?.pageSize));
  const focusedIndex = rows.findIndex((row) => row.focused);
  const focusWasVisible = focusedIndex >= oldStart && focusedIndex < oldEnd;
  const startIndex = focusWasVisible ? Math.floor(focusedIndex / nextSize) * nextSize : oldStart;
  return { pageSize: nextSize, startIndex: boundedStartIndex(startIndex, rows.length, nextSize) };
}

/** Apply an explicit target returned by projectParticipantPageWindow. */
function goToParticipantPageTarget(state, list, target) {
  const pageSize = clampPageSize(state?.pageSize);
  const rows = authorizedRows(list);
  if (!target || !Number.isInteger(target.startIndex) || target.startIndex < 0) return state;
  const current = projectParticipantPageWindow(state, list);
  const allowed = [current.previousTarget?.startIndex, current.nextTarget?.startIndex];
  if (!allowed.includes(target.startIndex)) return state;
  return { pageSize, startIndex: boundedStartIndex(target.startIndex, rows.length, pageSize) };
}

/** Move one page forward when a next-page target is available. */
export function nextParticipantPage(state, list) {
  return goToParticipantPageTarget(state, list, projectParticipantPageWindow(state, list).nextTarget);
}

/** Move one page backward when a previous-page target is available. */
export function previousParticipantPage(state, list) {
  return goToParticipantPageTarget(state, list, projectParticipantPageWindow(state, list).previousTarget);
}

function authorizedRows(list) {
  return list?.visible === true && Array.isArray(list.rows) ? list.rows : [];
}

function clampPageSize(value) {
  if (!Number.isFinite(value)) return DEFAULT_PAGE_SIZE;
  return Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, Math.floor(value)));
}

function boundedStartIndex(value, count, pageSize) {
  if (count === 0) return 0;
  const lastPageStart = Math.floor((count - 1) / pageSize) * pageSize;
  const requested = Number.isInteger(value) && value >= 0 ? value : 0;
  return Math.min(Math.floor(requested / pageSize) * pageSize, lastPageStart);
}
