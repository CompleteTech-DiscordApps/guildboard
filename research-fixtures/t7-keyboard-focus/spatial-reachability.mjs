import { nextSpatialObject } from "./spatial-navigation.mjs";

const DIRECTIONS = Object.freeze(["left", "right", "up", "down"]);
export const MAX_SCENE_OBJECTS = 128;

const invalid = (reason) => ({ status: "invalid-scene", reason });

/**
 * Build and inspect the directed graph induced by the existing spatial mover
 * for one already-authorized scene. Results contain stable IDs and direction
 * names only; callers must replace them when the authorized scene changes.
 *
 * @param {Array<{id: string, x: number, y: number, width: number, height: number}>} objects
 * @param {string} startId
 * @returns {{status: "ok", reachable: Array<{id: string, directions: string[]}>, unreachable: string[], noReturnPath: string[]} | {status: "invalid-scene", reason: "invalid-input"|"scene-too-large"|"invalid-object"|"duplicate-id"|"missing-start"}}
 */
export function analyzeSpatialReachability(objects, startId) {
  if (!Array.isArray(objects) || typeof startId !== "string" || startId.length === 0) {
    return invalid("invalid-input");
  }
  if (objects.length > MAX_SCENE_OBJECTS) return invalid("scene-too-large");

  const byId = new Map();
  for (const object of objects) {
    if (
      object === null || typeof object !== "object" ||
      typeof object.id !== "string" || object.id.length === 0 ||
      ![object.x, object.y, object.width, object.height].every(Number.isFinite) ||
      object.width <= 0 || object.height <= 0 ||
      !Number.isFinite(object.x + object.width) || !Number.isFinite(object.y + object.height)
    ) return invalid("invalid-object");
    if (byId.has(object.id)) return invalid("duplicate-id");
    byId.set(object.id, object);
  }
  if (!byId.has(startId)) return invalid("missing-start");

  const orderedIds = [...byId.keys()].sort();
  const graph = new Map();
  for (const id of orderedIds) {
    const edges = [];
    for (const direction of DIRECTIONS) {
      const next = nextSpatialObject(objects, id, direction);
      if (next.status === "moved") edges.push({ id: next.id, direction });
    }
    edges.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : DIRECTIONS.indexOf(a.direction) - DIRECTIONS.indexOf(b.direction));
    graph.set(id, edges);
  }

  const paths = new Map([[startId, []]]);
  const queue = [startId];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const from = queue[cursor];
    const orderedEdges = [...graph.get(from)].sort((a, b) =>
      DIRECTIONS.indexOf(a.direction) - DIRECTIONS.indexOf(b.direction) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
    for (const edge of orderedEdges) {
      if (paths.has(edge.id)) continue;
      paths.set(edge.id, [...paths.get(from), edge.direction]);
      queue.push(edge.id);
    }
  }

  const canReturn = new Set([startId]);
  const reverse = new Map(orderedIds.map((id) => [id, []]));
  for (const [from, edges] of graph) {
    for (const edge of edges) reverse.get(edge.id).push(from);
  }
  const returnQueue = [startId];
  for (let cursor = 0; cursor < returnQueue.length; cursor += 1) {
    for (const from of reverse.get(returnQueue[cursor])) {
      if (canReturn.has(from)) continue;
      canReturn.add(from);
      returnQueue.push(from);
    }
  }

  return {
    status: "ok",
    reachable: [...paths.keys()].sort().map((id) => ({ id, directions: paths.get(id) })),
    unreachable: orderedIds.filter((id) => !paths.has(id)),
    noReturnPath: [...paths.keys()].filter((id) => !canReturn.has(id)).sort(),
  };
}
