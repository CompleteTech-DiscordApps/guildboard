"""Serial fixture coverage for competing replacements of an active presenter."""

from dataclasses import replace
import unittest

from t6_board_modes_fixture import Access, Scope, State, can_publish_viewport, transition


class PresenterHandoffTests(unittest.TestCase):
    def assert_publication(self, state, previous_revision, presenter):
        for actor in ("alice", "bob", "carol"):
            reader = Access(state.scope, actor, "viewer", state.policy_generation,
                            session_valid=True, read_allowed=True)
            with self.subTest(actor=actor, revision=state.revision):
                self.assertFalse(can_publish_viewport(state, reader, previous_revision))
                self.assertEqual(can_publish_viewport(state, reader, state.revision),
                                 actor == presenter)

    def assert_refused(self, state, access, command, expected):
        result, status = transition(state, access, command)
        self.assertEqual(status, expected)
        self.assertIs(result, state)
        self.assertEqual(result, state)

    def test_competing_replacements_and_refreshed_retry(self):
        scope = Scope("guild-a", "board-a")
        base = State(scope, mode="open", revision=7, policy_generation=19,
                     mode_epoch=3, presenter_id="alice")
        controllers = {
            "bob": Access(scope, "moderator-a", "moderator", 19,
                          session_valid=True, read_allowed=True, control_allowed=True,
                          eligible_presenter_id="bob"),
            "carol": Access(scope, "moderator-b", "administrator", 19,
                            session_valid=True, read_allowed=True, control_allowed=True,
                            eligible_presenter_id="carol"),
        }
        commands = {
            target: {"version": 1, "guild_id": scope.guild_id, "board_id": scope.board_id,
                     "expected_revision": 7, "expected_policy_generation": 19,
                     "mode": "open", "presenter_id": target}
            for target in controllers
        }
        self.assert_publication(base, 6, "alice")
        for winner, loser in (("bob", "carol"), ("carol", "bob")):
            with self.subTest(winner=winner):
                first, status = transition(base, controllers[winner], commands[winner])
                self.assertEqual(status, "OK")
                self.assertEqual(first, State(scope, mode="open", revision=8,
                                              policy_generation=20, mode_epoch=3,
                                              presenter_id=winner))
                self.assert_publication(first, base.revision, winner)

                self.assert_refused(first, controllers[loser], commands[loser], "POLICY_STALE")
                fresh_access = replace(controllers[loser], policy_generation=20)
                policy_only = {**commands[loser], "expected_policy_generation": 20}
                self.assert_refused(first, fresh_access, policy_only, "CONFLICT")

                refreshed = {**policy_only, "expected_revision": 8}
                ineligible = replace(fresh_access, eligible_presenter_id=None)
                self.assert_refused(first, ineligible, refreshed, "FORBIDDEN")
                self.assert_publication(first, base.revision, winner)

                second, status = transition(first, fresh_access, refreshed)
                self.assertEqual(status, "OK")
                self.assertEqual(second, State(scope, mode="open", revision=9,
                                               policy_generation=21, mode_epoch=3,
                                               presenter_id=loser))
                self.assert_publication(second, first.revision, loser)
                self.assertEqual(base, State(scope, mode="open", revision=7,
                                              policy_generation=19, mode_epoch=3,
                                              presenter_id="alice"))


if __name__ == "__main__":
    unittest.main()
