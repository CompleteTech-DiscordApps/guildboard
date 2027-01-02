import assert from "node:assert/strict";
import { test } from "node:test";
import { generation, retireMember, transition } from "../../packages/auth/src/grants.ts";

const MAX = (1n << 64n) - 1n;
const guild = 7n;
const board = 11n;
const state = () => ({
  guild: "guild",
  board: "board",
  lineage: "lineage",
  epoch: 1n,
  mode: "moderated",
  lockdown: false,
  boardGeneration: board,
  requests: [],
  grants: [],
  usedRequestIds: [],
  lastRequests: {},
});
const context = (actor, member, expected) => ({
  actor,
  guild: "guild",
  board: "board",
  lineage: "lineage",
  now: 100000,
  guildGeneration: guild,
  memberGeneration: member,
  expectedGeneration: expected,
  read: true,
  moderate: false,
  editRestricted: false,
  actionRestricted: false,
  target: { exists: true, member: true, moderate: false, read: true, editRestricted: false },
  auditAvailable: true,
});

// This models only the decisions and allocation values, not deletion or storage.
test("retirement floor fences old authority while leaving live members unchanged", () => {
  let floor = 2n;
  const members = { high: 9n, low: 5n };
  const old = Object.fromEntries(
    Object.entries(members).map(([name, m]) => [
      name,
      { guild: generation(guild, 0n, m), board: generation(guild, board, m) },
    ]),
  );

  floor = retireMember(floor, members.high);
  assert.equal(floor, 10n);
  assert.equal(generation(guild, 0n, members.low), old.low.guild);
  assert.equal(generation(guild, board, members.low), old.low.board);
  const highReturn = floor;
  const highReturnGuild = generation(guild, 0n, highReturn);
  const highReturnBoard = generation(guild, board, highReturn);

  floor = retireMember(floor, members.low);
  assert.equal(floor, 10n);
  assert.equal(generation(guild, 0n, highReturn), highReturnGuild);
  assert.equal(generation(guild, board, highReturn), highReturnBoard);
  const lowReturn = floor;

  for (const [name, member] of Object.entries({ high: highReturn, low: lowReturn })) {
    const freshGuild = generation(guild, 0n, member);
    const freshBoard = generation(guild, board, member);
    assert.ok(freshGuild > old[name].guild);
    assert.ok(freshBoard > old[name].board);
    const before = state();
    const snapshot = structuredClone(before);
    const command = { kind: "submit", requestId: `request-${name}` };
    const stale = transition(before, context(name, member, old[name].board), command);
    assert.equal(stale.outcome, "POLICY_STALE");
    assert.deepEqual(stale.state, snapshot);
    assert.deepEqual(before, snapshot);
    const fresh = transition(before, context(name, member, freshBoard), command);
    assert.equal(fresh.outcome, "ALLOW");
    assert.deepEqual(fresh.state.requests, [
      { id: command.requestId, user: name, epoch: 1n, at: 100000 },
    ]);
  }
});

test("bigint precision, member exhaustion and sum overflow fail closed", () => {
  const adjacent = 9007199254740992n;
  assert.equal(retireMember(adjacent, adjacent), adjacent + 1n);
  assert.equal(retireMember(adjacent + 1n, adjacent), adjacent + 1n);
  assert.equal(generation(0n, 0n, adjacent + 1n) - generation(0n, 0n, adjacent), 1n);
  assert.equal(retireMember(0n, MAX), null);
  assert.equal(retireMember(MAX, MAX - 1n), MAX);
  assert.equal(generation(1n, 0n, MAX - 1n), MAX);
  assert.equal(generation(1n, 1n, MAX - 1n), null);
  const before = state();
  const snapshot = structuredClone(before);
  const result = transition(before, context("member", MAX, MAX), {
    kind: "submit",
    requestId: "overflow",
  });
  assert.equal(result.outcome, "DEPENDENCY_UNAVAILABLE");
  assert.deepEqual(result.state, snapshot);
  assert.deepEqual(before, snapshot);
});
