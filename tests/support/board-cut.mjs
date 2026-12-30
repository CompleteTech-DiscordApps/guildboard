import { createTestIdSource } from "./index.mjs";

export const MAX_BOARD_CUT_SCOPES = 4;
export const MAX_BOARD_CUT_ELEMENTS = 512;

const TYPES = ["rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text"];

function readOptions(options) {
  if (options === undefined) return { seed: 1, size: 32, scopes: 2 };
  if (
    options === null ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
  ) {
    throw new TypeError("Invalid board cut options");
  }
  const keys = Reflect.ownKeys(options);
  if (keys.some((key) => typeof key !== "string" || !["seed", "size", "scopes"].includes(key))) {
    throw new TypeError("Invalid board cut options");
  }
  const values = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid board cut options");
    }
    values[key] = descriptor.value;
  }
  const seed = values.seed === undefined ? 1 : values.seed;
  const size = values.size === undefined ? 32 : values.size;
  const scopes = values.scopes === undefined ? 2 : values.scopes;
  if (!(
    typeof seed === "string" ||
    (typeof seed === "number" && Number.isSafeInteger(seed) && seed >= 0)
  )) {
    throw new RangeError("Invalid board cut seed");
  }
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_BOARD_CUT_ELEMENTS) {
    throw new RangeError("Invalid board cut size");
  }
  if (!Number.isSafeInteger(scopes) || scopes < 1 || scopes > MAX_BOARD_CUT_SCOPES) {
    throw new RangeError("Invalid board cut scope count");
  }
  return { seed, size, scopes };
}

function makeElement(ids, type, index, deleted = false, binding = undefined) {
  const id = ids.nextUuid();
  const value = {
    schemaVersion: 1,
    id,
    elementRevision: String(index + 1),
    type,
    x: (index % 31) * 7,
    y: (index % 29) * 11,
    width: 40 + (index % 5),
    height: 30 + (index % 7),
    angle: 0,
    strokeColor: "#283747",
    backgroundColor: type === "rectangle" ? "#d6eaf8" : "transparent",
    strokeWidth: 2,
    opacity: 100,
    index: index % 2 === 0 ? "a0" : "a1",
    groupIds: index % 5 === 0 ? [ids.nextUuid()] : [],
    isDeleted: deleted,
    link: null,
    locked: false,
    boundTextId: null,
  };
  if (type === "line" || type === "arrow" || type === "freedraw") {
    value.points = [
      [0, 0],
      [12 + (index % 4), 8 + (index % 3)],
    ];
  }
  if (type === "arrow") {
    value.startBinding = null;
    value.endBinding = null;
    value.elbowed = false;
  }
  if (type === "text") {
    value.text = `board cut ${index}`;
    value.containerId = null;
  }
  if (binding !== undefined) {
    value.boundTextId = binding;
  }
  return value;
}

function planTypes(size) {
  if (size === 0) return [];
  const planned = [];
  if (size >= 2) {
    planned.push(["rectangle", false, "container"], ["text", false, "text"]);
  } else {
    planned.push(["rectangle", false, "plain"]);
  }
  for (let index = planned.length; index < size; index++) {
    const type = TYPES[(index - 1) % TYPES.length];
    const deleted = index === 7 || (index > 7 && index % 11 === 0);
    planned.push([type, deleted, "plain"]);
  }
  return planned;
}

/** Build repeatable, validator-ready scenes in independent board scopes. */
export function buildBoardCut(options = undefined) {
  const { seed, size, scopes } = readOptions(options);
  const scopeIds = createTestIdSource({ seed, namespace: "board-cut-scopes" });
  const plan = planTypes(size);
  const elementIds = Array.from({ length: scopes }, () =>
    createTestIdSource({
      seed,
      namespace: "board-cut-elements",
      maxIssued: MAX_BOARD_CUT_ELEMENTS * 2,
    }),
  );
  const boardScopes = [];
  const expectedScopes = [];

  for (let scopeIndex = 0; scopeIndex < scopes; scopeIndex++) {
    const ids = elementIds[scopeIndex];
    const boardId = scopeIds.nextUuid();
    const elements = [];
    const liveIds = [];
    const typeCounts = Object.fromEntries(TYPES.map((type) => [type, 0]));
    const relationships = [];
    let deletedCount = 0;
    let containerId;
    let textId;

    for (let index = 0; index < plan.length; index++) {
      const [type, deleted, role] = plan[index];
      const element = makeElement(ids, type, index, deleted);
      if (role === "container") containerId = element.id;
      if (role === "text") {
        textId = element.id;
        element.containerId = containerId;
      }
      elements.push(element);
      typeCounts[type]++;
      if (deleted) deletedCount++;
      else liveIds.push(element.id);
    }
    if (size >= 2) {
      const container = elements[0];
      const text = elements[1];
      container.boundTextId = text.id;
      text.containerId = container.id;
      relationships.push({ containerId: container.id, textId: text.id });
    }

    boardScopes.push({ boardId, elements });
    expectedScopes.push({
      boardId,
      liveIds,
      relationships,
      counts: {
        elements: size,
        live: size - deletedCount,
        deleted: deletedCount,
        byType: typeCounts,
        repeatedLayerIndices: size < 2 ? 0 : 2,
      },
    });
  }

  const crossScopeCollisions = scopes < 2 ? [] : boardScopes[0].elements.map(({ id }) => id);
  return {
    scopes: boardScopes,
    inventory: {
      scopeCount: scopes,
      elementsPerScope: size,
      expectedScopes,
      crossScopeCollisions,
    },
  };
}
