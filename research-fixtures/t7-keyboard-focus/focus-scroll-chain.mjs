/**
 * Project a measured focus target through nested scroll containers, inner first.
 * This fixture computes geometry only; it does not read or change a DOM.
 *
 * @param {{x:number,y:number,width:number,height:number}} target
 * @param {Array<{id:string,rect:{x:number,y:number,width:number,height:number},scroll:{x:{offset:number,min:number,max:number},y:{offset:number,min:number,max:number}},fixedInsets:{top:number,right:number,bottom:number,left:number}}>} ancestors Inner-to-outer scroll chain.
 * @returns {{status:"exposed"|"obstructed",steps:Array<{ancestorId:string,deltaX:number,deltaY:number}>,target:{x:number,y:number,width:number,height:number},obstructions:Array<{ancestorId:string,axis:"x"|"y",reason:"clipping"|"fixed-inset"|"target-too-large"}>}}
 */
export function computeFocusScrollChain(target, ancestors) {
  const finite = (value) => typeof value === "number" && Number.isFinite(value);
  const rectValid = (rect) =>
    rect !== null && typeof rect === "object" &&
    [rect.x, rect.y, rect.width, rect.height].every(finite) &&
    rect.width > 0 && rect.height > 0 &&
    finite(rect.x + rect.width) && finite(rect.y + rect.height);
  if (!rectValid(target) || !Array.isArray(ancestors) || ancestors.length > 64) {
    throw new TypeError("invalid focus geometry");
  }

  const ids = new Set();
  for (const ancestor of ancestors) {
    if (
      ancestor === null || typeof ancestor !== "object" ||
      typeof ancestor.id !== "string" || ancestor.id.length === 0 || ids.has(ancestor.id) ||
      !rectValid(ancestor.rect) || ancestor.scroll === null || typeof ancestor.scroll !== "object" ||
      ancestor.fixedInsets === null || typeof ancestor.fixedInsets !== "object"
    ) {
      throw new TypeError("invalid focus geometry");
    }
    ids.add(ancestor.id);
    for (const axis of ["x", "y"]) {
      const range = ancestor.scroll[axis];
      if (
        range === null || typeof range !== "object" ||
        ![range.offset, range.min, range.max].every(finite) ||
        range.min > range.max || range.offset < range.min || range.offset > range.max
      ) {
        throw new TypeError("invalid focus geometry");
      }
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      const inset = ancestor.fixedInsets[side];
      if (!finite(inset) || inset < 0) throw new TypeError("invalid focus geometry");
    }
  }

  const projected = { ...target };
  const steps = [];
  const obstructions = [];
  const epsilon = 1e-9;

  function adjustAxis(ancestor, axis, startKey, sizeKey, leading, trailing) {
    const viewportStart = ancestor.rect[startKey] + ancestor.fixedInsets[leading];
    const viewportEnd = ancestor.rect[startKey] + ancestor.rect[sizeKey] - ancestor.fixedInsets[trailing];
    const available = viewportEnd - viewportStart;
    const targetStart = projected[startKey];
    const targetEnd = targetStart + projected[sizeKey];
    const range = ancestor.scroll[axis];
    if (available <= 0) {
      obstructions.push({
        ancestorId: ancestor.id,
        axis,
        reason: ancestor.fixedInsets[leading] > 0 || ancestor.fixedInsets[trailing] > 0
          ? "fixed-inset"
          : "clipping",
      });
      return 0;
    }

    let desired = 0;
    if (projected[sizeKey] > available) {
      if (targetStart < viewportStart) desired = targetStart - viewportStart;
      else if (targetEnd > viewportEnd) desired = targetEnd - viewportEnd;
      obstructions.push({ ancestorId: ancestor.id, axis, reason: "target-too-large" });
    } else if (targetStart < viewportStart) {
      desired = targetStart - viewportStart;
    } else if (targetEnd > viewportEnd) {
      desired = targetEnd - viewportEnd;
    }

    const nextOffset = Math.max(range.min, Math.min(range.max, range.offset + desired));
    const delta = nextOffset - range.offset;
    projected[startKey] -= delta;
    const stillOutside = projected[startKey] < viewportStart - epsilon ||
      projected[startKey] + projected[sizeKey] > viewportEnd + epsilon;
    if (stillOutside && projected[sizeKey] <= available) {
      const leadingBlocked = projected[startKey] < viewportStart - epsilon;
      const blockedSide = leadingBlocked ? leading : trailing;
      obstructions.push({
        ancestorId: ancestor.id,
        axis,
        reason: ancestor.fixedInsets[blockedSide] > 0 ? "fixed-inset" : "clipping",
      });
    }
    return delta;
  }

  for (const ancestor of ancestors) {
    const deltaX = adjustAxis(ancestor, "x", "x", "width", "left", "right");
    const deltaY = adjustAxis(ancestor, "y", "y", "height", "top", "bottom");
    steps.push({ ancestorId: ancestor.id, deltaX, deltaY });
  }
  return {
    status: obstructions.length === 0 ? "exposed" : "obstructed",
    steps,
    target: projected,
    obstructions,
  };
}
