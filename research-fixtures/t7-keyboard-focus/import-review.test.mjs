import assert from "node:assert/strict";
import test from "node:test";
import { projectImportReview } from "../canvas/import-review.mjs";
import {
  createImportReviewModel,
  inspectReviewDetails,
  moveUnresolvedAsset,
  refreshImportReviewModel,
  returnFromReviewDetails,
} from "./import-review.mjs";

const guideUrl = "https://docs.example/board/guide";
const policy = { approvedUrls: new Set([guideUrl]) };
const link = (label, url = guideUrl) => ({ kind: "link", text: label, url });
const asset = (label, assetId) => ({ kind: "asset", text: label, assetId });
const envelope = (entries) => JSON.stringify({ version: 1, entries });

function review(entries, scopedAssetIds = []) {
  return projectImportReview(envelope(entries), { policy, scopedAssetIds: new Set(scopedAssetIds) });
}

function modelFor(entries, scopedAssetIds = [], ids = {}) {
  return createImportReviewModel(review(entries, scopedAssetIds), {
    boardId: ids.boardId ?? "board-a",
    fileId: ids.fileId ?? "file-a",
    authorized: ids.authorized ?? true,
  });
}

test("navigates unique unresolved assets across duplicate references", () => {
  const model = modelFor([
    asset("First label", "asset_a"),
    asset("Repeated label", "asset_a"),
    asset("Second label", "asset_b"),
  ]);

  assert.equal(model.currentAssetId, null);
  const first = moveUnresolvedAsset(model, "next");
  assert.equal(first.currentAssetId, "asset_a");
  const second = moveUnresolvedAsset(first, "next");
  assert.equal(second.currentAssetId, "asset_b");
  assert.equal(moveUnresolvedAsset(second, "next").currentAssetId, "asset_b");
  assert.equal(moveUnresolvedAsset(model, "previous").currentAssetId, "asset_b");
});

test("resolved inventory has no navigation target", () => {
  const model = modelFor([asset("Map", "asset_a"), asset("Photo", "asset_b")], ["asset_a", "asset_b"]);
  assert.equal(model.status, "ready");
  assert.equal(model.currentAssetId, null);
  assert.equal(moveUnresolvedAsset(model, "next").currentAssetId, null);
});

test("inventory refresh retains current unresolved asset and advances when it resolves", () => {
  const initial = modelFor([asset("A", "asset_a"), asset("B", "asset_b"), asset("C", "asset_c")]);
  const focused = moveUnresolvedAsset(moveUnresolvedAsset(initial, "next"), "next");
  assert.equal(focused.currentAssetId, "asset_b");

  const retained = refreshImportReviewModel(focused, review([asset("A", "asset_a"), asset("B", "asset_b"), asset("C", "asset_c")], ["asset_a"]), {
    boardId: "board-a", fileId: "file-a", authorized: true,
  });
  assert.equal(retained.currentAssetId, "asset_b");

  const advanced = refreshImportReviewModel(retained, review([asset("A", "asset_a"), asset("B", "asset_b"), asset("C", "asset_c")], ["asset_a", "asset_b"]), {
    boardId: "board-a", fileId: "file-a", authorized: true,
  });
  assert.equal(advanced.currentAssetId, "asset_c");
});

test("simultaneous resolutions advance by source position", () => {
  const entries = [asset("A", "asset_a"), asset("B", "asset_b"), asset("C", "asset_c"), asset("D", "asset_d")];
  const focused = moveUnresolvedAsset(moveUnresolvedAsset(modelFor(entries), "next"), "next");
  assert.equal(focused.currentAssetId, "asset_b");

  const refreshed = refreshImportReviewModel(focused, review(entries, ["asset_a", "asset_b"]), {
    boardId: "board-a", fileId: "file-a", authorized: true,
  });
  assert.equal(refreshed.status, "ready");
  assert.equal(refreshed.currentAssetId, "asset_c");
});

test("refreshing away the last unresolved asset returns retained details to the review list", () => {
  const focused = moveUnresolvedAsset(modelFor([asset("Attachment", "asset_a")]), "next");
  const opened = inspectReviewDetails(focused, 0);
  assert.equal(opened.returnTarget, "unresolved-assets");

  const refreshed = refreshImportReviewModel(opened, review([asset("Attachment", "asset_a")], ["asset_a"]), {
    boardId: "board-a", fileId: "file-a", authorized: true,
  });
  assert.deepEqual(refreshed.unresolvedAssets, []);
  assert.equal(refreshed.currentAssetId, null);
  assert.equal(refreshed.details.label, "Attachment");
  assert.equal(refreshed.returnTarget, "review-list");

  const returned = returnFromReviewDetails(refreshed);
  assert.equal(returned.details, null);
  assert.equal(returned.returnTarget, "review-list");
});

test("valid empty review stays ready while malformed replacement becomes a safe error", () => {
  const empty = projectImportReview(JSON.stringify({ version: 1, entries: [] }), { policy, scopedAssetIds: new Set() });
  const emptyModel = createImportReviewModel(empty, { boardId: "board-a", fileId: "file-a", authorized: true });
  assert.equal(emptyModel.status, "ready");
  assert.deepEqual(emptyModel.summary, {
    linkCount: 0, assetCount: 0, repeatedReferenceCount: 0, unresolvedAssetCount: 0,
  });

  const prior = modelFor([asset("Old", "asset_old")]);
  const malformed = projectImportReview('{"version":1,"entries":[', { policy, scopedAssetIds: new Set() });
  const failed = refreshImportReviewModel(prior, malformed, { boardId: "board-a", fileId: "file-b", authorized: true });
  assert.equal(failed.status, "failed");
  assert.equal(failed.entries.length, 0);
  assert.equal(failed.currentAssetId, null);
  assert.equal(failed.diagnostic.code, "INVALID_MESSAGE");
});

test("link labels are inert and returning from details restores a predictable target", () => {
  const model = modelFor([link("Read the guide"), asset("Attachment", "asset_a")]);
  const opened = inspectReviewDetails(model, 0);
  assert.equal(opened.details.label, "Read the guide");
  assert.equal(opened.details.kind, "link");
  assert.equal("href" in opened.details, false);
  assert.equal("url" in opened.details, false);
  assert.equal("activation" in opened.details, false);

  const returned = returnFromReviewDetails(opened);
  assert.equal(returned.details, null);
  assert.equal(returned.returnTarget, opened.returnTarget);
});

test("cancellation retires the active detail", () => {
  const opened = inspectReviewDetails(modelFor([asset("Attachment", "asset_a")]), 0);
  const cancelled = returnFromReviewDetails(opened);
  assert.equal(cancelled.details, null);
  assert.equal(cancelled.returnTarget, opened.returnTarget);
});

test("replacement file, changed board, and lost access retire prior details", () => {
  const opened = inspectReviewDetails(modelFor([asset("Private", "asset_a")]), 0);
  const replacement = refreshImportReviewModel(opened, review([asset("Private", "asset_a")]), {
    boardId: "board-a", fileId: "file-b", authorized: true,
  });
  assert.equal(replacement.status, "ready");
  assert.equal(replacement.details, null);

  const boardChange = refreshImportReviewModel(opened, review([asset("Private", "asset_a")]), {
    boardId: "board-b", fileId: "file-a", authorized: true,
  });
  assert.equal(boardChange.status, "ready");
  assert.equal(boardChange.details, null);

  const lostAccess = refreshImportReviewModel(opened, review([asset("Private", "asset_a")]), {
    boardId: "board-a", fileId: "file-a", authorized: false,
  });
  assert.equal(lostAccess.details, null);
  assert.equal(lostAccess.entries.length, 0);
  assert.equal(lostAccess.currentAssetId, null);
});

test("diagnostics contain neither file payload nor URL", () => {
  const payload = `secret-file-payload ${guideUrl}`;
  const malformed = projectImportReview(payload, { policy, scopedAssetIds: new Set() });
  const failed = createImportReviewModel(malformed, { boardId: "board-a", fileId: "file-a", authorized: true });
  assert.equal(failed.status, "failed");
  assert.equal(failed.diagnostic.code, "INVALID_MESSAGE");
  assert.doesNotMatch(JSON.stringify(failed), /secret-file-payload|https:\/\//u);
});
