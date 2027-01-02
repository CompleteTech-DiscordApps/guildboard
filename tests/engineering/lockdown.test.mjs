import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLockdownFixture,
  currentGeneration,
  editDecision,
  readDecision,
  transitionLockdown,
} from "../support/lockdown.mjs";

const MAX = (1n << 64n) - 1n;

function seed(board, suffix) {
  board.requests.push({ id: `request-${suffix}`, user: "viewer", epoch: board.epoch, at: 900 });
  board.grants.push({
    id: `grant-${suffix}`,
    user: "viewer",
    issuer: "moderator",
    epoch: board.epoch,
    issuedAt: 800,
    expiresAt: 10_000,
    state: "active",
    generation: 0n,
  });
}

function command(
  state,
  {
    actor = "moderator",
    scope = "board",
    boardId = "alpha",
    guildId = "guild",
    action = "engage",
    auditAvailable = true,
  } = {},
) {
  return {
    actor,
    scope,
    boardId: scope === "board" ? boardId : undefined,
    guildId,
    action,
    expectedGeneration: currentGeneration(
      state,
      scope,
      scope === "board" ? boardId : undefined,
      guildId,
    ),
    auditAvailable,
  };
}

test("board lockdown clears only its board and fences its grant", () => {
  const state = createLockdownFixture();
  seed(state.boards.alpha, "a");
  seed(state.boards.beta, "b");
  seed(state.boards.control, "c");
  const beforeBeta = structuredClone(state.boards.beta);
  const beforeControl = structuredClone(state.boards.control);

  const result = transitionLockdown(state, command(state));

  assert.equal(result.outcome, "ALLOW");
  assert.equal(result.state.boards.alpha.lockdown, true);
  assert.equal(result.state.boards.alpha.boardGeneration, 1n);
  assert.deepEqual(result.state.boards.alpha.requests, []);
  assert.equal(result.state.boards.alpha.grants[0].state, "revoked");
  assert.deepEqual(result.state.boards.beta, beforeBeta);
  assert.deepEqual(result.state.boards.control, beforeControl);
  assert.equal(state.boards.alpha.lockdown, false, "input state is unchanged");
});

test("guild lockdown atomically cleans both boards and leaves a control guild unchanged", () => {
  const state = createLockdownFixture();
  state.boards.beta.mode = "moderated";
  seed(state.boards.alpha, "a");
  seed(state.boards.beta, "b");
  seed(state.boards.control, "control");
  const controlGuild = structuredClone(state.guilds.control);
  const controlBoard = structuredClone(state.boards.control);

  const result = transitionLockdown(
    state,
    command(state, { actor: "administrator", scope: "guild" }),
  );

  assert.equal(result.outcome, "ALLOW");
  assert.equal(result.state.guilds.guild.generation, 1n);
  for (const boardId of ["alpha", "beta"]) {
    assert.deepEqual(result.state.boards[boardId].requests, []);
    assert.equal(result.state.boards[boardId].grants[0].state, "revoked");
  }
  assert.deepEqual(result.state.guilds.control, controlGuild);
  assert.deepEqual(result.state.boards.control, controlBoard);
});

test("board and guild lockdowns nest independently and do not change ordinary locked mode", () => {
  const state = createLockdownFixture();
  state.boards.alpha.mode = "locked";
  seed(state.boards.alpha, "a");
  seed(state.boards.beta, "b");

  let result = transitionLockdown(state, command(state));
  result = transitionLockdown(
    result.state,
    command(result.state, { actor: "administrator", scope: "guild" }),
  );
  assert.equal(result.state.boards.alpha.lockdown, true);
  assert.equal(result.state.guilds.guild.lockdown, true);
  assert.equal(result.state.boards.alpha.mode, "locked");

  result = transitionLockdown(
    result.state,
    command(result.state, { actor: "administrator", action: "lift" }),
  );
  assert.equal(result.state.boards.alpha.lockdown, false);
  assert.equal(result.state.guilds.guild.lockdown, true);
  assert.equal(result.state.boards.alpha.mode, "locked");
  result = transitionLockdown(
    result.state,
    command(result.state, { actor: "administrator", scope: "guild", action: "lift" }),
  );
  assert.equal(result.state.guilds.guild.lockdown, false);
  assert.equal(result.state.boards.alpha.mode, "locked");
});

test("moderators may engage board lockdown; only administrators may lift or change guild lockdown", () => {
  const state = createLockdownFixture();
  const boardEngage = transitionLockdown(state, command(state));
  assert.equal(boardEngage.outcome, "ALLOW");
  const moderatorBoardLift = transitionLockdown(
    boardEngage.state,
    command(boardEngage.state, { action: "lift" }),
  );
  assert.equal(moderatorBoardLift.outcome, "FORBIDDEN");
  assert.deepEqual(moderatorBoardLift.state, boardEngage.state);

  for (const action of ["engage", "lift"]) {
    const before = structuredClone(state);
    const denied = transitionLockdown(state, command(state, { scope: "guild", action }));
    assert.equal(denied.outcome, "FORBIDDEN");
    assert.deepEqual(denied.state, before);
  }
  const adminLift = transitionLockdown(
    boardEngage.state,
    command(boardEngage.state, { actor: "administrator", action: "lift" }),
  );
  assert.equal(adminLift.outcome, "ALLOW");
});

test("failed audit and exhausted counters leave the entire state unchanged", () => {
  const state = createLockdownFixture();
  const beforeAudit = structuredClone(state);
  const noAudit = transitionLockdown(state, command(state, { auditAvailable: false }));
  assert.equal(noAudit.outcome, "DEPENDENCY_UNAVAILABLE");
  assert.deepEqual(noAudit.state, beforeAudit);

  const exhaustedBoard = createLockdownFixture();
  exhaustedBoard.boards.alpha.boardGeneration = MAX;
  const boardBefore = structuredClone(exhaustedBoard);
  const noBoardCounter = transitionLockdown(exhaustedBoard, command(exhaustedBoard));
  assert.equal(noBoardCounter.outcome, "DEPENDENCY_UNAVAILABLE");
  assert.deepEqual(noBoardCounter.state, boardBefore);

  const exhaustedGuild = createLockdownFixture();
  exhaustedGuild.guilds.guild.generation = MAX;
  const guildBefore = structuredClone(exhaustedGuild);
  const noGuildCounter = transitionLockdown(
    exhaustedGuild,
    command(exhaustedGuild, { actor: "administrator", scope: "guild" }),
  );
  assert.equal(noGuildCounter.outcome, "DEPENDENCY_UNAVAILABLE");
  assert.deepEqual(noGuildCounter.state, guildBefore);
});

test("lockdown and lift keep reads available, stale edits fenced, and old grants revoked", () => {
  const state = createLockdownFixture();
  seed(state.boards.alpha, "a");
  const oldGeneration = currentGeneration(state, "board", "alpha");
  assert.equal(
    editDecision(state, { actor: "viewer", boardId: "alpha", expectedGeneration: oldGeneration }),
    "ALLOW",
  );

  const engaged = transitionLockdown(state, command(state));
  const lockedGeneration = currentGeneration(engaged.state, "board", "alpha");
  assert.equal(
    editDecision(engaged.state, {
      actor: "viewer",
      boardId: "alpha",
      expectedGeneration: oldGeneration,
    }),
    "POLICY_STALE",
  );
  assert.equal(
    editDecision(engaged.state, {
      actor: "viewer",
      boardId: "alpha",
      expectedGeneration: lockedGeneration,
    }),
    "FORBIDDEN",
  );
  assert.equal(readDecision(engaged.state, "alpha"), "ALLOW");

  const lifted = transitionLockdown(
    engaged.state,
    command(engaged.state, { actor: "administrator", action: "lift" }),
  );
  const liftedGeneration = currentGeneration(lifted.state, "board", "alpha");
  assert.equal(
    editDecision(lifted.state, {
      actor: "viewer",
      boardId: "alpha",
      expectedGeneration: oldGeneration,
    }),
    "POLICY_STALE",
  );
  assert.equal(
    editDecision(lifted.state, {
      actor: "viewer",
      boardId: "alpha",
      expectedGeneration: liftedGeneration,
    }),
    "FORBIDDEN",
  );
  assert.equal(lifted.state.boards.alpha.grants[0].state, "revoked");
  assert.equal(readDecision(lifted.state, "alpha"), "ALLOW");
});
