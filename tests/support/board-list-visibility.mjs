const READ = "read";
const NOT_FOUND = "NOT_FOUND";
const DEPENDENCY_UNAVAILABLE = "DEPENDENCY_UNAVAILABLE";

export class BoardVisibilityError extends Error {
  constructor(code) {
    super(code);
    this.name = "BoardVisibilityError";
    this.code = code;
  }
}

const reject = (code) => {
  throw new BoardVisibilityError(code);
};

const sortedBoardKeys = (boards) => boards.map((board) => `${board.guildId}:${board.id}`).sort();

export function createBoardListVisibilityFixture() {
  const guilds = Object.freeze({ primary: "guild-alpha", secondary: "guild-beta" });
  const actors = Object.freeze({ viewer: "user-viewer", moderator: "user-moderator" });
  const boards = [
    { guildId: guilds.primary, id: "board-shared", name: "Alpha readable" },
    { guildId: guilds.primary, id: "board-hidden", name: "Alpha hidden" },
    { guildId: guilds.primary, id: "board-moderator", name: "Alpha moderator" },
    { guildId: guilds.secondary, id: "board-shared", name: "Beta readable" },
  ];
  const grants = [
    { guildId: guilds.primary, actorId: actors.viewer, boardId: "board-shared", action: READ },
    { guildId: guilds.primary, actorId: actors.viewer, boardId: "board-moderator", action: READ },
    { guildId: guilds.primary, actorId: actors.moderator, boardId: "board-shared", action: READ },
    { guildId: guilds.primary, actorId: actors.moderator, boardId: "board-hidden", action: READ },
    {
      guildId: guilds.primary,
      actorId: actors.moderator,
      boardId: "board-moderator",
      action: READ,
    },
    { guildId: guilds.secondary, actorId: actors.viewer, boardId: "board-shared", action: READ },
  ];
  const channelDefaults = new Map([
    ["channel-hidden-default", { guildId: guilds.primary, boardId: "board-hidden" }],
    ["channel-readable-default", { guildId: guilds.primary, boardId: "board-shared" }],
  ]);
  return { guilds, actors, boards, grants, channelDefaults };
}

// Expected visibility is derived only from the fixture's explicit read grants.
export function expectedVisibleBoardIds(fixture, { guildId, actorId }) {
  const granted = new Set(
    fixture.grants
      .filter(
        (grant) => grant.guildId === guildId && grant.actorId === actorId && grant.action === READ,
      )
      .map((grant) => grant.boardId),
  );
  return fixture.boards
    .filter((board) => board.guildId === guildId && granted.has(board.id))
    .map((board) => board.id)
    .sort();
}

// Minimal in-memory adapter used by tests. The acceptance helper below accepts any reader
// implementing these methods, so transport and storage choices remain outside this fixture.
export function createSyntheticBoardReader(fixture, { fault = null } = {}) {
  const calls = [];
  let unavailable = false;
  const snapshot = () => ({
    boards: fixture.boards.map(({ guildId, id, name }) => ({ guildId, id, name })),
    defaults: [...fixture.channelDefaults.entries()].map(([channelId, value]) => ({
      channelId,
      guildId: value.guildId,
      boardId: value.boardId,
    })),
  });
  const requireEvidence = () => {
    if (unavailable) reject(DEPENDENCY_UNAVAILABLE);
  };
  return Object.freeze({
    async listBoards(scope) {
      calls.push("listBoards");
      requireEvidence();
      const readable = new Set(expectedVisibleBoardIds(fixture, scope));
      const rows = fixture.boards.filter(
        (board) => board.guildId === scope.guildId && readable.has(board.id),
      );
      if (fault === "omit") return rows.slice(1);
      if (fault === "duplicate") return [...rows, ...rows.slice(0, 1)];
      if (fault === "leak")
        return fixture.boards.filter((board) => board.guildId === scope.guildId);
      if (fault === "cross-guild-substitution") {
        return rows.map((board) =>
          board.id === "board-shared"
            ? fixture.boards.find(
                (candidate) => candidate.id === board.id && candidate.guildId !== scope.guildId,
              )
            : { ...board },
        );
      }
      return rows.map((board) => ({ ...board }));
    },
    async selectBoard(scope, boardId) {
      calls.push("selectBoard");
      requireEvidence();
      const visible = expectedVisibleBoardIds(fixture, scope).includes(boardId);
      const board = fixture.boards.find(
        (item) => item.guildId === scope.guildId && item.id === boardId,
      );
      if (!visible || !board) {
        if (fault === "rename-on-denial" && board) board.name = "Changed hidden name";
        reject(NOT_FOUND);
      }
      return { ...board };
    },
    async resolveChannelDefault(scope, channelId) {
      calls.push("resolveChannelDefault");
      requireEvidence();
      const target = fixture.channelDefaults.get(channelId);
      if (
        fault === "move-default-on-denial" &&
        target?.guildId === scope.guildId &&
        !expectedVisibleBoardIds(fixture, scope).includes(target.boardId)
      ) {
        target.guildId = fixture.guilds.secondary;
        reject(NOT_FOUND);
      }
      if (!target || target.guildId !== scope.guildId) {
        if (fault === "move-default-on-denial" && target) target.guildId = fixture.guilds.secondary;
        reject(NOT_FOUND);
      }
      return this.selectBoard(scope, target.boardId);
    },
    setEvidenceAvailable(value) {
      unavailable = !value;
    },
    observeState: snapshot,
    calls: () => [...calls],
  });
}

function fail(code) {
  throw new BoardVisibilityError(code);
}

function assertSafeFailure(error, expectedCode) {
  if (error?.code !== expectedCode) fail("UNEXPECTED_RESULT");
  const message = String(error.message ?? "");
  if (message !== expectedCode) fail("UNSAFE_DIAGNOSTIC");
}

async function expectFailure(action, expectedCode) {
  try {
    await action();
  } catch (error) {
    assertSafeFailure(error, expectedCode);
    return;
  }
  fail("EXPECTED_DENIAL_MISSING");
}

export async function assertBoardListSelectionVisibility({
  fixture,
  reader,
  guildId = fixture.guilds.primary,
  actorId = fixture.actors.viewer,
  channelId = "channel-hidden-default",
}) {
  const scope = { guildId, actorId };
  const expected = expectedVisibleBoardIds(fixture, scope);
  const rows = await reader.listBoards(scope);
  const actual = sortedBoardKeys(rows);
  if (new Set(actual).size !== actual.length) fail("DUPLICATE_LIST_RESULT");
  const expectedKeys = expected.map((id) => `${guildId}:${id}`).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expectedKeys)) fail("LIST_MEMBERSHIP_MISMATCH");

  const beforeSelections = reader.observeState();
  for (const boardId of expected) {
    const selected = await reader.selectBoard(scope, boardId);
    if (selected?.guildId !== guildId || selected?.id !== boardId) fail("SELECTION_LIST_MISMATCH");
  }
  if (JSON.stringify(beforeSelections) !== JSON.stringify(reader.observeState()))
    fail("SELECTION_SIDE_EFFECT");

  const hiddenBoard = fixture.boards.find(
    (board) => board.guildId === guildId && !expected.includes(board.id),
  );
  const before = reader.observeState();
  if (hiddenBoard) await expectFailure(() => reader.selectBoard(scope, hiddenBoard.id), NOT_FOUND);
  const defaultBefore = reader.observeState();
  const channelDefault = fixture.channelDefaults.get(channelId);
  const defaultBoardId = channelDefault?.boardId;
  if (channelDefault?.guildId === guildId && expected.includes(defaultBoardId)) {
    const selectedDefault = await reader.resolveChannelDefault(scope, channelId);
    if (selectedDefault?.id !== defaultBoardId) fail("DEFAULT_SELECTION_MISMATCH");
  } else {
    await expectFailure(() => reader.resolveChannelDefault(scope, channelId), NOT_FOUND);
  }
  const afterDefault = reader.observeState();
  if (JSON.stringify(before) !== JSON.stringify(defaultBefore)) fail("SELECTION_SIDE_EFFECT");
  if (JSON.stringify(defaultBefore) !== JSON.stringify(afterDefault)) fail("DEFAULT_SIDE_EFFECT");

  return Object.freeze({ visibleBoardIds: expected, listCount: rows.length });
}

export async function assertMembershipChangesApplyBetweenCalls({
  fixture,
  reader,
  guildId,
  actorId,
}) {
  const scope = { guildId, actorId };
  const before = expectedVisibleBoardIds(fixture, scope);
  const first = sortedBoardKeys(await reader.listBoards(scope));
  const beforeKeys = before.map((id) => `${guildId}:${id}`).sort();
  if (JSON.stringify(first) !== JSON.stringify(beforeKeys)) fail("LIST_MEMBERSHIP_MISMATCH");

  const grantIndex = fixture.grants.findIndex(
    (grant) => grant.guildId === guildId && grant.actorId === actorId && grant.action === READ,
  );
  if (grantIndex < 0) fail("FIXTURE_GRANT_MISSING");
  const [grant] = fixture.grants.splice(grantIndex, 1);
  try {
    const after = expectedVisibleBoardIds(fixture, scope);
    const second = sortedBoardKeys(await reader.listBoards(scope));
    const afterKeys = after.map((id) => `${guildId}:${id}`).sort();
    if (JSON.stringify(second) !== JSON.stringify(afterKeys)) fail("STALE_LIST_MEMBERSHIP");
    await expectFailure(() => reader.selectBoard(scope, grant.boardId), NOT_FOUND);
  } finally {
    fixture.grants.splice(grantIndex, 0, grant);
  }
}

export async function assertUnavailableEvidenceFailsClosed({ reader, scope, boardId }) {
  reader.setEvidenceAvailable(false);
  try {
    await expectFailure(() => reader.listBoards(scope), DEPENDENCY_UNAVAILABLE);
    await expectFailure(() => reader.selectBoard(scope, boardId), DEPENDENCY_UNAVAILABLE);
  } finally {
    reader.setEvidenceAvailable(true);
  }
}
