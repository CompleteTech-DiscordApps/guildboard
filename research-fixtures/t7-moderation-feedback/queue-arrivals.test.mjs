import assert from "node:assert/strict";
import test from "node:test";
import { deriveQueueArrivals } from "./queue-arrivals.mjs";
import { deriveRequestQueue } from "./request-queue-filters.mjs";

function request(requestId, status = "pending") {
  return {
    requestId,
    requesterId: `user-${requestId}`,
    displayName: "Alex",
    requestedAt: "2026-12-30T12:00:00Z",
    status,
  };
}

function snapshot(revision, requests, scope = {}) {
  return { version: 1, boardId: "board-a", lineageId: "lineage-a", revision, requests, ...scope };
}

function update(previous, current, selectedStatus = "pending", reviewedRequestIds = []) {
  return deriveQueueArrivals({
    access: "moderator",
    snapshot: current,
    selectedStatus,
    previous: previous?.state,
    reviewedRequestIds,
  });
}

function expectArrivals(result, visible, hidden, text = "") {
  assert.equal(result.status, "ready");
  assert.deepEqual(result.counts, { visible, hidden });
  assert.deepEqual(result.announcement, { role: "status", "aria-live": "polite", text });
}

function expectReset(result, reason) {
  assert.deepEqual(result, {
    status: "unavailable",
    reason,
    counts: { visible: 0, hidden: 0 },
    announcement: { role: "status", "aria-live": "polite", text: "" },
    state: null,
  });
}

test("a quiet first snapshot and later arrivals use request identity despite ties and reorder", () => {
  const old = request("z");
  const start = update(null, snapshot("7", [old]), "denied");
  expectArrivals(start, 0, 0);

  const next = snapshot("8", [request("b"), old, request("a"), request("c", "approved")]);
  const added = update(start, next, "all");
  expectArrivals(added, 2, 0, "2 new drawing requests.");
  assert.doesNotMatch(JSON.stringify(added), /Alex|user-|2026-/);

  const repeated = update(added, structuredClone(next));
  expectArrivals(repeated, 2, 0);
  const renamed = next.requests.toReversed().map((row) => ({ ...row, displayName: "Sam" }));
  expectArrivals(update(repeated, snapshot("9", renamed)), 2, 0);
});

test("filter changes and attempts to review hidden rows leave arrivals outstanding", () => {
  const start = update(null, snapshot("0", []), "approved");
  const current = snapshot("1", [request("a"), request("b", "denied")]);
  const hidden = update(start, current, "approved");
  expectArrivals(hidden, 0, 1, "1 new drawing request hidden by the filter.");
  const stillHidden = update(hidden, current, "denied", ["a", "b"]);
  expectArrivals(stillHidden, 0, 1);
  const visible = update(stillHidden, current, "pending");
  expectArrivals(visible, 1, 0);
  const away = update(visible, current, "approved");
  expectArrivals(away, 0, 1);
  const back = update(away, current, "all");
  expectArrivals(back, 1, 0);
  const reviewed = update(back, current, "all", ["a"]);
  expectArrivals(reviewed, 0, 0);
  expectArrivals(update(reviewed, current, "pending"), 0, 0);
});

test("explicit review applies only to previously visible pending IDs, even during a refresh", () => {
  const start = update(null, snapshot("0", []));
  const before = update(start, snapshot("1", [request("a"), request("b")]));
  const current = snapshot("2", [request("a"), request("b"), request("c")]);
  const partial = update(before, current, "pending", ["a", "a", "c"]);
  expectArrivals(partial, 2, 0, "1 new drawing request.");
  const second = update(partial, current, "pending", ["b"]);
  expectArrivals(second, 1, 0);
  expectArrivals(update(second, current, "all", ["c"]), 0, 0);
});

test("decided or withdrawn requests drop out and a replacement from the same person is new", () => {
  const start = update(null, snapshot("3", []));
  const first = update(start, snapshot("4", [request("a"), request("b"), request("c")]));
  const decision = snapshot("5", [request("a", "approved"), request("b", "denied")]);
  const cleared = update(first, decision, "all");
  expectArrivals(cleared, 0, 0);
  assert.deepEqual(cleared.state.pending, []);

  const replacement = { ...request("d"), requesterId: "user-a" };
  const next = update(cleared, snapshot("6", [...decision.requests, replacement]), "denied");
  expectArrivals(next, 0, 1, "1 new drawing request hidden by the filter.");
});

test("a new identity still announces when another pending arrival leaves at the same time", () => {
  const start = update(null, snapshot("0", []));
  const one = update(start, snapshot("1", [request("a")]));
  expectArrivals(one, 1, 0, "1 new drawing request.");
  const two = update(one, snapshot("2", [{ ...request("b"), requesterId: "user-a" }]));
  expectArrivals(two, 1, 0, "1 new drawing request.");
});

test("a reconnect gap counts only surviving pending arrivals and never replays a stale revision", () => {
  const start = update(null, snapshot("7", []));
  const seen = update(start, snapshot("8", [request("a"), request("b"), request("c")]));
  const reviewed = update(seen, snapshot("9", [request("a"), request("b"), request("c")]), "all", ["a"]);
  const current = snapshot("18446744073709551615", [
    request("a"), request("b"), request("c", "approved"), request("d"), request("e", "denied"),
  ]);
  const rejoined = update(reviewed, current, "approved");
  expectArrivals(rejoined, 0, 2, "1 new drawing request hidden by the filter.");

  const late = update(rejoined, snapshot("18446744073709551614", [request("stale")]));
  assert.equal(late.status, "unavailable");
  assert.equal(late.reason, "stale-snapshot");
  assert.deepEqual(late.counts, { visible: 0, hidden: 0 });
  assert.equal(late.announcement.text, "");
  assert.doesNotMatch(JSON.stringify(late.state), /stale/);
  expectArrivals(update(late, current), 2, 0);
});

test("board and lineage changes discard old review history even when IDs collide", () => {
  for (const scope of [{ boardId: "board-b" }, { lineageId: "lineage-b" }]) {
    const start = update(null, snapshot("7", []));
    const prior = update(start, snapshot("8", [request("a"), request("b")]));
    const fresh = update(prior, snapshot("0", [request("b")], scope), "pending", ["a"]);
    expectArrivals(fresh, 0, 0);
    const next = update(fresh, snapshot("1", [request("a"), request("b")], scope));
    expectArrivals(next, 1, 0, "1 new drawing request.");
  }
});

test("lost or uncertain moderator access clears every detail without reading the snapshot", () => {
  const start = update(null, snapshot("1", []));
  const current = snapshot("2", [request("private")]);
  const prior = update(start, current);
  const before = structuredClone(prior);
  for (const access of ["viewer", "denied", "unavailable", undefined]) {
    const denied = deriveQueueArrivals({
      access,
      snapshot: { get version() { assert.fail("read protected snapshot"); } },
      selectedStatus: "all",
      previous: prior.state,
      reviewedRequestIds: ["private"],
    });
    expectReset(denied, access === "unavailable" ? "moderator-access-unavailable" : "moderator-access-required");
    expectArrivals(update(denied, current), 0, 0);
  }
  assert.deepEqual(prior, before);
});

test("missing or invalid snapshots and invalid filters withdraw the comparison", () => {
  const start = update(null, snapshot("1", []));
  const current = snapshot("2", [request("private")]);
  const prior = update(start, current);
  const missing = update(prior, null);
  expectReset(missing, "snapshot-unavailable");
  expectArrivals(update(missing, snapshot("12", [request("new")])), 0, 0);
  expectReset(update(prior, current, "unknown"), "invalid-filter");
  for (const invalid of [
    snapshot("3", [request("a"), request("a")]),
    snapshot("3", [request("a"), request("a", "denied")]),
    snapshot("3", [request("a", "unknown")]),
    snapshot("3", [{ ...request("a"), requestedAt: "invalid" }]),
    { ...current, version: 2 },
    { ...current, revision: "03" },
    { ...current, revision: "18446744073709551616" },
  ]) {
    expectReset(update(prior, invalid), "invalid-snapshot");
  }
});

test("counts and history stay within the queue bound across full turnover", () => {
  const rows = Array.from({ length: 50 }, (_, i) => request(`r-${i}`));
  const start = update(null, snapshot("0", []));
  const full = update(start, snapshot("1", rows));
  expectArrivals(full, 50, 0, "50 new drawing requests.");
  const replacement = rows.map((_, i) => request(`s-${i}`));
  const next = update(full, snapshot("2", replacement), "denied");
  expectArrivals(next, 0, 50, "50 new drawing requests hidden by the filter.");
  assert.equal(next.state.pending.length, 50);
  assert.doesNotMatch(JSON.stringify(next.state), /r-\d/);
  expectReset(update(next, snapshot("3", [...rows, request("extra")])), "invalid-snapshot");
});

test("malformed local history cannot advance the queue or acknowledge a request", () => {
  const current = snapshot("2", [request("a")]);
  const prior = update(null, snapshot("1", [request("a")]));
  for (const patch of [
    { revision: "unknown" },
    { revision: "18446744073709551616" },
    { pending: null },
    { pending: [null] },
    { pending: [prior.state.pending[0], prior.state.pending[0]] },
    { pending: Array(51).fill(prior.state.pending[0]) },
  ]) {
    const invalid = { state: { ...prior.state, ...patch } };
    expectReset(update(invalid, current, "pending", ["a"]), "invalid-history");
  }
});

test("malformed and oversized review lists leave the visible count intact", () => {
  const start = update(null, snapshot("0", []));
  const current = snapshot("1", [request("a")]);
  const prior = update(start, current);
  for (const ids of [null, "a", ["a", null], Array(51).fill("a")]) {
    expectArrivals(update(prior, current, "pending", ids), 1, 0);
  }
});

test("arrival feedback leaves the input, selected request and queue actions alone", () => {
  const start = update(null, snapshot("10", [request("z")]));
  const input = {
    access: "moderator",
    selectedStatus: "pending",
    selection: { state: "selected", boardId: "board-a", lineageId: "lineage-a", requestId: "z" },
    snapshot: snapshot("11", [request("z"), request("a")]),
    previous: start.state,
  };
  const copy = structuredClone(input);
  const before = deriveRequestQueue(input);
  const result = deriveQueueArrivals(input);
  expectArrivals(result, 1, 0, "1 new drawing request.");
  assert.deepEqual(Object.keys(result).sort(), ["announcement", "counts", "state", "status"]);
  assert.deepEqual(input, copy);
  assert.deepEqual(deriveRequestQueue(input), before);
  assert.deepEqual(before.actionableTarget, { requestId: "z" });
});
