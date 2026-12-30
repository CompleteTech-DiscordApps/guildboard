"""Personal navigation checks for the historical T6 presentation model.

This is synthetic model evidence for GB-T6.03.01.T1, not application or UI
verification.
"""
from dataclasses import replace
import importlib.util
import math
from pathlib import Path
import unittest
from unittest.mock import patch


MODEL_PATH = (
    Path(__file__).resolve().parents[2]
    / "experiments"
    / "t6-presentation"
    / "model.py"
)
SPEC = importlib.util.spec_from_file_location("t6_presentation_model", MODEL_PATH)
model = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(model)


class PersonalNavigationTests(unittest.TestCase):
    def setUp(self):
        self.authority = model.Authority(
            scope=("synthetic-guild", "synthetic-board"),
            revision=3,
            epoch=7,
            mode="moderated",
            presenter="synthetic-presenter",
        )
        self.personal = (125, -240, 1.75)
        self.cached = (-900, 640, 2.5)
        viewer = model.Viewer(self.authority)
        viewer = model.navigate(viewer, self.personal)
        viewer = model.receive(
            viewer,
            model.Packet(
                self.authority.scope,
                self.authority.epoch,
                self.authority.presenter,
                11,
                self.cached,
            ),
        )
        self.viewer = viewer

    def assert_rejected_without_change(self, original, candidate):
        for viewer in (original, model.follow(original)):
            self.assertEqual(model.navigate(viewer, candidate), viewer)

    def test_inclusive_pan_and_zoom_bounds_are_accepted(self):
        cases = (
            ((-1_000_000, 17, 1), (-1_000_000, 17, 1)),
            ((1_000_000, 17, 1), (1_000_000, 17, 1)),
            ((17, -1_000_000, 1), (17, -1_000_000, 1)),
            ((17, 1_000_000, 1), (17, 1_000_000, 1)),
            ((17, 23, 0.1), (17, 23, 0.1)),
            ((17, 23, 10), (17, 23, 10)),
        )
        for view, expected in cases:
            with self.subTest(view=view):
                actual = model.navigate(self.viewer, view)
                self.assertEqual(actual.personal, expected)
                self.assertEqual(actual.displayed, expected)
                self.assertFalse(actual.following)

    def test_adjacent_outside_pan_and_zoom_values_are_rejected(self):
        cases = (
            (math.nextafter(-1_000_000, -math.inf), 0, 1),
            (math.nextafter(1_000_000, math.inf), 0, 1),
            (0, math.nextafter(-1_000_000, -math.inf), 1),
            (0, math.nextafter(1_000_000, math.inf), 1),
            (0, 0, math.nextafter(0.1, -math.inf)),
            (0, 0, math.nextafter(10, math.inf)),
        )
        for view in cases:
            with self.subTest(view=view):
                self.assert_rejected_without_change(self.viewer, view)

    def test_nonfinite_numbers_and_booleans_in_each_position_are_rejected(self):
        cases = (
            (math.nan, 0, 1),
            (math.inf, 0, 1),
            (-math.inf, 0, 1),
            (0, math.nan, 1),
            (0, math.inf, 1),
            (0, -math.inf, 1),
            (0, 0, math.nan),
            (0, 0, math.inf),
            (0, 0, -math.inf),
            (True, 0, 1),
            (0, False, 1),
            (0, 0, True),
        )
        for view in cases:
            with self.subTest(view=view):
                self.assert_rejected_without_change(self.viewer, view)

    def test_wrong_arity_and_mutable_list_are_rejected_without_side_effects(self):
        for view in ((1, 2), (1, 2, 3, 4), ()):
            with self.subTest(view=view):
                self.assert_rejected_without_change(self.viewer, view)

        rejected = [31, 42, 1.25]
        self.assert_rejected_without_change(self.viewer, rejected)
        rejected[:] = [900_000, -800_000, 9]
        self.assertEqual(self.viewer.personal, self.personal)
        self.assertEqual(self.viewer.displayed, self.personal)
        self.assertEqual(self.viewer.presenter_view, self.cached)

    def test_valid_navigation_breaks_away_and_preserves_cache_and_authority(self):
        following = model.follow(self.viewer)
        self.assertTrue(following.following)
        self.assertEqual(following.displayed, self.cached)

        moved_view = (-333, 444, 3.25)
        moved = model.navigate(following, moved_view)
        self.assertFalse(moved.following)
        self.assertEqual(moved.personal, moved_view)
        self.assertEqual(moved.displayed, moved_view)
        self.assertEqual(moved.presenter_view, self.cached)
        self.assertEqual(moved.sequence, following.sequence)
        self.assertEqual(moved.authority, self.authority)
        self.assertEqual(moved.history, following.history)

    def test_cached_rejoin_needs_no_packet_and_unfollow_restores_personal_view(self):
        following = model.follow(self.viewer)
        moved_view = (701, -802, 4.5)
        moved = model.navigate(following, moved_view)
        sequence_before_rejoin = moved.sequence

        rejoined = model.follow(moved)
        self.assertTrue(rejoined.following)
        self.assertEqual(rejoined.displayed, self.cached)
        self.assertEqual(rejoined.personal, moved_view)
        self.assertEqual(rejoined.sequence, sequence_before_rejoin)
        self.assertEqual(rejoined.presenter_view, self.cached)

        unfollowed = model.unfollow(rejoined)
        self.assertFalse(unfollowed.following)
        self.assertEqual(unfollowed.displayed, moved_view)
        self.assertEqual(unfollowed.personal, moved_view)
        self.assertEqual(unfollowed.presenter_view, self.cached)

    def test_unfollowed_viewer_caches_new_presenter_view_without_moving(self):
        next_cached = (808, -909, 6.5)
        received = model.receive(
            self.viewer,
            model.Packet(
                self.authority.scope,
                self.authority.epoch,
                self.authority.presenter,
                12,
                next_cached,
            ),
        )
        self.assertEqual(received.personal, self.personal)
        self.assertEqual(received.displayed, self.personal)
        self.assertEqual(received.presenter_view, next_cached)
        self.assertEqual(received.sequence, 12)

        rejoined = model.follow(received)
        self.assertEqual(rejoined.displayed, next_cached)
        self.assertEqual(rejoined.personal, self.personal)

    def test_invalid_zoom_control_exposes_clear_follow_before_validation_bug(self):
        following = model.follow(self.viewer)
        invalid_zoom = (100, 200, math.nextafter(10, math.inf))

        navigate = model.navigate

        def faulty_navigate(viewer, view):
            # Faulty ordering clears follow before the real validation runs.
            return navigate(replace(viewer, following=False), view)

        with patch.object(model, "navigate", faulty_navigate):
            with self.assertRaises(AssertionError):
                self.assert_rejected_without_change(following, invalid_zoom)


if __name__ == "__main__":
    unittest.main()
