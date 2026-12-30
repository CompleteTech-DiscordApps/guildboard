"""Deterministic multi-viewer schedules for the historical T6 model only."""

import importlib.util
from pathlib import Path
import sys
import unittest


def load_experiment():
    path = Path(__file__).resolve().parents[2] / "experiments/t6-presentation/model.py"
    name = "_t6_independent_followers_model"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    # dataclasses resolves annotations through sys.modules during execution.
    sys.modules[name] = module
    try:
        spec.loader.exec_module(module)
    finally:
        del sys.modules[name]
    return module


m = load_experiment()


class IndependentFollowersTest(unittest.TestCase):
    def assert_view(self, viewer, personal, displayed, following, sequence, cached):
        self.assertEqual(
            (viewer.personal, viewer.displayed, viewer.following,
             viewer.sequence, viewer.presenter_view),
            (personal, displayed, following, sequence, cached),
        )

    def test_staggered_delivery_and_authority_snapshots(self):
        authority, status = m.transition(m.Authority(), 0, control_allowed=True,
                                         presenter="alice")
        self.assertEqual(status, "ok")
        personal_a, personal_b = (10, 20, 1), (30, 40, 2)
        away = (50, 60, 3)
        a = m.follow(m.navigate(m.Viewer(authority), personal_a))
        b = m.follow(m.navigate(m.Viewer(authority), personal_b))
        first = m.Packet(authority.scope, authority.epoch, "alice", 1, (1, 1, 1))
        latest = m.Packet(authority.scope, authority.epoch, "alice", 2, (2, 2, 2))
        a = m.receive(a, first)
        b = m.receive(b, first)
        a = m.navigate(a, away)
        self.assert_view(a, away, away, False, 1, first.view)
        self.assert_view(b, personal_b, first.view, True, 1, first.view)

        # Opposite orders: A sees newest first, B sees the old duplicate first.
        a = m.receive(a, latest)
        self.assert_view(a, away, away, False, 2, latest.view)
        unchanged = a
        for packet in (first, latest):
            a = m.receive(a, packet)
            self.assertEqual(a, unchanged)
        b = m.receive(b, first)
        self.assert_view(b, personal_b, first.view, True, 1, first.view)
        b = m.receive(b, latest)
        self.assert_view(b, personal_b, latest.view, True, 2, latest.view)
        self.assertEqual(m.receive(b, latest), b)
        self.assert_view(a, away, away, False, 2, latest.view)

        # Rejoin uses the cached frame; each unfollow restores its own position.
        a = m.follow(a)
        self.assert_view(a, away, latest.view, True, 2, latest.view)
        a, b = m.unfollow(a), m.unfollow(b)
        self.assert_view(a, away, away, False, 2, latest.view)
        self.assert_view(b, personal_b, personal_b, False, 2, latest.view)

        new_authority, status = m.transition(authority, authority.revision,
                                              control_allowed=True, presenter="alice")
        self.assertEqual(status, "ok")
        old_delayed = m.Packet(authority.scope, authority.epoch, "alice", 99, (9, 9, 1))
        new_frame = m.Packet(new_authority.scope, new_authority.epoch, "alice", 0, (7, 8, 1))
        a, b = m.follow(a), m.follow(b)
        a = m.snapshot(a, new_authority)
        self.assert_view(a, away, away, False, -1, None)
        self.assertEqual(m.receive(a, old_delayed), a)
        self.assertEqual(m.receive(b, new_frame), b)
        b = m.receive(b, old_delayed)
        self.assert_view(b, personal_b, old_delayed.view, True, 99, old_delayed.view)
        a = m.receive(a, new_frame)
        self.assert_view(a, away, away, False, 0, new_frame.view)
        b = m.snapshot(b, new_authority)
        self.assert_view(b, personal_b, personal_b, False, -1, None)
        self.assertEqual(m.receive(b, old_delayed), b)
        b = m.follow(b)
        b = m.receive(b, new_frame)
        self.assert_view(b, personal_b, new_frame.view, True, 0, new_frame.view)
        self.assertEqual(m.receive(a, old_delayed), a)
        self.assertEqual(m.receive(b, old_delayed), b)
        a = m.follow(a)
        self.assert_view(a, away, new_frame.view, True, 0, new_frame.view)
        self.assert_view(m.unfollow(a), away, away, False, 0, new_frame.view)
        self.assert_view(m.unfollow(b), personal_b, personal_b, False, 0, new_frame.view)


if __name__ == "__main__":
    unittest.main()
