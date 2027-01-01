const DIRECTIONS = [
  ["up", 0, -1],
  ["left", -1, 0],
  ["right", 1, 0],
  ["down", 0, 1],
];

function inRange(value, range) {
  return !range || (value >= range.min && value <= range.max);
}

export function mountSemanticPanPad({
  document,
  container,
  stepX = 10,
  stepY = 10,
  bounds,
  reducedMotion = false,
  onNavigate,
}) {
  if (!document?.createElement || !container?.append || typeof onNavigate !== "function") {
    throw new TypeError("document, container and onNavigate are required");
  }
  if (!Number.isFinite(stepX) || stepX <= 0 || !Number.isFinite(stepY) || stepY <= 0) {
    throw new RangeError("stepX and stepY must be positive finite numbers");
  }

  const group = document.createElement("div");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Viewport navigation");
  const position = document.createElement("output");
  position.setAttribute("aria-live", "polite");
  position.textContent = "Current position unavailable";
  group.append(position);

  let confirmedPosition;
  let active = true;
  const buttons = new Map();
  const handlers = new Map();

  function canMove(dx, dy) {
    if (!confirmedPosition) return false;
    return inRange(confirmedPosition.x + dx, bounds?.x) &&
      inRange(confirmedPosition.y + dy, bounds?.y);
  }

  function canReturnToOrigin() {
    return Boolean(confirmedPosition) &&
      inRange(0, bounds?.x) &&
      inRange(0, bounds?.y);
  }

  function send(dx, dy) {
    if (!active || !canMove(dx, dy)) return;
    onNavigate({ dx, dy, animated: !reducedMotion });
  }

  for (const [name, x, y] of DIRECTIONS) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name[0].toUpperCase() + name.slice(1);
    button.setAttribute("aria-label", `Move viewport ${name}`);
    const handler = () => send(x * stepX, y * stepY);
    button.addEventListener("click", handler);
    group.append(button);
    buttons.set(name, button);
    handlers.set(name, handler);
  }

  const origin = document.createElement("button");
  origin.type = "button";
  origin.textContent = "Return to origin";
  origin.setAttribute("aria-label", "Return viewport to origin");
  const originHandler = () => {
    if (!active || !canReturnToOrigin()) return;
    const dx = -confirmedPosition.x;
    const dy = -confirmedPosition.y;
    if (dx || dy) onNavigate({ dx, dy, animated: !reducedMotion });
  };
  origin.addEventListener("click", originHandler);
  group.append(origin);
  buttons.set("origin", origin);
  handlers.set("origin", originHandler);
  container.append(group);

  function refresh() {
    for (const [name, x, y] of DIRECTIONS) {
      buttons.get(name).disabled = !canMove(x * stepX, y * stepY);
    }
    buttons.get("origin").disabled = !canReturnToOrigin() ||
      (confirmedPosition.x === 0 && confirmedPosition.y === 0);
  }

  function updatePosition(next) {
    if (!active) return;
    if (!next || !Number.isFinite(next.x) || !Number.isFinite(next.y)) {
      throw new TypeError("position must contain finite x and y values");
    }
    confirmedPosition = { x: next.x, y: next.y };
    position.textContent = `Current position: ${next.x}, ${next.y}`;
    refresh();
  }

  refresh();
  return {
    element: group,
    updatePosition,
    destroy() {
      if (!active) return;
      active = false;
      for (const [name, handler] of handlers) buttons.get(name).removeEventListener("click", handler);
      group.remove();
    },
  };
}
