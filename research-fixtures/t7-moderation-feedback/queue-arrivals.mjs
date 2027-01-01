import { deriveRequestQueue } from "./request-queue-filters.mjs";

const MAX_REQUESTS = 50; // Same bound as the v1 queue snapshot.
const UINT64_MAX = 18446744073709551615n;

function indexHistory({ revision, pending }) {
  if (typeof revision !== "string" || !/^(0|[1-9]\d{0,19})$/.test(revision)
    || BigInt(revision) > UINT64_MAX || !Array.isArray(pending) || pending.length > MAX_REQUESTS) {
    return null;
  }
  const rows = new Map();
  for (const row of pending) {
    if (typeof row?.requestId !== "string" || !row.requestId || rows.has(row.requestId)
      || typeof row.visible !== "boolean" || typeof row.unreviewed !== "boolean") {
      return null;
    }
    rows.set(row.requestId, row);
  }
  return rows;
}

function reviewSet(ids) {
  if (!Array.isArray(ids) || ids.length > MAX_REQUESTS) return new Set();
  const reviewed = new Set();
  for (const id of ids) {
    if (typeof id !== "string" || !id) return new Set();
    reviewed.add(id);
  }
  return reviewed;
}

function announcement(count, hidden) {
  const noun = count === 1 ? "request" : "requests";
  const suffix = hidden ? " hidden by the filter" : "";
  return {
    role: "status",
    "aria-live": "polite",
    text: count ? `${count} new drawing ${noun}${suffix}.` : "",
  };
}

function unavailable(reason, state = null) {
  return {
    status: "unavailable",
    reason,
    counts: { visible: 0, hidden: 0 },
    announcement: announcement(0),
    state,
  };
}

/**
 * Pass the returned state as previous for one moderator in one guild. Discard
 * it on actor or guild change. Only counts and announcement are for display.
 * reviewedRequestIds is an explicit review of rows in the previous view.
 * The first complete snapshot in each scope establishes a quiet baseline.
 * Counts include outstanding arrivals. Only newly observed IDs generate a
 * polite announcement, so replay and filter changes stay quiet.
 */
export function deriveQueueArrivals({
  access, snapshot, selectedStatus, previous, reviewedRequestIds = [],
} = {}) {
  const view = deriveRequestQueue({ access, snapshot, selectedStatus });
  if (view.status === "unavailable") return unavailable(view.reason);

  const { boardId, lineageId, revision, requests } = snapshot;
  const sameScope = previous?.boardId === boardId && previous.lineageId === lineageId;
  const prior = sameScope ? indexHistory(previous) : new Map();
  if (!prior) return unavailable("invalid-history");
  if (sameScope && BigInt(revision) < BigInt(previous.revision)) {
    // A late delivery cannot roll back the comparison or acknowledge a review.
    return unavailable("stale-snapshot", previous);
  }

  const visibleIds = new Set(view.rows.map((row) => row.requestId));
  const reviewed = reviewSet(reviewedRequestIds);
  const counts = { visible: 0, hidden: 0 };
  const pending = [];
  let arrivals = 0;

  // Rebuild from the complete validated queue so hidden requests survive filter
  // changes, while decisions and withdrawals leave no history behind.
  for (const { requestId, status } of requests) {
    if (status !== "pending") continue;
    const old = prior.get(requestId);
    const visible = visibleIds.has(requestId);
    const arrived = sameScope && !old;
    const justReviewed = old?.visible && reviewed.has(requestId);
    const unreviewed = arrived || (old?.unreviewed === true && !justReviewed);
    if (arrived) arrivals++;
    if (unreviewed) counts[visible ? "visible" : "hidden"]++;
    pending.push(Object.freeze({ requestId, visible, unreviewed }));
  }

  // The queue's status filter shows either all pending rows or none of them.
  return {
    status: "ready",
    counts,
    announcement: announcement(arrivals, counts.hidden > 0),
    state: Object.freeze({ boardId, lineageId, revision, pending: Object.freeze(pending) }),
  };
}
