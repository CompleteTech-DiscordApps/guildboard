import assert from "node:assert/strict";
import test from "node:test";
import { decide } from "@guildboard/auth";
import { createDiscordFixtures, createFakeDiscord } from "../support/discord.mjs";

const actions = ["read", "edit", "policy.inspect"];

function createAdapter({ authority, fixture, nowMs, session }) {
  const admitted = [];

  return {
    admitted,
    decide(action, board) {
      let membership;
      let factsKnown = true;
      try {
        membership = authority.lookupMember(session, board.guildId);
      } catch (error) {
        if (error.code === "MEMBERSHIP_DENIED" || error.code === "INVALID_SESSION") {
          membership = null;
        } else if (error.code === "DEPENDENCY_UNAVAILABLE" || error.code === "RATE_LIMITED") {
          factsKnown = false;
          membership = null;
        } else {
          throw error;
        }
      }

      const result = decide({
        action,
        scope: "board",
        validation: "ok",
        time: nowMs(),
        sessionDeadline: 500,
        sessionLive: true,
        scopeMatches: board.id === fixture.boards.subject.id,
        factsKnown,
        member: membership !== null,
        // Board visibility comes from the trusted board fixture, separately from membership.
        visible: board.visible,
        roles: membership?.roles ?? [],
        mappings: [
          { role: "editor", level: "writer" },
          { role: "moderator", level: "moderator" },
        ],
        // These are trusted policy inputs, not claims copied from membership evidence.
        restrictions: board.restrictions,
        lockdown: board.lockdown,
        receipt: "absent",
        coverage: true,
        activeLineage: true,
        generationMatches: true,
        target: "ok",
        targetAllowed: true,
        actionAllowed: true,
        receiptVisible: true,
        restrictionKind: null,
        modeAllowsEdit: board.modeAllowsEdit,
        objectEditsAllowed: true,
        state: "ok",
        auditAvailable: true,
      });

      if (result === "ALLOW") admitted.push({ action, guildId: board.guildId, boardId: board.id });
      return result;
    },
  };
}

function checkActions(adapter, board, expected) {
  assert.deepEqual(actions.map((action) => adapter.decide(action, board)), expected);
}

test("fresh fake membership evidence controls policy decisions across revocation and outage", () => {
  let now = 100;
  const fixture = createDiscordFixtures();
  const authority = createFakeDiscord({ fixture, nowMs: () => now, sessionTtlMs: 400 });
  authority.issueCode("editor", fixture.actors.editor.id, 200);
  authority.issueCode("moderator", fixture.actors.moderator.id, 200);
  authority.issueCode("foreign", fixture.actors.foreign.id, 200);

  const editorSession = authority.exchangeCode("editor");
  const moderatorSession = authority.exchangeCode("moderator");
  const foreignSession = authority.exchangeCode("foreign");
  const subjectBoard = {
    ...fixture.boards.subject,
    visible: true,
    restrictions: [],
    lockdown: false,
    modeAllowsEdit: true,
  };
  const foreignBoard = {
    ...fixture.boards.foreign,
    visible: true,
    restrictions: [],
    lockdown: false,
    modeAllowsEdit: true,
  };
  assert.equal(subjectBoard.id, foreignBoard.id, "guilds deliberately share a board selector");
  assert.notEqual(subjectBoard.guildId, foreignBoard.guildId);

  const editor = createAdapter({ authority, fixture, nowMs: () => now, session: editorSession });
  const moderator = createAdapter({ authority, fixture, nowMs: () => now, session: moderatorSession });
  const foreign = createAdapter({ authority, fixture, nowMs: () => now, session: foreignSession });

  checkActions(editor, subjectBoard, ["ALLOW", "ALLOW", "FORBIDDEN"]);
  const editorEffects = editor.admitted.length;
  assert.equal(editorEffects, 2);

  authority.removeRole(fixture.guilds.subject, fixture.actors.editor.id);
  checkActions(editor, subjectBoard, ["FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]);
  assert.equal(editor.admitted.length, editorEffects, "role removal admits no effects");

  authority.removeMember(fixture.guilds.subject, fixture.actors.editor.id);
  checkActions(editor, subjectBoard, ["NOT_FOUND", "NOT_FOUND", "NOT_FOUND"]);
  assert.equal(editor.admitted.length, editorEffects, "membership loss admits no effects");

  authority.setFault("unavailable");
  checkActions(editor, subjectBoard, [
    "DEPENDENCY_UNAVAILABLE",
    "DEPENDENCY_UNAVAILABLE",
    "DEPENDENCY_UNAVAILABLE",
  ]);
  assert.equal(editor.admitted.length, editorEffects, "unavailable evidence admits no effects");
  authority.setFault(null);

  // The colliding selector does not let a subject-guild member enter the other guild.
  const crossGuild = createAdapter({
    authority,
    fixture,
    nowMs: () => now,
    session: moderatorSession,
  });
  checkActions(crossGuild, foreignBoard, ["NOT_FOUND", "NOT_FOUND", "NOT_FOUND"]);
  assert.deepEqual(crossGuild.admitted, []);

  // A separately authorized actor remains usable in the subject guild and in the foreign guild.
  checkActions(moderator, subjectBoard, ["ALLOW", "ALLOW", "ALLOW"]);
  assert.equal(moderator.admitted.length, 3);
  checkActions(foreign, foreignBoard, ["ALLOW", "ALLOW", "FORBIDDEN"]);
  assert.equal(foreign.admitted.length, 2);

  // The fake authority expires sessions at the exact deadline, even when membership is unavailable.
  now = 500;
  authority.setFault("unavailable");
  checkActions(moderator, subjectBoard, [
    "UNAUTHENTICATED",
    "UNAUTHENTICATED",
    "UNAUTHENTICATED",
  ]);
  assert.equal(moderator.admitted.length, 3, "expiry admits no new effects");
  authority.setFault(null);
  checkActions(moderator, subjectBoard, [
    "UNAUTHENTICATED",
    "UNAUTHENTICATED",
    "UNAUTHENTICATED",
  ]);
  assert.equal(moderator.admitted.length, 3, "expired session remains denied after recovery");
});
