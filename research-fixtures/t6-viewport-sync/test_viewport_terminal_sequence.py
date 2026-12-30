"""Offline regression for a presenter's terminal safe-integer sequence."""
import unittest
from dataclasses import replace
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]
                      / 'experiments' / 't6-presentation'))
from model import (
    Authority, Packet, Viewer, admitted, follow, receive, snapshot, transition,
    unfollow,
)


MAX_SEQUENCE = 2**53 - 1


class TerminalSequenceTests(unittest.TestCase):
    def setUp(self):
        self.authority, result = transition(
            Authority(), 0, control_allowed=True, presenter='alice')
        self.assertEqual(result, 'ok')
        self.viewer = Viewer(self.authority)

    def packet(self, sequence, view=(10, 20, 2), *, authority=None):
        authority = self.authority if authority is None else authority
        return Packet(authority.scope, authority.epoch, 'alice', sequence, view)

    def test_rejected_terminal_view_does_not_consume_sequence_and_follow_uses_cache(self):
        personal = (40, 50, 3)
        viewer = replace(self.viewer, personal=personal, displayed=personal)
        penultimate = self.packet(MAX_SEQUENCE - 1, (11, 12, 2))
        self.assertTrue(admitted(self.authority, penultimate,
                                 session_valid=True, read_allowed=True))
        viewer = receive(viewer, penultimate)
        self.assertEqual(viewer.sequence, MAX_SEQUENCE - 1)
        self.assertEqual(viewer.displayed, personal)  # cached while unfollowed

        invalid_final = self.packet(MAX_SEQUENCE, (1_000_001, 12, 2))
        self.assertFalse(admitted(self.authority, invalid_final,
                                  session_valid=True, read_allowed=True))
        self.assertEqual(receive(viewer, invalid_final), viewer)
        self.assertEqual(viewer.sequence, MAX_SEQUENCE - 1)

        final = self.packet(MAX_SEQUENCE, (70, 80, 4))
        self.assertTrue(admitted(self.authority, final,
                                 session_valid=True, read_allowed=True))
        viewer = receive(viewer, final)
        self.assertEqual(viewer.sequence, MAX_SEQUENCE)
        self.assertEqual(viewer.personal, personal)
        self.assertEqual(viewer.displayed, personal)
        viewer = follow(viewer)
        self.assertTrue(viewer.following)
        self.assertEqual(viewer.displayed, final.view)
        self.assertEqual(viewer.personal, personal)

        # A changed duplicate and overflow cannot change cached or displayed state.
        for packet in (self.packet(MAX_SEQUENCE, (90, 91, 5)),
                       self.packet(MAX_SEQUENCE + 1, (92, 93, 6))):
            with self.subTest(sequence=packet.sequence):
                expected_admission = packet.sequence == MAX_SEQUENCE
                self.assertEqual(admitted(self.authority, packet,
                                          session_valid=True, read_allowed=True),
                                 expected_admission)
                self.assertEqual(receive(viewer, packet), viewer)

    def test_wrapped_zero_is_rejected_before_and_after_same_stream_snapshot(self):
        viewer = receive(self.viewer, self.packet(MAX_SEQUENCE, (30, 31, 2)))
        wrapped = self.packet(0, (0, 0, 1))
        self.assertTrue(admitted(self.authority, wrapped,
                                 session_valid=True, read_allowed=True))
        self.assertEqual(receive(viewer, wrapped), viewer)

        viewer = unfollow(follow(viewer))
        self.assertEqual(viewer.displayed, viewer.personal)
        viewer = snapshot(viewer, self.authority)
        self.assertEqual(viewer.sequence, MAX_SEQUENCE)
        self.assertEqual(viewer.presenter_view, (30, 31, 2))
        self.assertTrue(admitted(self.authority, wrapped,
                                 session_valid=True, read_allowed=True))
        self.assertEqual(receive(viewer, wrapped), viewer)
        followed = follow(viewer)
        self.assertEqual(followed.displayed, (30, 31, 2))
        self.assertEqual(followed.sequence, MAX_SEQUENCE)

    def test_new_epoch_accepts_zero_and_rejects_delayed_old_maximum(self):
        old_final = self.packet(MAX_SEQUENCE, (30, 31, 2))
        viewer = receive(self.viewer, old_final)
        personal = (7, 8, 1.5)
        viewer = replace(viewer, personal=personal, displayed=personal)

        current, result = transition(
            self.authority, self.authority.revision,
            control_allowed=True, presenter='alice')
        self.assertEqual(result, 'ok')
        viewer = snapshot(viewer, current)
        self.assertEqual(viewer.authority.epoch, self.authority.epoch + 1)
        self.assertEqual(viewer.sequence, -1)
        self.assertIsNone(viewer.presenter_view)
        self.assertEqual(viewer.personal, personal)
        self.assertEqual(viewer.displayed, personal)

        fresh_zero = self.packet(0, (100, 101, 2), authority=current)
        self.assertTrue(admitted(current, fresh_zero,
                                 session_valid=True, read_allowed=True))
        viewer = receive(viewer, fresh_zero)
        self.assertEqual(viewer.sequence, 0)
        self.assertEqual(viewer.displayed, personal)  # still unfollowed
        self.assertEqual(follow(viewer).displayed, fresh_zero.view)

        self.assertFalse(admitted(current, old_final,
                                  session_valid=True, read_allowed=True))
        self.assertEqual(receive(viewer, old_final), viewer)
        self.assertEqual(viewer.sequence, 0)
        self.assertEqual(viewer.presenter_view, fresh_zero.view)
        self.assertEqual(viewer.personal, personal)


if __name__ == '__main__':
    unittest.main()
