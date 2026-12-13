"""Offline contract cases for the T6 board-mode transition fixture."""

from dataclasses import replace
from itertools import product
import unittest

from t6_board_modes_fixture import (
    Access, Scope, State, can_edit, can_publish_viewport, transition,
)


SCOPE = Scope("guild-a", "board-a")
MAX_COUNTER = (1 << 64) - 1
ROLES = ("viewer", "writer", "moderator", "administrator")
MODES = ("moderated", "open", "locked", "request-to-draw")


def command_for(state, **changes):
    return {
        "version": 1,
        "guild_id": state.scope.guild_id,
        "board_id": state.scope.board_id,
        "expected_revision": state.revision,
        "expected_policy_generation": state.policy_generation,
        "mode": state.mode,
        "presenter_id": state.presenter_id,
        **changes,
    }


def access_for(state, **changes):
    return replace(
        Access(
            state.scope, "alice", "moderator", state.policy_generation,
            session_valid=True, read_allowed=True, edit_allowed=True, control_allowed=True,
        ),
        **changes,
    )


def edit_now(state, access):
    return can_edit(state, access, state.revision, state.policy_generation)


class BoardModeContractTests(unittest.TestCase):
    def assert_denied(self, state, access, command, code):
        after, actual = transition(state, access, command)
        self.assertEqual(actual, code)
        self.assertIs(after, state)

    def commit(self, state, access, **changes):
        after, code = transition(state, access, command_for(state, **changes))
        self.assertEqual(code, "OK")
        return after

    def test_each_base_mode_accepts_every_authorized_desired_mode(self):
        for old_mode, new_mode, actor_role in product(MODES, MODES, ("moderator", "administrator")):
            with self.subTest(old_mode=old_mode, new_mode=new_mode, actor_role=actor_role):
                state = State(SCOPE, mode=old_mode, revision=10, policy_generation=20, mode_epoch=8)
                result = self.commit(state, access_for(state, role=actor_role), mode=new_mode)
                epoch = 11 if old_mode != new_mode else 8
                self.assertEqual(result, State(SCOPE, mode=new_mode, revision=11,
                                              policy_generation=21, mode_epoch=epoch))
                self.assertEqual(state, State(SCOPE, mode=old_mode, revision=10,
                                              policy_generation=20, mode_epoch=8))

    def test_edit_matrix_is_independent_of_presentation(self):
        ordinary_editors = {
            "moderated": {"moderator", "administrator"},
            "open": {"writer", "moderator", "administrator"},
            "locked": set(),
            "request-to-draw": {"moderator", "administrator"},
        }
        for mode, role, presenting, granted in product(MODES, ROLES, (False, True), (False, True)):
            with self.subTest(mode=mode, role=role, presenting=presenting, granted=granted):
                state = State(SCOPE, mode=mode, revision=7, policy_generation=13,
                              mode_epoch=4, presenter_id="alice" if presenting else None)
                access = access_for(state, role=role, grant_epoch=4 if granted else None)
                allowed = role in ordinary_editors[mode] or (mode == "request-to-draw" and granted)
                self.assertEqual(edit_now(state, access), allowed)

    def test_only_explicit_scoped_control_can_change_mode_or_presenter(self):
        state = State(SCOPE, mode="locked")
        for changes in ({"role": "viewer"}, {"role": "writer"}, {"role": "unknown"},
                        {"role": "administrator", "control_allowed": False}):
            with self.subTest(changes=changes):
                access = access_for(state, **changes)
                self.assert_denied(state, access, command_for(state, mode="open"), "FORBIDDEN")

        intent = command_for(state, presenter_id="bob")
        for eligible in (None, "carol"):
            with self.subTest(eligible=eligible):
                self.assert_denied(state, access_for(state, eligible_presenter_id=eligible),
                                   intent, "FORBIDDEN")
        designator = access_for(state, eligible_presenter_id="bob")
        designated = self.commit(state, designator, presenter_id="bob")
        self.assertEqual(designated.presenter_id, "bob")
        self.assertEqual(designated.mode, "locked")
        revoked = self.commit(designated, access_for(designated), presenter_id=None)
        self.assertIsNone(revoked.presenter_id)

    def test_missing_session_read_or_scope_returns_generic_denial(self):
        state = State(SCOPE, mode="open", revision=3, policy_generation=7)
        intent = command_for(state, mode="locked")
        self.assert_denied(state, access_for(state, session_valid=False), intent, "UNAUTHENTICATED")
        self.assert_denied(state, access_for(state, read_allowed=False), intent, "NOT_FOUND")

        for scope in (Scope("guild-b", "board-a"), Scope("guild-a", "board-b")):
            with self.subTest(scope=scope):
                self.assert_denied(state, access_for(state, scope=scope), intent, "NOT_FOUND")
                foreign_intent = {**intent, "guild_id": scope.guild_id, "board_id": scope.board_id}
                self.assert_denied(state, access_for(state), foreign_intent, "NOT_FOUND")

    def test_malformed_inputs_fail_without_committing(self):
        state = State(SCOPE, revision=1, policy_generation=1)
        access = access_for(state)
        valid = command_for(state)
        self.assert_denied(state, access, None, "INVALID_MESSAGE")
        self.assert_denied(state, access, list(valid.items()), "INVALID_MESSAGE")
        for key in valid:
            with self.subTest(missing=key):
                self.assert_denied(state, access, {k: v for k, v in valid.items() if k != key},
                                   "INVALID_MESSAGE")

        invalid_fields = {
            "version": (True, "1", 1.0),
            "guild_id": ("", "g" * 65, "guild a"),
            "board_id": (123, "b" * 65, "bøard"),
            "expected_revision": (True, -1, MAX_COUNTER + 1, "1"),
            "expected_policy_generation": (True, -1, MAX_COUNTER + 1, "1"),
            "mode": ("presentation", "unknown", []),
            "presenter_id": ("", "alice/bob", "a" * 65, False),
            "role": ("administrator",),
        }
        for key, values in invalid_fields.items():
            for value in values:
                with self.subTest(key=key, value=value):
                    self.assert_denied(state, access, {**valid, key: value}, "INVALID_MESSAGE")
        self.assert_denied(state, access, {**valid, "version": 2}, "UNSUPPORTED_VERSION")

    def test_exhausted_counters_stop_without_wrapping(self):
        for revision, generation in ((MAX_COUNTER, 0), (0, MAX_COUNTER), (MAX_COUNTER, MAX_COUNTER)):
            with self.subTest(revision=revision, generation=generation):
                state = State(SCOPE, revision=revision, policy_generation=generation)
                self.assert_denied(
                    state, access_for(state), command_for(state), "DEPENDENCY_UNAVAILABLE",
                )

        almost_full = State(SCOPE, revision=MAX_COUNTER - 1, policy_generation=MAX_COUNTER - 1)
        full = self.commit(almost_full, access_for(almost_full), mode="locked")
        self.assertEqual((full.revision, full.policy_generation, full.mode_epoch),
                         (MAX_COUNTER, MAX_COUNTER, MAX_COUNTER))

    def test_concurrent_mode_change_and_designation_have_one_winner(self):
        start = State(SCOPE, revision=5, policy_generation=11)
        moderator = access_for(start, eligible_presenter_id="bob")
        lock = command_for(start, mode="locked")
        designate = command_for(start, presenter_id="bob")
        for first, second in ((lock, designate), (designate, lock)):
            with self.subTest(first=first):
                accepted, status = transition(start, moderator, first)
                self.assertEqual(status, "OK")
                self.assertEqual(accepted.mode, first["mode"])
                self.assertEqual(accepted.presenter_id, first["presenter_id"])
                self.assertEqual((accepted.revision, accepted.policy_generation), (6, 12))
                fresh = access_for(accepted, eligible_presenter_id="bob")
                self.assert_denied(accepted, fresh, second, "POLICY_STALE")
                stale_revision = {**second, "expected_policy_generation": accepted.policy_generation}
                self.assert_denied(accepted, fresh, stale_revision, "CONFLICT")

    def test_policy_change_without_mode_change_fences_edit_and_control(self):
        prior = State(SCOPE, mode="open", revision=1, policy_generation=1)
        stale = access_for(prior)
        current = replace(prior, policy_generation=2)
        fresh = access_for(current)
        self.assertTrue(edit_now(prior, stale))
        self.assertTrue(edit_now(current, fresh))
        self.assertFalse(edit_now(current, stale))
        self.assertFalse(can_edit(current, fresh, prior.revision, prior.policy_generation))
        self.assertFalse(can_edit(current, fresh, True, current.policy_generation))
        self.assertFalse(can_edit(prior, stale, prior.revision, True))
        self.assert_denied(current, stale, command_for(current), "POLICY_STALE")
        self.assert_denied(current, fresh, command_for(prior), "POLICY_STALE")

    def test_denied_current_edit_facts_cannot_be_overridden_by_presentation_or_grant(self):
        state = State(SCOPE, mode="request-to-draw", revision=4, policy_generation=7,
                      mode_epoch=3, presenter_id="alice")
        eligible = access_for(state, role="viewer", grant_epoch=state.mode_epoch)
        self.assertTrue(edit_now(state, eligible))
        for changes in ({"session_valid": False}, {"read_allowed": False}, {"edit_allowed": False},
                        {"scope": Scope("guild-a", "board-b")}, {"scope": Scope("guild-b", "board-a")},
                        {"role": "unknown"}):
            with self.subTest(changes=changes):
                self.assertFalse(edit_now(state, replace(eligible, **changes)))
        self.assertFalse(can_edit(state, eligible, state.revision - 1, state.policy_generation))

    def test_grant_survives_presentation_but_never_leaving_draw_mode(self):
        start = State(SCOPE)
        draw = self.commit(start, access_for(start), mode="request-to-draw")
        grant = access_for(draw, role="viewer", grant_epoch=draw.mode_epoch)
        self.assertTrue(edit_now(draw, grant))

        presentation = self.commit(draw, access_for(draw, eligible_presenter_id="alice"),
                                   presenter_id="alice")
        self.assertEqual(presentation.mode_epoch, draw.mode_epoch)
        self.assertFalse(edit_now(presentation, grant))
        fresh_grant = replace(grant, policy_generation=presentation.policy_generation)
        self.assertTrue(edit_now(presentation, fresh_grant))

        locked = self.commit(presentation, access_for(presentation), mode="locked", presenter_id=None)
        self.assertFalse(edit_now(locked, replace(grant, policy_generation=locked.policy_generation)))
        reentered = self.commit(locked, access_for(locked), mode="request-to-draw")
        self.assertNotEqual(reentered.mode_epoch, grant.grant_epoch)
        old_epoch = replace(grant, policy_generation=reentered.policy_generation)
        self.assertFalse(edit_now(reentered, old_epoch))
        new_grant = access_for(reentered, role="viewer", grant_epoch=reentered.mode_epoch)
        self.assertTrue(edit_now(reentered, new_grant))

    def test_only_current_readable_presenter_can_publish_current_epoch(self):
        start = State(SCOPE, mode="locked")
        designator = access_for(start, eligible_presenter_id="alice")
        presenting = self.commit(start, designator, presenter_id="alice")
        viewer = access_for(presenting, role="viewer")
        self.assertTrue(can_publish_viewport(presenting, viewer, presenting.revision))
        self.assertFalse(edit_now(presenting, viewer))

        for changes in ({"actor_id": "bob"}, {"session_valid": False}, {"read_allowed": False},
                        {"policy_generation": start.policy_generation}, {"role": "unknown"},
                        {"scope": Scope("guild-b", "board-a")}, {"scope": Scope("guild-a", "board-b")}):
            with self.subTest(changes=changes):
                denied = replace(viewer, **changes)
                self.assertFalse(can_publish_viewport(presenting, denied, presenting.revision))
        self.assertFalse(can_publish_viewport(presenting, viewer, True))
        revoked = self.commit(presenting, access_for(presenting), presenter_id=None)
        fresh = access_for(revoked, role="viewer")
        self.assertFalse(can_publish_viewport(revoked, fresh, revoked.revision))
        designator = access_for(revoked, eligible_presenter_id="alice")
        reassigned = self.commit(revoked, designator, presenter_id="alice")
        current = access_for(reassigned, role="viewer")
        self.assertFalse(can_publish_viewport(reassigned, current, presenting.revision))
        self.assertTrue(can_publish_viewport(reassigned, current, reassigned.revision))


if __name__ == "__main__":
    unittest.main()
