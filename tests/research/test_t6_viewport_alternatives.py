"""Synthetic navigation alternatives for the historical GB-T6.R1 model."""

from dataclasses import replace
import importlib.util
from pathlib import Path
import unittest


MODEL_PATH = Path(__file__).resolve().parents[2] / "experiments/t6-presentation/model.py"
SPEC = importlib.util.spec_from_file_location("_t6_viewport_alternatives", MODEL_PATH)
model = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(model)


# Experiment-only increments. A tap activates one single-pointer control.
STEPS = {
    "key east": (4, 0, 0),
    "key north": (0, -4, 0),
    "key closer": (0, 0, 0.25),
    "tap east": (8, 0, 0),
    "tap north": (0, -8, 0),
    "tap closer": (0, 0, 0.5),
}


def destinations(displayed, controls):
    """Translate steps or a direct (dx, dy, dzoom) gesture from the visible view."""
    for control in controls:
        dx, dy, dz = STEPS[control] if isinstance(control, str) else control
        x, y, zoom = displayed
        target = (x + dx, y + dy, min(10, zoom + dz))
        if target != displayed:
            yield target
            displayed = target


class ViewportAlternativesTests(unittest.TestCase):
    def setUp(self):
        self.authority = model.Authority(revision=3, epoch=3, presenter="alice")
        self.first = model.Packet(self.authority.scope, self.authority.epoch,
                                  self.authority.presenter, 10, (30, -10, 2))
        self.personal = (-25, 60, 1.5)
        self.spectator_personal = (50, 75, 1)

    def start_following(self, personal):
        viewer = model.navigate(model.Viewer(self.authority), personal)
        viewer = model.receive(model.follow(viewer), self.first)
        self.assert_view(viewer, personal, self.first, following=True)
        return viewer

    def assert_view(self, viewer, personal, packet, *, following):
        self.assertEqual(viewer, model.Viewer(
            self.authority, personal=personal,
            displayed=packet.view if following else personal,
            following=following, sequence=packet.sequence, presenter_view=packet.view,
        ))

    def exercise(self, controls, expected):
        viewer = self.start_following(self.personal)
        spectator = self.start_following(self.spectator_personal)
        targets = list(destinations(viewer.displayed, controls))
        self.assertEqual(len(targets), len(controls))
        cached = self.first
        for index, target in enumerate(targets):
            self.assertTrue(model.valid_view(target))
            viewer = model.navigate(viewer, target)
            self.assert_view(viewer, target, cached, following=False)
            self.assert_view(spectator, self.spectator_personal, cached, following=True)

            # The first move alone must break follow, even mid-sequence.
            if index == 0:
                cached = replace(self.first, sequence=11, view=(-90, 12, 4))
                viewer = model.receive(viewer, cached)
                spectator = model.receive(spectator, cached)
                self.assert_view(viewer, target, cached, following=False)
                self.assert_view(spectator, self.spectator_personal, cached, following=True)

        self.assert_view(viewer, expected, cached, following=False)
        latest = replace(self.first, sequence=14, view=(200, 40, 3.5))
        for packet in (replace(self.first, sequence=12, view=(60, 19, 1)), latest):
            viewer = model.receive(viewer, packet)
            spectator = model.receive(spectator, packet)
            self.assert_view(viewer, expected, packet, following=False)
            self.assert_view(spectator, self.spectator_personal, packet, following=True)

        # Neither a late delivery nor a higher sequence on another stream wins.
        for rejected in (
            replace(self.first, sequence=13),
            replace(self.first, sequence=14),
            replace(self.first, sequence=15, epoch=self.authority.epoch - 1),
            replace(self.first, sequence=15, sender="bob"),
            replace(self.first, sequence=15, scope=("guild-b", "board-a")),
            replace(self.first, sequence=15, view=(60, 19, 11)),
        ):
            self.assertEqual(model.receive(viewer, rejected), viewer)

        # Only the spectator receives this frame. Rejoin must use the viewer's cache.
        spectator_only = replace(self.first, sequence=16, view=(6, 80, 2))
        spectator = model.receive(spectator, spectator_only)
        rejoined = model.follow(viewer)
        self.assert_view(rejoined, expected, latest, following=True)
        restored = model.unfollow(rejoined)
        self.assertEqual(restored, viewer)
        self.assert_view(spectator, self.spectator_personal, spectator_only, following=True)
        self.assert_view(model.unfollow(spectator), self.spectator_personal, spectator_only,
                         following=False)
        return viewer, rejoined, restored

    def test_pan_alternatives(self):
        expected = (38, -18, 2)
        direct = self.exercise([(8, -8, 0)], expected)
        keyboard = self.exercise(["key east", "key east", "key north", "key north"], expected)
        pointer = self.exercise(["tap east", "tap north"], expected)
        self.assertEqual(keyboard, direct)
        self.assertEqual(pointer, direct)

    def test_zoom_alternatives(self):
        expected = (30, -10, 3)
        direct = self.exercise([(0, 0, 1)], expected)
        keyboard = self.exercise(["key closer"] * 4, expected)
        pointer = self.exercise(["tap closer"] * 2, expected)
        self.assertEqual(keyboard, direct)
        self.assertEqual(pointer, direct)

    def test_clamped_zoom_emits_nothing_until_a_real_move(self):
        limit = replace(self.first, sequence=11, view=(20, 60, 10))
        viewer = model.receive(self.start_following(self.personal), limit)
        controls = ["key closer", "tap closer"]
        self.assertEqual(list(destinations(viewer.displayed, controls)), [])
        self.assert_view(viewer, self.personal, limit, following=True)
        targets = list(destinations(viewer.displayed, controls + ["tap east"]))
        self.assertEqual(targets, [(28, 60, 10)])
        moved = model.navigate(viewer, targets[0])
        self.assert_view(moved, targets[0], limit, following=False)

    def test_invalid_destination_preserves_follow_and_cache(self):
        following = self.start_following(self.personal)
        away = model.navigate(following, (8, 9, 1))
        for viewer in (following, away):
            for invalid in ((1_000_001, 0, 1), (0, 0, 0), (0, float("nan"), 1)):
                with self.subTest(following=viewer.following, target=invalid):
                    self.assertEqual(model.navigate(viewer, invalid), viewer)

    def test_switch_resets_navigation_and_rejoin_uses_only_its_own_stream(self):
        viewer = self.start_following(self.personal)
        for target in destinations(viewer.displayed, ["tap north", "key closer"]):
            viewer = model.navigate(viewer, target)
        latest = replace(self.first, sequence=20, view=(100, 30, 3))
        viewer = model.receive(viewer, latest)
        self.assert_view(viewer, (30, -18, 2.25), latest, following=False)
        original = model.StreamMemory(self.authority, latest.sequence, latest.view)
        for scope in (("guild-a", "board-b"), ("guild-b", "board-a")):
            with self.subTest(scope=scope):
                other = replace(self.authority, scope=scope)
                switched = model.snapshot(model.follow(viewer), other)
                empty = model.StreamMemory(other, -1, None)
                self.assertEqual(switched, model.Viewer(other, history=(original, empty)))
                self.assertEqual(model.receive(switched, latest), switched)
                local = replace(self.first, scope=scope, sequence=0, view=(7, 8, 1))
                switched = model.follow(model.receive(switched, local))
                self.assertEqual(switched.displayed, local.view)

                returned = model.snapshot(switched, self.authority)
                saved = model.StreamMemory(other, local.sequence, local.view)
                self.assertEqual(returned, model.Viewer(
                    self.authority, sequence=latest.sequence, presenter_view=latest.view,
                    history=(original, saved),
                ))
                self.assertEqual(model.receive(returned, self.first), returned)
                self.assertEqual(model.follow(returned),
                                 replace(returned, following=True, displayed=latest.view))


if __name__ == "__main__":
    unittest.main()
