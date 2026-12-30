import { createDiscordFixtures } from "./discord.mjs";

const DEFAULT_MAX_CHUNK_BYTES = 64 * 1024;

function scopeKey({ guildId, boardId, assetId }) {
  return JSON.stringify([guildId, boardId, assetId]);
}

function validSelector(value) {
  return (
    value &&
    typeof value.guildId === "string" &&
    value.guildId.length > 0 &&
    typeof value.boardId === "string" &&
    value.boardId.length > 0 &&
    typeof value.assetId === "string" &&
    value.assetId.length > 0
  );
}

function generatedAssets(fixture) {
  return Object.values(fixture.boards).map((board) => ({
    guildId: board.guildId,
    boardId: board.id,
    assetId: board.assetId,
    bytes: Buffer.from(`generated:${board.guildId}:${board.id}:${board.assetId}`),
  }));
}

/** Create a test-only, in-memory byte source with an explicitly injected access decision. */
export function createPrivateAssetStream({
  fixture = createDiscordFixtures(),
  assets = generatedAssets(fixture),
  maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES,
} = {}) {
  if (
    !fixture ||
    !fixture.boards ||
    !Array.isArray(assets) ||
    !Number.isSafeInteger(maxChunkBytes) ||
    maxChunkBytes < 1 ||
    maxChunkBytes > 1024 * 1024
  ) {
    throw new TypeError("Invalid private asset stream options");
  }

  const available = new Map();
  for (const asset of assets) {
    if (!validSelector(asset) || !(Buffer.isBuffer(asset.bytes) || asset.bytes instanceof Uint8Array)) {
      throw new TypeError("Invalid synthetic asset");
    }
    const key = scopeKey(asset);
    if (available.has(key)) throw new TypeError("Duplicate synthetic asset scope");
    available.set(key, Buffer.from(asset.bytes));
  }

  const opens = [];
  const requestedLengths = [];
  const completedReads = [];
  const releases = [];
  const readers = new Set();
  let nextReaderId = 0;
  let disposed = false;

  function metrics() {
    return Object.freeze({
      opens: opens.length,
      requestedLengths: Object.freeze([...requestedLengths]),
      completedReads: Object.freeze([...completedReads]),
      releases: releases.length,
    });
  }

  function open({ guildId, boardId, assetId, offset = 0, accessDecision } = {}) {
    if (disposed) return { ok: false, code: "SOURCE_DISPOSED" };
    const selector = { guildId, boardId, assetId };
    if (!validSelector(selector) || !Number.isSafeInteger(offset) || offset < 0) {
      return { ok: false, code: "INVALID_REQUEST" };
    }
    const bytes = available.get(scopeKey(selector));
    if (!bytes) return { ok: false, code: "ASSET_UNAVAILABLE" };
    if (typeof accessDecision !== "function") return { ok: false, code: "ACCESS_DENIED" };
    let allowed = false;
    try {
      allowed = accessDecision(Object.freeze({ ...selector }));
    } catch {
      return { ok: false, code: "ACCESS_DENIED" };
    }
    if (allowed !== true) return { ok: false, code: "ACCESS_DENIED" };

    const id = ++nextReaderId;
    let cursor = Math.min(offset, bytes.length);
    let paused = false;
    let ended = false;
    let cancelled = false;
    let released = false;
    let nextFailure = false;
    let resume;
    let gate = Promise.resolve();
    const wake = () => {
      resume?.();
      resume = undefined;
      gate = Promise.resolve();
    };
    const reader = {
      pause() {
        if (!released && !ended && !cancelled) {
          paused = true;
          gate = new Promise((resolve) => {
            resume = resolve;
          });
        }
      },
      resume() {
        if (!released && !ended && !cancelled) paused = false;
        wake();
      },
      end() {
        ended = true;
        paused = false;
        wake();
      },
      failNextRead() {
        if (!released && !ended && !cancelled) nextFailure = true;
      },
      cancel() {
        if (!released && !ended) cancelled = true;
        paused = false;
        wake();
      },
      async read(requestedLength) {
        if (!Number.isSafeInteger(requestedLength) || requestedLength < 1) {
          return { ok: false, code: "INVALID_LENGTH" };
        }
        requestedLengths.push(requestedLength);
        if (released || cancelled) return { ok: false, code: "CANCELLED" };
        if (ended) return { ok: true, bytes: Buffer.alloc(0), done: true };
        if (requestedLength > maxChunkBytes) {
          return { ok: false, code: "READ_LIMIT_EXCEEDED" };
        }
        if (paused) await gate;
        if (released || cancelled) return { ok: false, code: "CANCELLED" };
        if (ended) return { ok: true, bytes: Buffer.alloc(0), done: true };
        if (nextFailure) {
          nextFailure = false;
          return { ok: false, code: "READ_FAILED" };
        }
        const chunk = Buffer.from(bytes.subarray(cursor, cursor + requestedLength));
        cursor += chunk.length;
        completedReads.push(chunk.length);
        const done = cursor >= bytes.length;
        if (done) ended = true;
        return { ok: true, bytes: chunk, done };
      },
      release() {
        if (released) return;
        released = true;
        paused = false;
        wake();
        readers.delete(reader);
        releases.push(id);
      },
    };
    readers.add(reader);
    opens.push(id);
    return { ok: true, reader };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const reader of [...readers]) reader.cancel();
    available.clear();
  }

  return Object.freeze({ open, metrics, dispose });
}
