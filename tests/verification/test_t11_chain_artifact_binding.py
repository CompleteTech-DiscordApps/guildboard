"""GB-T11.03.01.T1 offline fixture with real temporary artifact bytes."""

from dataclasses import replace
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification import t11_chain_artifact_binding as binding
from scripts.verification.t11_backup_inventory import InventoryMismatch, verify_inventory
from scripts.verification.t11_replay_chain import ReplaySegment


FILES = {
    "base.sql": b"synthetic cut",
    "left.bin": b"first",
    "right.bin": b"other",
    "asset.bin": b"synthetic asset",
}
EXPECTED = {
    name: (len(data), hashlib.sha256(data).hexdigest()) for name, data in FILES.items()
}
LEFT = binding.SegmentArtifact("left.bin", *EXPECTED["left.bin"], 8, 9, "gen-a", "chunk:1")
RIGHT = binding.SegmentArtifact("right.bin", *EXPECTED["right.bin"], 10, 11, "gen-a", "chunk:2")


class ChainArtifactTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name, data in FILES.items():
            (self.root / name).write_bytes(data)

    def verify(self, manifest=(LEFT, RIGHT), expected=EXPECTED, **changes):
        options = dict(base_position=7, target_position=11, generation="gen-a",
                       non_replay=("base.sql", "asset.bin"))
        options.update(changes)
        return binding.verify_chain_artifacts(self.root, expected, manifest, **options)

    def contents(self):
        return {path.name: path.read_bytes() for path in self.root.iterdir()}

    def test_verified_chain_uses_manifest_identity_and_inclusive_ranges(self):
        with patch.object(binding, "verify_replay_chain", wraps=binding.verify_replay_chain) as replay:
            result = self.verify([RIGHT, LEFT])
        replay.assert_called_once_with(7, 11, "gen-a", [
            ReplaySegment(10, 11, "gen-a", "verified", "chunk:2"),
            ReplaySegment(8, 9, "gen-a", "verified", "chunk:1"),
        ])
        self.assertEqual(result, {
            "gaps": [], "contradictions": [], "unverifiable": [],
            "generation_changes": [], "repeated_identical_coverage": [],
        })
        self.assertEqual(self.contents(), FILES)

    def assert_inventory_failure(self):
        before = self.contents()
        with patch.object(binding, "verify_replay_chain") as replay:
            with self.assertRaises(InventoryMismatch) as failure:
                self.verify()
            replay.assert_not_called()
        self.assertEqual(str(failure.exception), "artifact inventory verification failed")
        self.assertEqual(self.contents(), before)

    def test_swapped_equal_length_files(self):
        self.assertEqual(LEFT.length, RIGHT.length)
        (self.root / LEFT.name).write_bytes(FILES[RIGHT.name])
        (self.root / RIGHT.name).write_bytes(FILES[LEFT.name])
        self.assert_inventory_failure()

    def test_damaged_member_blocks_coverage_including_after_prior_success(self):
        for name in (LEFT.name, "asset.bin"):
            with self.subTest(name=name):
                self.verify()
                (self.root / name).write_bytes(b"x" * len(FILES[name]))
                self.assert_inventory_failure()
                (self.root / name).write_bytes(FILES[name])

    def test_missing_file_and_unavailable_root_do_not_expose_paths(self):
        (self.root / RIGHT.name).unlink()
        self.assert_inventory_failure()
        self.root = self.root / "private-synthetic-name"
        with self.assertRaises(InventoryMismatch) as failure:
            self.verify()
        self.assertEqual(str(failure.exception), "artifact inventory verification failed")
        self.assertIsNone(failure.exception.__cause__)
        self.assertIsNone(failure.exception.__context__)

    def test_intact_inventory_does_not_fill_missing_segment(self):
        verify_inventory(self.root, EXPECTED)
        result = self.verify((replace(LEFT, end=8), RIGHT))
        self.assertEqual(result["gaps"], [(9, 9)])

    def test_foreign_generation_does_not_contribute(self):
        result = self.verify((LEFT, replace(RIGHT, generation="gen-b")))
        self.assertEqual(result["generation_changes"], ["gen-b"])
        self.assertEqual(result["gaps"], [(10, 11)])

    def test_overlap_with_different_identities_is_contradictory(self):
        result = self.verify((LEFT, replace(RIGHT, start=9)))
        self.assertEqual(result["contradictions"], [(9, 9)])
        self.assertEqual(result["repeated_identical_coverage"], [])
        self.assertEqual(result["gaps"], [])

    def test_two_files_with_one_content_identity_preserve_repeated_coverage(self):
        expected = {**EXPECTED, RIGHT.name: EXPECTED[LEFT.name]}
        (self.root / RIGHT.name).write_bytes(FILES[LEFT.name])
        copy = replace(LEFT, name=RIGHT.name, start=9, end=11)
        result = self.verify((LEFT, copy), expected)
        self.assertEqual(result["repeated_identical_coverage"], [(9, 9)])
        self.assertEqual(result["contradictions"], [])

    def test_equal_digests_do_not_override_distinct_replay_identities(self):
        expected = {**EXPECTED, RIGHT.name: EXPECTED[LEFT.name]}
        (self.root / RIGHT.name).write_bytes(FILES[LEFT.name])
        other = replace(RIGHT, start=9, sha256=LEFT.sha256)
        result = self.verify((LEFT, other), expected)
        self.assertEqual(result["contradictions"], [(9, 9)])
        self.assertEqual(result["repeated_identical_coverage"], [])

    def test_reject_missing_duplicate_or_conflicting_bindings_before_io(self):
        for manifest in (
            (LEFT,), (LEFT, LEFT), (LEFT, RIGHT, LEFT), (LEFT, replace(RIGHT, name=LEFT.name)),
            (LEFT, replace(RIGHT, name="absent.bin")),
            (LEFT, replace(RIGHT, name="asset.bin", length=EXPECTED["asset.bin"][0],
                           sha256=EXPECTED["asset.bin"][1])),
            (replace(LEFT, name=RIGHT.name), replace(RIGHT, name=LEFT.name)),
            (LEFT, replace(RIGHT, length=RIGHT.length + 1)),
            (LEFT, replace(RIGHT, sha256=LEFT.sha256)),
            (LEFT, replace(RIGHT, identity=LEFT.identity)),
        ):
            with self.subTest(manifest=manifest), patch.object(binding, "verify_inventory") as check:
                with self.assertRaises(ValueError):
                    self.verify(manifest)
                check.assert_not_called()
        self.assertEqual(self.contents(), FILES)

    def test_invalid_inputs_are_bounded_and_sanitized(self):
        for changes in (
            {"base_position": True}, {"target_position": 2**64}, {"generation": ""},
            {"manifest": iter((LEFT, RIGHT))}, {"manifest": [LEFT] * 1025},
            {"manifest": [replace(LEFT, start=7), RIGHT]},
            {"manifest": [replace(LEFT, end=True), RIGHT]},
            {"manifest": [replace(LEFT, identity="x" * 257), RIGHT]},
            {"manifest": [replace(LEFT, length=5.0), RIGHT]},
            {"manifest": [ReplaySegment(8, 11, "gen-a", "verified", "private-value")]},
            {"expected": {**EXPECTED, "private-value": (True, LEFT.sha256)}},
            {"expected": {**EXPECTED, "asset.bin": (2**63, LEFT.sha256)}},
            {"expected": {**EXPECTED, "../private-value": ()}},
            {"non_replay": ("asset.bin", "base.sql", "asset.bin")},
        ):
            with self.subTest(fields=list(changes)), patch.object(binding, "verify_inventory") as check:
                with self.assertRaises(ValueError) as failure:
                    self.verify(**changes)
                self.assertNotIn("private-value", str(failure.exception))
                check.assert_not_called()

    def test_total_byte_and_file_budgets_apply_to_non_replay_members_too(self):
        oversized = {**EXPECTED, "asset.bin": (64 * 1024 * 1024, EXPECTED["asset.bin"][1])}
        too_many = {str(i): EXPECTED["asset.bin"] for i in range(1025)}
        with patch.object(binding, "verify_inventory") as check:
            for inventory in (oversized, too_many):
                with self.assertRaises(ValueError):
                    self.verify([], inventory, non_replay=tuple(inventory))
            check.assert_not_called()

    def test_no_segments_and_sparse_interval(self):
        others = tuple(EXPECTED)
        self.assertEqual(self.verify([], target_position=7, non_replay=others)["gaps"], [])
        result = self.verify([], target_position=10**18, non_replay=others)
        self.assertEqual(result["gaps"], [(8, 10**18)])
