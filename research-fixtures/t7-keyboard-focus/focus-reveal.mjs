/**
 * Plan the smallest scroll movement that brings a focused control fully inside
 * each supplied viewport, processing containers from the innermost outward.
 *
 * Rectangles use client coordinates. `viewport` is the clipped client rect for
 * that container; optional fixed-element `insets` shrink its usable area.
 * Scroll limits are absolute positions. Positive scroll deltas move content
 * toward the top or left, so the projected focus rectangle moves by the inverse
 * delta. A failed plan never returns partial movements.
 *
 * @param {{focusRect: {left: number, top: number, width: number, height: number}, containers: Array<{id: string, viewport: {left: number, top: number, width: number, height: number}, scroll: {x: number, y: number}, limits: {x: {min: number, max: number}, y: {min: number, max: number}}, insets?: {top?: number, right?: number, bottom?: number, left?: number}}>} } input
 * @returns {{status: "revealed", deltas: Array<{id: string, x: number, y: number}>, focusRect: {left: number, top: number, width: number, height: number}} | {status: "unresolved", reason: "invalid-input"|"insufficient-space"|"scroll-limit"}}
 */
export function planFocusReveal(input) {
  const invalid = { status: "unresolved", reason: "invalid-input" };
  const finite = (value) => typeof value === "number" && Number.isFinite(value);
  const validRect = (value) => value && typeof value === "object" &&
    finite(value.left) && finite(value.top) && finite(value.width) && finite(value.height) &&
    value.width >= 0 && value.height >= 0 &&
    Number.isFinite(value.left + value.width) && Number.isFinite(value.top + value.height);

  if (!input || typeof input !== "object" || !validRect(input.focusRect) || !Array.isArray(input.containers)) {
    return invalid;
  }

  const ids = new Set();
  for (const item of input.containers) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || item.id.length === 0 || ids.has(item.id) ||
      !validRect(item.viewport) || item.viewport.width <= 0 || item.viewport.height <= 0 ||
      !item.scroll || !finite(item.scroll.x) || !finite(item.scroll.y) ||
      !item.limits || !item.limits.x || !item.limits.y ||
      !finite(item.limits.x.min) || !finite(item.limits.x.max) || item.limits.x.min > item.limits.x.max ||
      !finite(item.limits.y.min) || !finite(item.limits.y.max) || item.limits.y.min > item.limits.y.max ||
      item.scroll.x < item.limits.x.min || item.scroll.x > item.limits.x.max ||
      item.scroll.y < item.limits.y.min || item.scroll.y > item.limits.y.max) {
      return invalid;
    }
    const insets = item.insets ?? {};
    if (!insets || typeof insets !== "object" ||
      ![insets.top ?? 0, insets.right ?? 0, insets.bottom ?? 0, insets.left ?? 0].every((value) => finite(value) && value >= 0)) {
      return invalid;
    }
    const usableWidth = item.viewport.width - (insets.left ?? 0) - (insets.right ?? 0);
    const usableHeight = item.viewport.height - (insets.top ?? 0) - (insets.bottom ?? 0);
    if (usableWidth <= 0 || usableHeight <= 0) return { status: "unresolved", reason: "insufficient-space" };
    ids.add(item.id);
  }

  let projected = { ...input.focusRect };
  const deltas = [];
  for (const item of input.containers) {
    const insets = item.insets ?? {};
    const left = item.viewport.left + (insets.left ?? 0);
    const top = item.viewport.top + (insets.top ?? 0);
    const right = item.viewport.left + item.viewport.width - (insets.right ?? 0);
    const bottom = item.viewport.top + item.viewport.height - (insets.bottom ?? 0);
    if (projected.width > right - left || projected.height > bottom - top) {
      return { status: "unresolved", reason: "insufficient-space" };
    }

    const wantedX = projected.left < left
      ? projected.left - left
      : projected.left + projected.width > right
        ? projected.left + projected.width - right
        : 0;
    const wantedY = projected.top < top
      ? projected.top - top
      : projected.top + projected.height > bottom
        ? projected.top + projected.height - bottom
        : 0;
    const x = Math.max(item.limits.x.min - item.scroll.x, Math.min(item.limits.x.max - item.scroll.x, wantedX));
    const y = Math.max(item.limits.y.min - item.scroll.y, Math.min(item.limits.y.max - item.scroll.y, wantedY));
    const next = {
      left: projected.left - x,
      top: projected.top - y,
      width: projected.width,
      height: projected.height,
    };
    if (next.left < left || next.top < top || next.left + next.width > right || next.top + next.height > bottom) {
      return { status: "unresolved", reason: "scroll-limit" };
    }
    deltas.push({ id: item.id, x, y });
    projected = next;
  }

  return { status: "revealed", deltas, focusRect: projected };
}
