/**
 * Offline spacing assessment for supplied, visible hit rectangles.
 *
 * A measured control is undersized when its shorter side is below the caller's
 * criterion. Its clearance circle is centered on the rectangle and has radius
 * criterion / 2. For each pair, an undersized control's circle
 * is tested against a measured neighbor's rectangle; two undersized controls
 * are also tested circle-to-circle. Tangency counts as a conflict. Clipped and
 * invalid rectangles are incomplete and do not participate in geometry checks.
 * Exception claims are returned as claims only; this function does not decide
 * whether an exception is valid. The geometry does not establish conformance or
 * physical device usability.
 */
export function assessTouchSpacing({ controls, criterionPx }) {
  if (!Number.isFinite(criterionPx) || criterionPx <= 0) {
    throw new TypeError("criterionPx must be a positive finite CSS pixel value");
  }
  if (!Array.isArray(controls)) throw new TypeError("controls must be an array");

  const seen = new Set();
  const assessed = controls.map((control, index) => {
    if (!control || typeof control.ref !== "string" || control.ref.length === 0) {
      throw new TypeError(`controls[${index}].ref must be a non-empty string`);
    }
    if (seen.has(control.ref)) throw new TypeError("control refs must be unique");
    seen.add(control.ref);

    const rect = control.rect;
    const valid = rect !== null && typeof rect === "object"
      && Number.isFinite(rect.x) && Number.isFinite(rect.y)
      && Number.isFinite(rect.width) && Number.isFinite(rect.height)
      && rect.width > 0 && rect.height > 0;
    const clipped = control.clipped === true;
    const incompleteReason = clipped ? "clipped" : valid ? null : "invalid-geometry";
    const shorterSide = valid ? Math.min(rect.width, rect.height) : null;
    const undersized = incompleteReason === null && shorterSide < criterionPx;
    const center = valid ? {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    } : null;
    const radius = undersized ? criterionPx / 2 : 0;
    return {
      ref: control.ref,
      rect: valid ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      status: incompleteReason === null ? "measured" : "incomplete",
      incompleteReason,
      undersized: incompleteReason === null ? undersized : null,
      center,
      radius,
      exceptionClaim: Object.hasOwn(control, "exceptionClaim")
        ? control.exceptionClaim : undefined,
    };
  });

  const conflicts = [];
  for (let leftIndex = 0; leftIndex < assessed.length; leftIndex += 1) {
    const left = assessed[leftIndex];
    if (left.status !== "measured") continue;
    for (let rightIndex = leftIndex + 1; rightIndex < assessed.length; rightIndex += 1) {
      const right = assessed[rightIndex];
      if (right.status !== "measured" || (!left.undersized && !right.undersized)) continue;

      if (left.undersized && right.undersized) {
        const dx = left.center.x - right.center.x;
        const dy = left.center.y - right.center.y;
        if (Math.hypot(dx, dy) <= left.radius + right.radius) {
          conflicts.push({ kind: "clearance-circles", refs: [left.ref, right.ref] });
        }

        for (const [small, neighbor] of [[left, right], [right, left]]) {
          const nearestX = Math.max(neighbor.rect.x,
            Math.min(small.center.x, neighbor.rect.x + neighbor.rect.width));
          const nearestY = Math.max(neighbor.rect.y,
            Math.min(small.center.y, neighbor.rect.y + neighbor.rect.height));
          if (Math.hypot(small.center.x - nearestX, small.center.y - nearestY) <= small.radius) {
            conflicts.push({ kind: "clearance-circle-target", refs: [small.ref, neighbor.ref] });
          }
        }
        continue;
      }

      const small = left.undersized ? left : right;
      const neighbor = left.undersized ? right : left;
      const nearestX = Math.max(neighbor.rect.x,
        Math.min(small.center.x, neighbor.rect.x + neighbor.rect.width));
      const nearestY = Math.max(neighbor.rect.y,
        Math.min(small.center.y, neighbor.rect.y + neighbor.rect.height));
      if (Math.hypot(small.center.x - nearestX, small.center.y - nearestY) <= small.radius) {
        conflicts.push({ kind: "clearance-circle-target", refs: [small.ref, neighbor.ref] });
      }
    }
  }

  return {
    criterionPx,
    assessments: assessed.map(({ ref, status, incompleteReason, undersized }) => ({
      ref, status, incompleteReason, undersized,
    })),
    conflicts,
    incomplete: assessed
      .filter(({ status }) => status === "incomplete")
      .map(({ ref, incompleteReason }) => ({ ref, reason: incompleteReason })),
    exceptionClaims: assessed
      .filter(({ exceptionClaim }) => exceptionClaim !== undefined)
      .map(({ ref, exceptionClaim }) => ({ ref, claim: exceptionClaim })),
  };
}
