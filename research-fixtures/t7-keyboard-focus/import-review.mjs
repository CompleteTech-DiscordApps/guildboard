const EMPTY_SUMMARY = Object.freeze({
  linkCount: 0,
  assetCount: 0,
  repeatedReferenceCount: 0,
  unresolvedAssetCount: 0,
});

function safeFailure(code = "INVALID_MESSAGE") {
  const safeCodes = new Set(["INVALID_MESSAGE", "PAYLOAD_TOO_LARGE", "UNSUPPORTED_VERSION", "FORBIDDEN"]);
  const diagnosticCode = safeCodes.has(code) ? code : "INVALID_MESSAGE";
  return {
    status: "failed",
    diagnostic: { code: diagnosticCode },
    summary: { ...EMPTY_SUMMARY },
    entries: [],
    unresolvedAssets: [],
    currentAssetId: null,
    details: null,
    returnTarget: null,
  };
}

function projectEntries(review) {
  const entries = [];
  const unresolvedAssets = [];
  const unresolvedById = new Map();
  for (const entry of review.entries) {
    if (!entry || typeof entry.text !== "string") return null;
    if (entry.kind === "text") {
      entries.push({ kind: "text", label: entry.text });
    } else if (entry.kind === "link") {
      // The URL stays out of this review projection; labels remain plain text.
      entries.push({ kind: "link", label: entry.text, inert: true });
    } else if (entry.kind === "asset") {
      if (typeof entry.assetId !== "string") return null;
      entries.push({ kind: "asset", label: entry.text, availability: entry.availability });
      if (entry.availability === "unresolved") {
        let asset = unresolvedById.get(entry.assetId);
        if (!asset) {
          asset = { assetId: entry.assetId, entryIndexes: [] };
          unresolvedById.set(entry.assetId, asset);
          unresolvedAssets.push(asset);
        }
        asset.entryIndexes.push(entries.length - 1);
      }
    } else {
      return null;
    }
  }
  return { entries, unresolvedAssets };
}

function readyModel(review, context, currentAssetId = null) {
  if (!review || review.ok !== true || !Array.isArray(review.entries) || !review.summary
    || !Number.isInteger(review.summary.linkCount) || !Number.isInteger(review.summary.assetCount)
    || !Array.isArray(review.summary.repeatedReferences)) {
    return safeFailure(review?.ok === false && typeof review.code === "string" ? review.code : "INVALID_MESSAGE");
  }
  const projected = projectEntries(review);
  if (!projected) return safeFailure();
  const unresolvedIds = new Set(projected.unresolvedAssets.map(({ assetId }) => assetId));
  const retainedAssetId = unresolvedIds.has(currentAssetId) ? currentAssetId : null;
  return {
    status: "ready",
    diagnostic: null,
    summary: {
      linkCount: review.summary.linkCount,
      assetCount: review.summary.assetCount,
      repeatedReferenceCount: review.summary.repeatedReferences.length,
      unresolvedAssetCount: projected.unresolvedAssets.length,
    },
    entries: projected.entries,
    unresolvedAssets: projected.unresolvedAssets,
    currentAssetId: retainedAssetId,
    details: null,
    returnTarget: null,
    context: { boardId: context?.boardId ?? null, fileId: context?.fileId ?? null },
  };
}

/** Create a keyboard review model from the existing `projectImportReview` result. */
export function createImportReviewModel(review, { boardId, fileId, authorized = true } = {}) {
  if (authorized !== true) return safeFailure("FORBIDDEN");
  return readyModel(review, { boardId, fileId });
}

/** Move among unique unresolved asset references. Duplicate occurrences stay one stop. */
export function moveUnresolvedAsset(model, direction) {
  if (model?.status !== "ready" || (direction !== "next" && direction !== "previous")) return model;
  const assets = model.unresolvedAssets;
  if (!assets.length) return { ...model, currentAssetId: null };
  const current = assets.findIndex(({ assetId }) => assetId === model.currentAssetId);
  const next = direction === "next"
    ? (current < 0 ? 0 : Math.min(current + 1, assets.length - 1))
    : (current < 0 ? assets.length - 1 : Math.max(current - 1, 0));
  return { ...model, currentAssetId: assets[next].assetId };
}

/** Show details and remember a stable focus target for returning from them. */
export function inspectReviewDetails(model, entryIndex) {
  if (model?.status !== "ready" || !Number.isInteger(entryIndex) || !model.entries[entryIndex]) return model;
  const entry = model.entries[entryIndex];
  return {
    ...model,
    details: { entryIndex, kind: entry.kind, label: entry.label },
    returnTarget: entry.kind === "asset" && model.currentAssetId
      ? "unresolved-assets"
      : "review-list",
  };
}

export function returnFromReviewDetails(model) {
  if (model?.status !== "ready" || !model.details) return model;
  return { ...model, details: null };
}

/** Apply a caller-provided refreshed projection and retire stale detail state. */
export function refreshImportReviewModel(model, review, { boardId, fileId, authorized = true } = {}) {
  if (authorized !== true) return safeFailure("FORBIDDEN");
  const context = { boardId: boardId ?? null, fileId: fileId ?? null };
  const sameContext = model?.status === "ready"
    && model.context?.boardId === context.boardId
    && model.context?.fileId === context.fileId;
  const next = readyModel(review, context, sameContext ? model.currentAssetId : null);
  if (sameContext && model.currentAssetId && next.status === "ready" && !next.currentAssetId) {
    const oldAsset = model.unresolvedAssets.find(({ assetId }) => assetId === model.currentAssetId);
    if (oldAsset && next.unresolvedAssets.length) {
      const oldSourcePosition = oldAsset.entryIndexes[0];
      const successor = next.unresolvedAssets.find(({ entryIndexes }) => entryIndexes[0] > oldSourcePosition);
      next.currentAssetId = (successor ?? next.unresolvedAssets.at(-1)).assetId;
    }
  }
  if (sameContext && model.details && next.status === "ready") {
    const refreshed = next.entries[model.details.entryIndex];
    if (refreshed && refreshed.kind === model.details.kind && refreshed.label === model.details.label) {
      next.details = model.details;
      next.returnTarget = refreshed.kind === "asset" && next.currentAssetId
        ? "unresolved-assets"
        : "review-list";
    }
  }
  return next;
}
