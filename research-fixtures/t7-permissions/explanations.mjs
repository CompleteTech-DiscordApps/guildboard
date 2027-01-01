const THEMES = new Set(["light", "dark"]);
const EVIDENCE_STATES = new Set(["fresh", "pending", "unavailable"]);
const EDIT_ACCESS = new Set(["none", "view", "temporary", "edit"]);

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  return value;
}

function evidence(value, label) {
  const facts = object(value, label);
  if (!EVIDENCE_STATES.has(facts.status)) throw new TypeError(`${label}.status is invalid`);
  if (facts.status === "fresh" && label !== "editing"
    && (typeof facts.canView !== "boolean" || typeof facts.canConfigure !== "boolean")) {
    throw new TypeError(`${label} must include server-provided view and configure facts`);
  }
  if (facts.status === "fresh" && label === "editing") {
    if (!EDIT_ACCESS.has(facts.access)) throw new TypeError("editing.access is invalid");
    if (facts.locked !== undefined && typeof facts.locked !== "boolean") {
      throw new TypeError("editing.locked must be a boolean when supplied");
    }
  }
  return facts;
}

function themeValue(theme) {
  if (!THEMES.has(theme)) throw new TypeError("theme must be light or dark");
  return theme;
}

function settingGroup(name, facts) {
  if (facts.status !== "fresh") {
    return {
      accessibleName: name,
      hidden: false,
      state: facts.status,
      reason: facts.status === "pending" ? "Refreshing access information." : "Access information is unavailable.",
      disabled: true,
    };
  }
  if (facts.canView !== true) return { accessibleName: name, hidden: true };
  const result = {
    accessibleName: name,
    hidden: false,
    state: facts.canConfigure === true ? "available" : "view-only",
    disabled: facts.canConfigure !== true,
  };
  if (facts.canConfigure !== true) result.reason = "You can view these settings, but cannot change them.";
  if (facts.value !== undefined) result.value = facts.value;
  return result;
}

function editingDescription(facts) {
  if (facts.status === "pending") return { state: "pending-refresh", disabled: true, reason: "Refreshing editing access." };
  if (facts.status === "unavailable") return { state: "unavailable", disabled: true, reason: "Editing access information is unavailable." };
  if ((facts.access === "edit" || facts.access === "temporary") && facts.locked === true) {
    return { state: "locked", disabled: true, reason: "Editing is locked for this board." };
  }
  if (facts.access === "temporary") {
    return { state: "temporary-access", disabled: false, reason: "You have temporary editing access." };
  }
  if (facts.access === "edit") return { state: "editable", disabled: false, reason: "Editing is available." };
  if (facts.access === "view") return { state: "view-only", disabled: true, reason: "You can view this board, but cannot edit it." };
  return { state: "unavailable", disabled: true, reason: "Editing is unavailable." };
}

export function projectPermissionExplanation({ theme, evidence: rawEvidence }) {
  themeValue(theme);
  const facts = object(rawEvidence, "evidence");
  const guild = settingGroup("Guild settings", evidence(facts.guildSettings, "guildSettings"));
  const board = settingGroup("Board settings", evidence(facts.boardSettings, "boardSettings"));
  const editingFacts = evidence(facts.editing, "editing");
  const editing = editingDescription(editingFacts);
  return {
    theme,
    settings: [guild, board],
    editing: {
      accessibleName: "Editing access",
      ...editing,
      disabledText: editing.disabled ? "Editing disabled" : "Editing enabled",
      colorIndependent: true,
    },
  };
}

export function initialPermissionState(boardId) {
  if (typeof boardId !== "string" || boardId.length === 0) throw new TypeError("boardId is required");
  return { boardId, requestId: null, status: "unavailable", evidence: null };
}

export function beginPermissionRefresh(state, boardId, requestId) {
  object(state, "state");
  if (typeof boardId !== "string" || boardId.length === 0) throw new TypeError("boardId is required");
  if (typeof requestId !== "string" || requestId.length === 0) throw new TypeError("requestId is required");
  return { boardId, requestId, status: "pending", evidence: null };
}

export function acceptPermissionResponse(state, response) {
  object(state, "state");
  object(response, "response");
  if (state.status !== "pending" || typeof state.requestId !== "string" || state.requestId.length === 0
    || response.boardId !== state.boardId || response.requestId !== state.requestId) return state;
  const nextEvidence = object(response.evidence, "response.evidence");
  evidence(nextEvidence.guildSettings, "guildSettings");
  evidence(nextEvidence.boardSettings, "boardSettings");
  evidence(nextEvidence.editing, "editing");
  return { boardId: state.boardId, requestId: state.requestId, status: "fresh", evidence: nextEvidence };
}

export function withdrawPermissionRead(state) {
  object(state, "state");
  return { boardId: state.boardId, requestId: null, status: "unavailable", evidence: null };
}

export function projectPermissionState(state, theme) {
  object(state, "state");
  themeValue(theme);
  if (state.status === "fresh") return projectPermissionExplanation({ theme, evidence: state.evidence });
  const pending = state.status === "pending";
  return {
    theme,
    settings: ["Guild settings", "Board settings"].map((accessibleName) => ({
      accessibleName,
      hidden: false,
      state: pending ? "pending" : "unavailable",
      reason: pending ? "Refreshing access information." : "Access information is unavailable.",
      disabled: true,
    })),
    editing: {
      accessibleName: "Editing access",
      state: pending ? "pending-refresh" : "unavailable",
      reason: pending ? "Refreshing editing access." : "Editing access information is unavailable.",
      disabled: true,
      disabledText: "Editing disabled",
      colorIndependent: true,
    },
  };
}
