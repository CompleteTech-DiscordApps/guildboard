import { activeGrant, decide, generation } from "@guildboard/auth";

const MAX = (1n << 64n) - 1n;
const mappings = [
  { role: "viewer", level: "viewer" },
  { role: "writer", level: "writer" },
  { role: "moderator", level: "moderator" },
  { role: "administrator", level: "administrator" },
];

function board(guild, id, mode = "moderated") {
  return {
    guild,
    board: id,
    lineage: `${id}-lineage`,
    epoch: 1n,
    mode,
    lockdown: false,
    boardGeneration: 0n,
    requests: [],
    grants: [],
    usedRequestIds: [],
    lastRequests: {},
  };
}

export function createLockdownFixture() {
  return {
    guilds: {
      guild: { generation: 0n, lockdown: false },
      control: { generation: 0n, lockdown: false },
    },
    boards: {
      alpha: board("guild", "alpha"),
      beta: board("guild", "beta", "locked"),
      control: board("control", "control"),
    },
  };
}

function scopeFacts(state, scope, boardId, requestedGuildId) {
  const selectedBoard = boardId ? state.boards[boardId] : null;
  const guildId = selectedBoard?.guild ?? requestedGuildId ?? "guild";
  const guild = state.guilds[guildId];
  const boardGeneration = scope === "board" ? selectedBoard.boardGeneration : 0n;
  return {
    guildId,
    board: selectedBoard,
    guild,
    current: generation(guild.generation, boardGeneration, 0n),
    lockdown: guild.lockdown || (scope === "board" && selectedBoard.lockdown),
  };
}

function authorityFacts(state, { actor, scope, boardId, guildId, action, expectedGeneration, now, auditAvailable }) {
  const current = scopeFacts(state, scope, boardId, guildId);
  const roles = actor === "administrator" ? ["administrator"]
    : actor === "moderator" ? ["moderator"]
      : actor === "writer" ? ["writer"] : ["viewer"];
  return {
    action: `lockdown.${action}`,
    scope,
    validation: "ok",
    time: now,
    sessionDeadline: now + 60_000,
    sessionLive: true,
    scopeMatches: true,
    factsKnown: true,
    member: true,
    visible: true,
    roles,
    mappings,
    restrictions: [],
    lockdown: current.lockdown,
    receipt: "absent",
    coverage: true,
    activeLineage: true,
    generationMatches: expectedGeneration === current.current,
    target: "ok",
    targetAllowed: true,
    actionAllowed: true,
    receiptVisible: true,
    restrictionKind: null,
    modeAllowsEdit: true,
    objectEditsAllowed: true,
    state: "ok",
    auditAvailable,
  };
}

/** Apply one authorized state transition to the in-memory model. Persistence and
 * delivery are deliberately outside this fixture. */
export function transitionLockdown(state, command) {
  const { actor, scope, boardId, action, expectedGeneration, now = 1_000, auditAvailable = true } = command;
  if (!(["board", "guild"].includes(scope)) || !(["engage", "lift"].includes(action)))
    return { outcome: "INVALID_MESSAGE", state };
  if (scope === "board" && !state.boards[boardId]) return { outcome: "NOT_FOUND", state };
  const facts = authorityFacts(state, { ...command, now, auditAvailable });
  const outcome = decide(facts);
  if (outcome !== "ALLOW") return { outcome, state };

  const current = scopeFacts(state, scope, boardId, command.guildId);
  if (current.current === null || current.current === MAX)
    return { outcome: "DEPENDENCY_UNAVAILABLE", state };
  const next = structuredClone(state);
  if (scope === "guild") {
    next.guilds[current.guildId].generation += 1n;
    next.guilds[current.guildId].lockdown = action === "engage";
  } else {
    const changed = next.boards[boardId];
    changed.boardGeneration += 1n;
    changed.lockdown = action === "engage";
  }

  const affected = scope === "guild"
    ? Object.values(next.boards).filter((entry) => entry.guild === current.guildId)
    : [next.boards[boardId]];
  for (const changed of affected) {
    if (action === "engage") {
      changed.requests = [];
      changed.grants = changed.grants.map((grant) =>
        grant.state === "active" ? { ...grant, state: "revoked" } : grant,
      );
    }
  }
  return { outcome: "ALLOW", state: next };
}

export function currentGeneration(state, scope, boardId, guildId) {
  return scopeFacts(state, scope, boardId, guildId).current;
}

export function editDecision(state, { actor, boardId, expectedGeneration, now = 1_000 }) {
  const selected = state.boards[boardId];
  const guild = state.guilds[selected.guild];
  const lockdown = guild.lockdown || selected.lockdown;
  const granted = activeGrant({ ...selected, lockdown }, actor, now);
  const writer = actor === "writer";
  const modeAllowsEdit = selected.mode === "open"
    ? writer
    : selected.mode === "moderated" && (actor === "moderator" || granted);
  return decide({
    action: "edit",
    scope: "board",
    validation: "ok",
    time: now,
    sessionDeadline: now + 60_000,
    sessionLive: true,
    scopeMatches: true,
    factsKnown: true,
    member: true,
    visible: true,
    roles: [actor],
    mappings,
    restrictions: [],
    lockdown,
    receipt: "absent",
    coverage: true,
    activeLineage: true,
    generationMatches: expectedGeneration === currentGeneration(state, "board", boardId),
    target: "ok",
    targetAllowed: true,
    actionAllowed: true,
    receiptVisible: true,
    restrictionKind: null,
    modeAllowsEdit,
    objectEditsAllowed: true,
    state: "ok",
    auditAvailable: true,
  });
}

export function readDecision(state, boardId, actor = "viewer", now = 1_000) {
  const selected = state.boards[boardId];
  const guild = state.guilds[selected.guild];
  return decide({
    action: "read",
    scope: "board",
    validation: "ok",
    time: now,
    sessionDeadline: now + 60_000,
    sessionLive: true,
    scopeMatches: true,
    factsKnown: true,
    member: true,
    visible: true,
    roles: [actor],
    mappings,
    restrictions: [],
    lockdown: guild.lockdown || selected.lockdown,
    receipt: "absent",
    coverage: true,
    activeLineage: true,
    generationMatches: true,
    target: "ok",
    targetAllowed: true,
    actionAllowed: true,
    receiptVisible: true,
    restrictionKind: null,
    modeAllowsEdit: true,
    objectEditsAllowed: true,
    state: "ok",
    auditAvailable: true,
  });
}
