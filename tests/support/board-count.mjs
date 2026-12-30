function readElements(elements) {
  if (!Array.isArray(elements)) {
    throw new TypeError("Board elements must be an array");
  }

  const identities = new Set();
  let live = 0;
  for (const element of elements) {
    if (
      element === null ||
      typeof element !== "object" ||
      typeof element.id !== "string" ||
      element.id.length === 0 ||
      typeof element.isDeleted !== "boolean"
    ) {
      throw new TypeError("Each board element needs an identity and deletion state");
    }
    if (identities.has(element.id)) {
      throw new TypeError("Board element identities must be unique");
    }
    identities.add(element.id);
    if (!element.isDeleted) live += 1;
  }
  return live;
}

export function evaluateBoardSizeSets(before, after, evaluate) {
  if (typeof evaluate !== "function") {
    throw new TypeError("A board size evaluator is required");
  }
  const beforeCount = readElements(before);
  const afterCount = readElements(after);
  return Object.freeze({
    beforeCount,
    afterCount,
    decision: evaluate(beforeCount, afterCount - beforeCount),
  });
}

export function liveElementCount(elements) {
  return readElements(elements);
}
