"""Serial offline evidence for stale edits and commands across a mode ABA."""

from dataclasses import replace
from pathlib import Path
import sys
import unittest


REPOSITORY = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY / "tests" / "research"))

from t6_board_modes_fixture import Access, Scope, State, can_edit, transition


class ModeRoundTripStaleIntentTests(unittest.TestCase):
    def access_for(self, state, role, **changes):
        return replace(
            Access(
                state.scope,
                "alice",
                role,
                state.policy_generation,
                session_valid=True,
                read_allowed=True,
                edit_allowed=True,
                control_allowed=role in ("moderator", "administrator"),
            ),
            **changes,
        )

    def command_for(self, state, mode):
        return {
            "version": 1,
            "guild_id": state.scope.guild_id,
            "board_id": state.scope.board_id,
            "expected_revision": state.revision,
            "expected_policy_generation": state.policy_generation,
            "mode": mode,
            "presenter_id": state.presenter_id,
        }

    def assert_refused_without_change(self, state, access, command, expected):
        result, status = transition(state, access, command)
        self.assertEqual(status, expected)
        self.assertIs(result, state)
        self.assertEqual(result, state)

    def test_open_lock_open_does_not_revive_original_writer_or_command(self):
        scope = Scope("guild-a", "board-a")
        original = State(scope, mode="open", revision=31, policy_generation=70,
                         mode_epoch=12)
        original_writer = self.access_for(original, "writer")
        self.assertTrue(can_edit(original, original_writer, 31, 70))

        # These intents remain unchanged while the board leaves and returns to open.
        pending_mode_command = self.command_for(original, "locked")
        original_writer_revision = original.revision
        original_writer_generation = original.policy_generation

        first_control = self.access_for(original, "moderator")
        locked, status = transition(
            original, first_control, self.command_for(original, "locked")
        )
        self.assertEqual(status, "OK")
        self.assertEqual((locked.mode, locked.revision, locked.policy_generation),
                         ("locked", 32, 71))
        self.assertFalse(can_edit(locked, original_writer,
                                  original_writer_revision, original_writer_generation))

        # Fresh access facts with only the old command generation still fail stale.
        refreshed_at_lock = self.access_for(locked, "moderator")
        self.assert_refused_without_change(
            locked, refreshed_at_lock, pending_mode_command, "POLICY_STALE"
        )
        generation_refreshed_old_revision = {
            **pending_mode_command,
            "expected_policy_generation": locked.policy_generation,
        }
        self.assert_refused_without_change(
            locked, refreshed_at_lock, generation_refreshed_old_revision, "CONFLICT"
        )

        second_control = self.access_for(locked, "administrator")
        reopened, status = transition(
            locked, second_control, self.command_for(locked, "open")
        )
        self.assertEqual(status, "OK")
        self.assertEqual((reopened.mode, reopened.revision, reopened.policy_generation),
                         ("open", 33, 72))

        # The visible mode matches the original decision, but its facts are retired.
        refreshed_writer = self.access_for(reopened, "writer")
        self.assertFalse(can_edit(reopened, original_writer,
                                  original_writer_revision, original_writer_generation))
        self.assertTrue(can_edit(reopened, refreshed_writer,
                                 reopened.revision, reopened.policy_generation))

        refreshed_after_round_trip = self.access_for(reopened, "moderator")
        self.assert_refused_without_change(
            reopened, refreshed_after_round_trip, pending_mode_command, "POLICY_STALE"
        )
        current_generation_old_revision = {
            **pending_mode_command,
            "expected_policy_generation": reopened.policy_generation,
        }
        self.assert_refused_without_change(
            reopened, refreshed_after_round_trip, current_generation_old_revision, "CONFLICT"
        )

        fully_refreshed_command = self.command_for(reopened, "locked")
        final, status = transition(
            reopened,
            self.access_for(reopened, "moderator"),
            fully_refreshed_command,
        )
        self.assertEqual(status, "OK")
        self.assertEqual((final.mode, final.revision, final.policy_generation),
                         ("locked", 34, 73))
        self.assertEqual(original.mode, "open")
        self.assertEqual((original.revision, original.policy_generation), (31, 70))


if __name__ == "__main__":
    unittest.main()
