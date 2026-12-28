"""Characterize combined losses in the finite release model, not runtime policy."""

from dataclasses import replace
from itertools import combinations
from pathlib import Path
import runpy
import unittest

M = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                      "scripts/research/t2_release_model.py"))
Authority, Effects, Public = M["Authority"], M["Effects"], M["Public"]
prepare, release = M["prepare"], M["release"]

# Explicit model outcomes, including overlaps; these are not runtime precedence.
CASES = {
    ("scope", "time"): "NOT_FOUND",
    ("scope", "session"): "NOT_FOUND",
    ("scope", "evidence"): "NOT_FOUND",
    ("scope", "member"): "NOT_FOUND",
    ("scope", "time", "session"): "NOT_FOUND",
    ("scope", "time", "evidence"): "NOT_FOUND",
    ("scope", "time", "member"): "NOT_FOUND",
    ("scope", "session", "evidence"): "NOT_FOUND",
    ("scope", "session", "member"): "NOT_FOUND",
    ("scope", "evidence", "member"): "NOT_FOUND",
    ("scope", "time", "session", "evidence"): "NOT_FOUND",
    ("scope", "time", "session", "member"): "NOT_FOUND",
    ("scope", "time", "evidence", "member"): "NOT_FOUND",
    ("scope", "session", "evidence", "member"): "NOT_FOUND",
    ("scope", "time", "session", "evidence", "member"): "NOT_FOUND",
    ("time", "session"): "DEPENDENCY_UNAVAILABLE",
    ("time", "evidence"): "DEPENDENCY_UNAVAILABLE",
    ("time", "member"): "DEPENDENCY_UNAVAILABLE",
    ("time", "session", "evidence"): "DEPENDENCY_UNAVAILABLE",
    ("time", "session", "member"): "DEPENDENCY_UNAVAILABLE",
    ("time", "evidence", "member"): "DEPENDENCY_UNAVAILABLE",
    ("time", "session", "evidence", "member"): "DEPENDENCY_UNAVAILABLE",
    ("session", "evidence"): "UNAUTHENTICATED",
    ("session", "member"): "UNAUTHENTICATED",
    ("session", "evidence", "member"): "UNAUTHENTICATED",
    ("evidence", "member"): "DEPENDENCY_UNAVAILABLE",
}
LOSSES = {
    "scope": {"scoped": False},
    "time": {"time_known": False},
    "session": {"session_live": False},
    "evidence": {"now": 3},  # Default evidence deadline; session still live.
    "member": {"member": False},
}


def with_losses(authority, losses):
    changes = {}
    for loss in losses:
        changes.update(LOSSES[loss])
    return replace(authority, **changes)


class CombinedLossTests(unittest.TestCase):
    def test_matrix_covers_every_multiple_loss_combination(self):
        expected = {case for size in range(2, 6)
                    for case in combinations(LOSSES, size)}
        self.assertEqual(set(CASES), expected)

    def test_initial_and_post_preparation_denials(self):
        for losses, status in CASES.items():
            for kind in M["KINDS"]:
                with self.subTest(losses=losses, kind=kind):
                    prepared = prepare(kind)
                    packets = prepared.queue
                    initial = prepare(kind, with_losses(Authority(), losses))
                    later = release(replace(
                        prepared, authority=with_losses(prepared.authority, losses)))
                    self.assertEqual(initial.emitted, (Public(status),))
                    self.assertEqual(later.emitted, initial.emitted)
                    self.assertEqual(initial.queue, ())
                    self.assertEqual(later.queue, ())
                    for packet in packets:
                        self.assertNotIn(packet.body, repr(initial.emitted))
                        self.assertNotIn(packet.body, repr(later.emitted))
                    historical = kind in ("retained_receipt", "digest_conflict")
                    self.assertEqual(initial.effects, Effects(1, 1, 1, 1)
                                     if historical else Effects())
                    self.assertEqual(initial.committed, historical)
                    self.assertEqual(later.effects, prepared.effects)
                    self.assertEqual(later.committed, prepared.committed)
                    if kind != "queued_chunk":
                        self.assertEqual(later.effects, Effects(1, 1, 1, 1))
                        self.assertTrue(later.committed)
                    self.assertIs(release(later), later)

    def test_chunk_cancellation_survives_restored_authority(self):
        for losses, status in CASES.items():
            with self.subTest(losses=losses):
                prepared = prepare("queued_chunk")
                first = release(prepared)
                self.assertEqual(first.emitted, (Public("released", prepared.queue[0]),))
                pending = first.queue
                denied = release(replace(
                    first, authority=with_losses(first.authority, losses)))
                self.assertEqual(denied.emitted, first.emitted + (Public(status),))
                self.assertEqual(denied.queue, ())
                self.assertEqual(denied.effects, prepared.effects)
                self.assertEqual(denied.committed, prepared.committed)
                for packet in pending:
                    self.assertNotIn(packet.body, repr(denied.emitted))
                restored = replace(denied, authority=Authority())
                self.assertIs(release(restored), restored)
                self.assertEqual(restored.emitted, denied.emitted)
                self.assertEqual(restored.effects, prepared.effects)

    def test_fresh_allowed_preparations_release_all_packets(self):
        for kind in M["KINDS"]:
            with self.subTest(kind=kind):
                prepared = prepare(kind, Authority())
                self.assertEqual(prepared.emitted, ())
                self.assertTrue(prepared.queue)
                result = prepared
                while result.queue:
                    result = release(result)
                self.assertEqual(result.emitted, tuple(
                    Public("released", packet) for packet in prepared.queue))
                self.assertEqual(result.effects, prepared.effects)
                self.assertEqual(result.committed, prepared.committed)


if __name__ == "__main__":
    unittest.main()
