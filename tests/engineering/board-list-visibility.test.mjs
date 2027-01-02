import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertBoardListSelectionVisibility,
  assertMembershipChangesApplyBetweenCalls,
  assertUnavailableEvidenceFailsClosed,
  createBoardListVisibilityFixture,
  createSyntheticBoardReader,
  expectedVisibleBoardIds,
} from "../support/board-list-visibility.mjs";

const primaryViewer = (fixture) => ({
  guildId: fixture.guilds.primary,
  actorId: fixture.actors.viewer,
});

test("list membership matches direct selection under explicit same-ID guild grants", async () => {
  const fixture = createBoardListVisibilityFixture();
  const reader = createSyntheticBoardReader(fixture);
  const result = await assertBoardListSelectionVisibility({ fixture, reader });

  assert.deepEqual(result.visibleBoardIds, ["board-moderator", "board-shared"]);
  assert.equal(result.listCount, 2);
  assert.deepEqual(
    expectedVisibleBoardIds(fixture, {
      guildId: fixture.guilds.secondary,
      actorId: fixture.actors.viewer,
    }),
    ["board-shared"],
  );
});

test("a moderator and a viewer receive different independently derived board sets", async () => {
  const fixture = createBoardListVisibilityFixture();
  const moderatorReader = createSyntheticBoardReader(fixture);
  const moderator = await assertBoardListSelectionVisibility({
    fixture,
    reader: moderatorReader,
    actorId: fixture.actors.moderator,
  });
  assert.deepEqual(moderator.visibleBoardIds, ["board-hidden", "board-moderator", "board-shared"]);

  const viewerReader = createSyntheticBoardReader(fixture);
  const viewer = await assertBoardListSelectionVisibility({ fixture, reader: viewerReader });
  assert.deepEqual(viewer.visibleBoardIds, ["board-moderator", "board-shared"]);
});

test("hidden channel defaults cannot be selected, changed, or materialized as boards", async () => {
  const fixture = createBoardListVisibilityFixture();
  const reader = createSyntheticBoardReader(fixture);
  const initial = reader.observeState();

  await assertBoardListSelectionVisibility({
    fixture,
    reader,
    channelId: "channel-hidden-default",
  });

  assert.deepEqual(reader.observeState(), initial);
});

test("a readable same-ID board from another guild cannot replace a listed row", async () => {
  const fixture = createBoardListVisibilityFixture();
  const reader = createSyntheticBoardReader(fixture, { fault: "cross-guild-substitution" });

  await assert.rejects(
    assertBoardListSelectionVisibility({ fixture, reader }),
    (error) => error.code === "LIST_MEMBERSHIP_MISMATCH" && error.message === error.code,
  );
});

test("a channel default from another guild is denied even when its board ID is readable", async () => {
  const fixture = createBoardListVisibilityFixture();
  const reader = createSyntheticBoardReader(fixture);

  await assertBoardListSelectionVisibility({
    fixture,
    reader,
    guildId: fixture.guilds.secondary,
    channelId: "channel-readable-default",
  });
});

for (const fault of ["rename-on-denial", "move-default-on-denial"]) {
  test(`a refused selection that mutates state (${fault}) is detected`, async () => {
    const fixture = createBoardListVisibilityFixture();
    const reader = createSyntheticBoardReader(fixture, { fault });
    await assert.rejects(assertBoardListSelectionVisibility({ fixture, reader }), (error) => {
      assert.match(error.message, /^[A-Z_]+$/);
      for (const board of fixture.boards) assert.equal(error.message.includes(board.name), false);
      return true;
    });
  });
}

test("membership changes are applied to list and selection on the next call", async () => {
  const fixture = createBoardListVisibilityFixture();
  const reader = createSyntheticBoardReader(fixture);
  await assertMembershipChangesApplyBetweenCalls({ fixture, reader, ...primaryViewer(fixture) });
});

test("empty visible sets list nothing and deny direct selection", async () => {
  const fixture = createBoardListVisibilityFixture();
  fixture.grants.splice(0, fixture.grants.length);
  const reader = createSyntheticBoardReader(fixture);

  const result = await assertBoardListSelectionVisibility({ fixture, reader });
  assert.deepEqual(result.visibleBoardIds, []);
});

test("unavailable authority evidence fails closed for list and selection", async () => {
  const fixture = createBoardListVisibilityFixture();
  const reader = createSyntheticBoardReader(fixture);

  await assertUnavailableEvidenceFailsClosed({
    reader,
    scope: primaryViewer(fixture),
    boardId: "board-shared",
  });
});

for (const fault of ["omit", "duplicate", "leak"]) {
  test(`incorrect reader (${fault}) is detected without board data in diagnostics`, async () => {
    const fixture = createBoardListVisibilityFixture();
    const reader = createSyntheticBoardReader(fixture, { fault });
    await assert.rejects(assertBoardListSelectionVisibility({ fixture, reader }), (error) => {
      assert.match(error.message, /^[A-Z_]+$/);
      for (const board of fixture.boards) assert.equal(error.message.includes(board.id), false);
      for (const board of fixture.boards) assert.equal(error.message.includes(board.name), false);
      return true;
    });
  });
}
