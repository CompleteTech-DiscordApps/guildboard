import { parseImportContent } from "../../packages/canvas/src/import-content.ts";

const scopeKey = (guildId, boardId, assetId) => `${guildId}\u0000${boardId}\u0000${assetId}`;

/** Build an offline, test-only asset projection around the bounded content parser. */
export function createImportAssetProjector({ fixture, inventories }) {
  if (!fixture || !Array.isArray(inventories)) throw new TypeError("Invalid import fixture");

  const byScope = new Map();
  for (const inventory of inventories) {
    if (
      !inventory ||
      typeof inventory.guildId !== "string" ||
      typeof inventory.boardId !== "string" ||
      typeof inventory.assetId !== "string" ||
      !(inventory.references instanceof Map)
    ) {
      throw new TypeError("Invalid synthetic inventory");
    }
    const key = scopeKey(inventory.guildId, inventory.boardId, inventory.assetId);
    if (byScope.has(key)) throw new TypeError("Duplicate synthetic inventory scope");
    byScope.set(key, inventory.references);
  }

  return function projectImport({ serialized, guildId, boardId, consume }) {
    const parsed = parseImportContent(serialized);
    if (!parsed.ok) return { ok: false, code: parsed.code, inventoryReads: 0 };
    if (typeof consume !== "function") throw new TypeError("Invalid fake consumer");

    const board = Object.values(fixture.boards).find(
      (candidate) => candidate.guildId === guildId && candidate.id === boardId,
    );
    if (!board) return { ok: false, code: "ASSET_UNAVAILABLE", inventoryReads: 0 };

    let inventoryReads = 0;
    const projected = [];
    const references = byScope.get(scopeKey(guildId, boardId, board.assetId));
    for (const entry of parsed.content.entries) {
      if (entry.kind !== "asset") {
        projected.push(entry);
        continue;
      }
      inventoryReads++;
      const asset = references?.get(entry.assetId);
      if (!asset || asset.state !== "available") {
        return { ok: false, code: "ASSET_UNAVAILABLE", inventoryReads };
      }
      projected.push({ kind: "asset", text: entry.text, assetId: board.assetId });
    }

    const result = Object.freeze(projected.map((entry) => Object.freeze({ ...entry })));
    consume(result);
    return { ok: true, entries: result, inventoryReads };
  };
}
