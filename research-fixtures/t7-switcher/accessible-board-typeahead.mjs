const DEFAULT_BUFFER_LIFETIME_MS = 1000;

const normalize = (value) => value.normalize("NFC").toLowerCase();
const freeze = (state) => Object.freeze(state);

export function createTypeahead({ bufferLifetimeMs = DEFAULT_BUFFER_LIFETIME_MS } = {}) {
  if (!Number.isFinite(bufferLifetimeMs) || bufferLifetimeMs < 0) {
    throw new TypeError("bufferLifetimeMs must be a nonnegative finite number");
  }
  return freeze({
    bufferLifetimeMs,
    buffer: "",
    lastInputAt: null,
    guildId: null,
  });
}

export function resetTypeahead(controller) {
  return freeze({ ...controller, buffer: "", lastInputAt: null, guildId: null });
}

function searchBoards(switcher, query) {
  const needle = normalize(query);
  return switcher.boards
    .map((board, index) => ({ board, index }))
    .filter(({ board }) => normalize(board.name).startsWith(needle));
}

/**
 * Apply one printable key to a separate search controller. The switcher model
 * only changes focusedBoardId; typing never activates or confirms a board.
 */
export function typeaheadKey(controller, switcher, {
  key,
  elapsedMs,
  isComposing = false,
  altKey = false,
  ctrlKey = false,
  metaKey = false,
  shiftKey = false,
} = {}) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new TypeError("elapsedMs must be a nonnegative finite number");
  }

  if (!switcher.isOpen || !switcher.readAvailable) {
    return { controller: resetTypeahead(controller), switcher, handled: false };
  }

  const scopeChanged = controller.guildId !== null && controller.guildId !== switcher.guildId;
  const base = scopeChanged ? resetTypeahead(controller) : controller;
  if (isComposing || altKey || ctrlKey || metaKey || shiftKey || typeof key !== "string" || [...key].length !== 1) {
    return { controller: base, switcher, handled: false };
  }

  const expired = base.lastInputAt === null || elapsedMs - base.lastInputAt >= base.bufferLifetimeMs;
  let buffer = expired ? key : base.buffer + key;

  // Pressing one character repeatedly cycles single-character matches instead
  // of looking for an increasingly long run of that character. Keep the full
  // input buffer so a later different character extends the original query.
  const normalizedCharacters = [...normalize(buffer)];
  const repeatedCharacter = normalizedCharacters.every((character) => character === normalizedCharacters[0]);
  const searchText = repeatedCharacter ? normalizedCharacters[0] : buffer;

  const matches = searchBoards(switcher, searchText);
  if (matches.length === 0 && !expired && !repeatedCharacter) {
    buffer = key;
  }
  const effectiveSearchText = matches.length > 0 ? searchText : buffer;
  const effectiveMatches = matches.length > 0 ? matches : searchBoards(switcher, effectiveSearchText);
  if (effectiveMatches.length === 0) {
    return {
      controller: freeze({ ...base, buffer, lastInputAt: elapsedMs, guildId: switcher.guildId }),
      switcher,
      handled: true,
    };
  }

  const currentIndex = switcher.boards.findIndex((board) => board.id === switcher.focusedBoardId);
  const queryHasMultipleCharacters = [...normalize(effectiveSearchText)].length > 1;
  const next = effectiveMatches.find(({ index }) =>
    queryHasMultipleCharacters ? index >= currentIndex : index > currentIndex,
  ) ?? effectiveMatches[0];
  const focused = freeze({ ...switcher, focusedBoardId: next.board.id });
  return {
    controller: freeze({ ...base, buffer, lastInputAt: elapsedMs, guildId: switcher.guildId }),
    switcher: focused,
    handled: true,
  };
}
