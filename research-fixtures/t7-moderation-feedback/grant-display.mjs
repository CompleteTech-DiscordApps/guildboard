const MINUTE_MS = 60_000;

function remainingLabel(remainingMs) {
  if (remainingMs <= 0) return "Grant expired; refresh required.";
  const minutes = Math.ceil(remainingMs / MINUTE_MS);
  return minutes === 1 ? "About 1 minute remaining." : `About ${minutes} minutes remaining.`;
}

/**
 * Advisory moderation feedback. This helper never authorizes an edit; it only
 * projects confirmed server feedback for one selected board.
 */
export function createGrantDisplay({ clock, refresh, onChange, boardId }) {
  if (!clock || typeof clock.monotonicMs !== "function" ||
      typeof clock.setTimeout !== "function" || typeof clock.clearTimeout !== "function" ||
      typeof clock.isAvailable !== "function") {
    throw new TypeError("A shared test clock is required");
  }
  if (typeof refresh !== "function" || typeof onChange !== "function" ||
      typeof boardId !== "string" || boardId.length === 0) {
    throw new TypeError("Invalid grant display options");
  }

  let selectedBoardId = boardId;
  let grant = null;
  let timer = null;
  let generation = 0;
  let disposed = false;
  let requestOutcome = "idle";
  let feedback = "No current drawing request.";
  let editDisplay = "unavailable";
  let grantFeedback = "No confirmed grant.";

  function snapshot() {
    return Object.freeze({
      boardId: selectedBoardId,
      requestOutcome,
      feedback,
      editDisplay,
      grantFeedback,
      grantId: grant?.id ?? null,
    });
  }

  function publish() {
    if (!disposed) onChange(snapshot());
  }

  function cancelTimer() {
    if (timer !== null) clock.clearTimeout(timer.handle);
    timer = null;
  }

  function makeUncertain(message, shouldRefresh = true) {
    cancelTimer();
    generation++;
    grant = null;
    editDisplay = "unavailable";
    grantFeedback = message;
    if (shouldRefresh) refresh(selectedBoardId);
    publish();
  }

  function scheduleUpdate(expectedGeneration, expectedBoardId) {
    cancelTimer();
    if (!grant || disposed) return;
    const elapsed = clock.monotonicMs() - grant.startedAt;
    const remaining = grant.remainingMs - elapsed;
    if (remaining <= 0) {
      grant = null;
      generation++;
      editDisplay = "unavailable";
      grantFeedback = "Grant expired; refresh requested.";
      refresh(expectedBoardId);
      publish();
      return;
    }
    const untilNextLabel = remaining % MINUTE_MS || MINUTE_MS;
    const delay = Math.min(remaining, untilNextLabel);
    const handle = clock.setTimeout(() => {
      if (disposed || expectedGeneration !== generation || expectedBoardId !== selectedBoardId ||
          !grant || grant.id !== timer?.grantId) return;
      timer = null;
      if (!clock.isAvailable()) {
        makeUncertain("Grant timing unavailable; refresh requested.");
        return;
      }
      const currentRemaining = grant.remainingMs - (clock.monotonicMs() - grant.startedAt);
      if (currentRemaining <= 0) {
        scheduleUpdate(expectedGeneration, expectedBoardId);
        return;
      }
      grantFeedback = remainingLabel(currentRemaining);
      publish();
      scheduleUpdate(expectedGeneration, expectedBoardId);
    }, delay);
    timer = { handle, grantId: grant.id };
  }

  function confirmGrant({ forBoardId, grantId, remainingMs }) {
    if (disposed || forBoardId !== selectedBoardId) return false;
    if (!clock.isAvailable() || typeof grantId !== "string" || grantId.length === 0 ||
        !Number.isSafeInteger(remainingMs) || remainingMs <= 0) {
      makeUncertain("Grant feedback unavailable; refresh requested.");
      return false;
    }
    if (grant?.id === grantId) return false;
    cancelTimer();
    generation++;
    grant = { id: grantId, remainingMs, startedAt: clock.monotonicMs() };
    editDisplay = "available";
    grantFeedback = remainingLabel(remainingMs);
    publish();
    scheduleUpdate(generation, selectedBoardId);
    return true;
  }

  return Object.freeze({
    snapshot,
    requestPending() {
      if (disposed) return;
      requestOutcome = "pending";
      feedback = "Drawing request pending moderator response.";
      publish();
    },
    settleRequest(outcome) {
      if (disposed) return;
      if (!["confirmed", "denied", "withdrawn", "unknown"].includes(outcome)) {
        throw new TypeError("Invalid request outcome");
      }
      requestOutcome = outcome;
      feedback = outcome === "unknown"
        ? "Request outcome unconfirmed; refresh requested."
        : `Drawing request ${outcome}.`;
      if (outcome === "unknown") refresh(selectedBoardId);
      publish();
    },
    confirmGrant,
    renewalPending() {
      if (disposed) return;
      makeUncertain("Grant renewal unconfirmed; refresh requested.");
    },
    confirmWithdrawal({ forBoardId, grantId }) {
      if (disposed || forBoardId !== selectedBoardId) return false;
      if (grant && grant.id !== grantId) return false;
      cancelTimer();
      generation++;
      grant = null;
      editDisplay = "unavailable";
      grantFeedback = "Grant withdrawal confirmed.";
      publish();
      return true;
    },
    timingUncertain() {
      if (disposed) return;
      makeUncertain("Grant timing uncertain; refresh requested.");
    },
    switchBoard(nextBoardId) {
      if (disposed || typeof nextBoardId !== "string" || nextBoardId.length === 0) return;
      cancelTimer();
      generation++;
      selectedBoardId = nextBoardId;
      grant = null;
      requestOutcome = "idle";
      feedback = "No current drawing request.";
      editDisplay = "unavailable";
      grantFeedback = "Board changed; grant feedback refreshed.";
      refresh(selectedBoardId);
      publish();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      cancelTimer();
      grant = null;
    },
  });
}
