import {scenePointAtClientAnchor} from "../canvas/viewport-roundtrip.mjs";

function makeButton(document, label, action) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.setAttribute("aria-label", label);
  element.addEventListener?.("click", action);
  return element;
}

function rectangleBounds(a, b) {
  return {x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y)};
}

/** Local two-corner rectangle proposal. Each corner uses its activation-time viewport. */
export function createPointPlacementFixture(document, {access = "editor"} = {}) {
  if (!document || typeof document.createElement !== "function") throw new TypeError("An injected document is required");
  if (access !== "editor" && access !== "viewer") throw new TypeError("Access must be editor or viewer");
  const root = document.createElement("section");
  root.setAttribute("data-fixture", "point-placement");
  root.setAttribute("aria-label", "Place rectangle");
  const heading = document.createElement("h2");
  heading.textContent = "Place a rectangle";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const preview = document.createElement("output");
  preview.setAttribute("aria-label", "Proposed rectangle bounds");
  let currentAccess = access;
  let step = access === "editor" ? "first" : "unavailable";
  let first = null;
  let second = null;
  let proposal = null;
  let message = access === "editor" ? "Step 1 of 2: choose the first corner." : "Drawing is unavailable in viewer mode.";
  const backButton = makeButton(document, "Go back", back);
  const confirmButton = makeButton(document, "Confirm rectangle", confirm);
  const cancelButton = makeButton(document, "Cancel placement", cancel);
  for (const node of [heading, status, preview, backButton, confirmButton, cancelButton]) root.appendChild(node);

  function render() {
    status.textContent = message;
    preview.textContent = proposal
      ? `Proposed bounds: x ${proposal.x}, y ${proposal.y}, width ${proposal.width}, height ${proposal.height}.`
      : "No rectangle proposal.";
    backButton.disabled = currentAccess !== "editor" || !["second", "review"].includes(step);
    confirmButton.disabled = currentAccess !== "editor" || step !== "review";
    cancelButton.disabled = ["cancelled", "confirmed"].includes(step);
  }

  function getState() {
    return {access: currentAccess, step, first: first && {...first}, second: second && {...second},
      proposal: proposal && {...proposal}, message};
  }

  function activate(observation) {
    if (currentAccess !== "editor" || !["first", "second"].includes(step)) return false;
    let point;
    try { point = scenePointAtClientAnchor(observation); } catch { return false; }
    if (step === "first") {
      first = point;
      step = "second";
      message = "Step 2 of 2: choose the opposite corner. Go back to replace the first corner.";
    } else {
      const next = rectangleBounds(first, point);
      if (next.width === 0 || next.height === 0) {
        message = "That corner makes a zero-area rectangle. Choose another opposite corner.";
        render();
        return false;
      }
      second = point;
      proposal = next;
      step = "review";
      message = "Review the proposed bounds, then confirm or cancel.";
    }
    render();
    return true;
  }

  function back() {
    if (currentAccess !== "editor") return false;
    if (step === "review") {
      second = null;
      proposal = null;
      step = "second";
      message = "Step 2 of 2: choose the opposite corner.";
    } else if (step === "second") {
      first = null;
      step = "first";
      message = "Step 1 of 2: choose the first corner.";
    } else return false;
    render();
    return true;
  }

  function cancel() {
    if (["cancelled", "confirmed"].includes(step)) return false;
    first = null;
    second = null;
    proposal = null;
    step = "cancelled";
    message = "Rectangle placement cancelled.";
    render();
    return true;
  }

  function confirm() {
    if (currentAccess !== "editor" || step !== "review" || !proposal) return null;
    step = "confirmed";
    message = "Rectangle proposal confirmed locally.";
    render();
    return {...proposal};
  }

  function setAccess(nextAccess) {
    if (nextAccess !== "editor" && nextAccess !== "viewer") throw new TypeError("Access must be editor or viewer");
    if (nextAccess === currentAccess) return false;
    currentAccess = nextAccess;
    if (nextAccess === "viewer") {
      first = null;
      second = null;
      proposal = null;
      step = "unavailable";
      message = "Drawing permission is no longer available. The proposal was discarded.";
    } else {
      step = "first";
      message = "Step 1 of 2: choose the first corner.";
    }
    render();
    return true;
  }

  render();
  return {root, activate, back, cancel, confirm, setAccess, getState};
}
