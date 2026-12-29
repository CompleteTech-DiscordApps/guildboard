"""Offline evidence for accepted mode counters beyond JS safe integers."""

import importlib.util
from pathlib import Path
import unittest


REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURE_PATH = REPO_ROOT / "tests" / "research" / "t6_board_modes_fixture.py"
SPEC = importlib.util.spec_from_file_location("t6_board_modes_fixture", FIXTURE_PATH)
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


class ModeJournalCounterContinuityTests(unittest.TestCase):
    def exercise_counter_exhaustion(self, revision_first):
        if revision_first:
            initial_revision = fixture.MAX_COUNTER - 4
            initial_generation = fixture.MAX_COUNTER - 11
        else:
            initial_revision = fixture.MAX_COUNTER - 11
            initial_generation = fixture.MAX_COUNTER - 4

        scope = fixture.Scope("guild", "board")
        state = fixture.State(
            scope,
            mode="moderated",
            revision=initial_revision,
            policy_generation=initial_generation,
            mode_epoch=initial_revision - 3,
        )
        history = [state]
        accepted_modes = ("open", "locked", "moderated", "open")

        for index, selected_mode in enumerate(accepted_modes):
            access = fixture.Access(
                scope,
                "moderator",
                "moderator",
                state.policy_generation,
                session_valid=True,
                read_allowed=True,
                control_allowed=True,
            )
            command = {
                "version": 1,
                "guild_id": scope.guild_id,
                "board_id": scope.board_id,
                "expected_revision": state.revision,
                "expected_policy_generation": state.policy_generation,
                "mode": selected_mode,
                "presenter_id": None,
            }

            if index == 2:
                refused_access = fixture.replace(access, control_allowed=False)
                refused, result = fixture.transition(state, refused_access, command)
                self.assertEqual(result, "FORBIDDEN")
                self.assertIs(refused, state)
                self.assertEqual(len(history), 3)

            earlier_values = tuple(history)
            previous = state
            state, result = fixture.transition(state, access, command)
            self.assertEqual(result, "OK")
            self.assertEqual(state.revision, previous.revision + 1)
            self.assertEqual(state.policy_generation, previous.policy_generation + 1)
            self.assertEqual(
                state.mode_epoch,
                state.revision if selected_mode != previous.mode else previous.mode_epoch,
            )
            self.assertEqual(tuple(history), earlier_values)
            history.append(state)

        # The fourth accepted selection reaches MAX_COUNTER in exactly one
        # counter. Every saved immutable state still has its original values.
        exhausted_counter = "revision" if revision_first else "policy_generation"
        self.assertEqual(getattr(state, exhausted_counter), fixture.MAX_COUNTER)
        saved_values = tuple(
            (item.mode, item.revision, item.policy_generation, item.mode_epoch)
            for item in history
        )

        access = fixture.Access(
            scope,
            "moderator",
            "moderator",
            state.policy_generation,
            session_valid=True,
            read_allowed=True,
            control_allowed=True,
        )
        command = {
            "version": 1,
            "guild_id": scope.guild_id,
            "board_id": scope.board_id,
            "expected_revision": state.revision,
            "expected_policy_generation": state.policy_generation,
            "mode": "locked",
            "presenter_id": None,
        }
        refused, result = fixture.transition(state, access, command)
        self.assertEqual(result, "DEPENDENCY_UNAVAILABLE")
        self.assertIs(refused, state)
        self.assertEqual(history[-1], state)
        self.assertEqual(
            tuple(
                (item.mode, item.revision, item.policy_generation, item.mode_epoch)
                for item in history
            ),
            saved_values,
        )

    def test_revision_reaches_maximum_before_generation(self):
        self.exercise_counter_exhaustion(revision_first=True)

    def test_generation_reaches_maximum_before_revision(self):
        self.exercise_counter_exhaustion(revision_first=False)


if __name__ == "__main__":
    unittest.main()
