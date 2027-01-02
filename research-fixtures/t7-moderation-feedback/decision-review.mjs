const identityFields = [
  "guildId", "boardId", "lineageId", "modeEpoch", "requestId", "subjectUserId",
];

function identityOf(request) {
  return Object.fromEntries(identityFields.map((field) => [field, request[field]]));
}

function sameIdentity(left, right) {
  return identityFields.every((field) => left[field] === right[field]);
}

function validRequest(request) {
  return request && identityFields.every((field) => typeof request[field] === "string" && request[field].length > 0)
    && typeof request.subjectName === "string";
}

export function createDecisionReview({ dispatch }) {
  if (typeof dispatch !== "function") throw new TypeError("dispatch must be a function");

  let generation = 0;
  let scope = { guildId: null, boardId: null, lineageId: null };
  let authority = "unavailable";
  let requests = [];
  let selected = null;
  let phase = "idle";
  let message = "";

  const snapshot = () => ({
    guildId: scope.guildId,
    boardId: scope.boardId,
    lineageId: scope.lineageId,
    authority,
    selected: selected ? { ...selected } : null,
    phase,
    message,
    messageRole: "status",
  });

  function cancel(reason = "Review cancelled.") {
    generation += 1;
    selected = null;
    phase = "idle";
    message = reason;
    return true;
  }

  function refreshQueue(next) {
    if (!next || !Array.isArray(next.requests)) throw new TypeError("requests must be an array");
    const previousScope = scope;
    const nextScope = {
      guildId: next.guildId ?? null,
      boardId: next.boardId ?? null,
      lineageId: next.lineageId ?? null,
    };
    const boardChanged = previousScope.boardId !== null && previousScope.boardId !== nextScope.boardId;
    const scopeChanged = identityFields.slice(0, 3).some((field) => previousScope[field] !== null && previousScope[field] !== nextScope[field]);
    const authorityChanged = authority !== "unavailable" && authority !== next.authority;

    scope = nextScope;
    authority = next.authority ?? "unavailable";
    requests = next.requests.filter(validRequest).map((item) => ({ ...item }));

    if (selected && boardChanged) {
      cancel("Review cancelled because the board changed.");
    } else if (selected && (scopeChanged || authorityChanged || authority !== "moderator")) {
      cancel("Review cancelled because authority changed.");
    } else if (selected && !requests.some((item) => sameIdentity(item, selected) && item.eligible === true)) {
      cancel("Review cancelled because the request changed or is no longer eligible.");
    }
    return snapshot();
  }

  function select(request) {
    if (phase === "dispatching" || authority !== "moderator" || !validRequest(request)) return false;
    const current = requests.find((item) => sameIdentity(item, request) && item.eligible === true);
    if (!current || current.guildId !== scope.guildId || current.boardId !== scope.boardId || current.lineageId !== scope.lineageId) return false;
    generation += 1;
    selected = { ...identityOf(current), subjectName: current.subjectName };
    phase = "reviewing";
    message = `Reviewing ${selected.subjectName}'s request. Confirm to send a decision; cancel to leave it pending.`;
    return true;
  }

  async function confirm(decision) {
    if (phase !== "reviewing" || !selected || !["approve", "deny"].includes(decision)) return false;
    const current = requests.find((item) => sameIdentity(item, selected) && item.eligible === true);
    if (authority !== "moderator" || !current || current.guildId !== scope.guildId || current.boardId !== scope.boardId || current.lineageId !== scope.lineageId) {
      cancel("Review cancelled because current eligibility changed. The request remains pending.");
      return false;
    }

    const requestIdentity = identityOf(selected);
    const dispatchGeneration = generation;
    phase = "dispatching";
    message = "Sending decision. Your authority remains unchanged until the server confirms the result.";
    try {
      const response = await dispatch({ ...requestIdentity, decision });
      if (generation !== dispatchGeneration || !selected || !sameIdentity(selected, requestIdentity)) return false;
      if (!response || response.outcome !== "confirmed") {
        phase = "reviewing";
        message = "Decision was not confirmed. Your authority has not changed.";
        return false;
      }
      selected = null;
      phase = "idle";
      message = `Decision confirmed for ${current.subjectName}.`;
      return true;
    } catch {
      if (generation !== dispatchGeneration || !selected || !sameIdentity(selected, requestIdentity)) return false;
      phase = "reviewing";
      message = "Decision was not confirmed. Your authority has not changed.";
      return false;
    }
  }

  function handleKeydown(event) {
    if (event?.key !== "Escape" || phase !== "reviewing") return false;
    event.preventDefault?.();
    cancel();
    return true;
  }

  return { snapshot, refreshQueue, select, confirm, cancel, handleKeydown };
}
