/**
 * Accessible requester-side model for the synthetic request-to-draw form.
 * Server policy remains authoritative; local submission never implies write access.
 */
export function createAccessibleRequestForm({
  boardRef,
  availability = "available",
  requestRef = null,
  announce = () => {},
} = {}) {
  let currentBoard = boardRef;
  let currentAvailability = availability;
  let currentRequest = requestRef;
  let status = currentAvailability === "available"
    ? (currentRequest ? "waiting" : "ready")
    : "unavailable";
  let activationPending = Boolean(currentRequest);

  const messages = {
    ready: "You can request to draw.",
    local: "Request submitted locally; waiting for confirmation.",
    waiting: "Your request is confirmed and waiting for a moderator.",
    uncertain: "Request delivery is uncertain. Reconnect to check its status.",
    denied: "Your request was denied.",
    withdrawn: "Your request was withdrawn.",
    unavailable: "Request status is unavailable because board access was lost.",
  };

  function transition(next) {
    if (next === status) return;
    status = next;
    announce(messages[next]);
  }

  function snapshot() {
    return {
      boardRef: currentBoard,
      requestRef: currentRequest,
      availability: currentAvailability,
      status,
      canActivate: currentAvailability === "available" && !activationPending,
      pendingControl: { discoverable: true, disabled: activationPending },
      writingAllowed: false,
      announcement: messages[status],
    };
  }

  function activate(kind) {
    if (kind !== "keyboard" && kind !== "pointer") throw new TypeError("Unknown activation");
    if (currentAvailability !== "available" || activationPending) return null;
    activationPending = true;
    transition("local");
    return Object.freeze({ boardRef: currentBoard });
  }

  function observe({ boardRef: responseBoard, requestRef: responseRequest, outcome } = {}) {
    if (currentAvailability !== "available" || responseBoard !== currentBoard || !responseRequest || !activationPending) return false;
    if (currentRequest && responseRequest !== currentRequest) return false;
    currentRequest = responseRequest;
    if (outcome === "waiting") transition("waiting");
    else if (outcome === "uncertain") transition("uncertain");
    else if (outcome === "denied") {
      activationPending = false;
      transition("denied");
    } else if (outcome === "withdrawn") {
      activationPending = false;
      transition("withdrawn");
    } else return false;
    return true;
  }

  function reconnect({ availability: nextAvailability, requestRef: observedRequest = null } = {}) {
    currentAvailability = nextAvailability;
    if (nextAvailability !== "available") {
      transition("unavailable");
      return;
    }
    // No server-confirmed outcome means the existing attempt remains uncertain.
    if (activationPending && !observedRequest) {
      transition("uncertain");
      return;
    }
    if (activationPending && observedRequest && currentRequest && observedRequest === currentRequest) {
      transition("waiting");
      return;
    }
    if (activationPending && observedRequest && !currentRequest) {
      currentRequest = observedRequest;
      transition("waiting");
      return;
    }
    transition(currentRequest ? "waiting" : "ready");
  }

  function withdraw({ boardRef: targetBoard, requestRef: targetRequest } = {}) {
    if (targetBoard !== currentBoard || !targetRequest || targetRequest !== currentRequest || !activationPending) return false;
    if (currentAvailability !== "available") return false;
    activationPending = false;
    transition("withdrawn");
    return true;
  }

  function changeContext({ boardRef: nextBoard, availability: nextAvailability, requestRef: nextRequest = null } = {}) {
    currentBoard = nextBoard;
    currentAvailability = nextAvailability;
    currentRequest = nextRequest;
    activationPending = Boolean(nextRequest);
    transition(nextAvailability === "available" ? (nextRequest ? "waiting" : "ready") : "unavailable");
  }

  return Object.freeze({ activate, observe, reconnect, withdraw, changeContext, snapshot });
}
