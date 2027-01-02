"""Reproduce the operator tabletop's synthetic asset inventory outcomes."""

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_backup_inventory import InventoryMismatch, verify_inventory


DATABASE = b"synthetic database generation 41\n"
ASSET = b"synthetic referenced asset bytes for generation 41\n"
EXPECTED = {
    "database.sql": (len(DATABASE), hashlib.sha256(DATABASE).hexdigest()),
    "asset-41.bin": (len(ASSET), hashlib.sha256(ASSET).hexdigest()),
}
DOC = ROOT / "docs/verification/operator-partial-backup.md"


class OperatorPartialBackupTests(unittest.TestCase):
    def setUp(self):
        parent = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.bundle = parent / "generation-41"
        self.bundle.mkdir(mode=0o700)
        (self.bundle / "database.sql").write_bytes(DATABASE)
        (self.bundle / "asset-41.bin").write_bytes(ASSET)

    def test_missing_asset_is_not_covered(self):
        (self.bundle / "asset-41.bin").unlink()
        with self.assertRaisesRegex(InventoryMismatch, "inventory differs"):
            verify_inventory(self.bundle, EXPECTED)

    def test_delayed_partial_asset_has_wrong_length(self):
        (self.bundle / "asset-41.bin").write_bytes(ASSET[:7])
        with self.assertRaisesRegex(InventoryMismatch, "type or length"):
            verify_inventory(self.bundle, EXPECTED)

    def test_equal_length_corruption_has_digest_mismatch(self):
        (self.bundle / "asset-41.bin").write_bytes(b"x" * len(ASSET))
        with self.assertRaisesRegex(InventoryMismatch, "digest differs"):
            verify_inventory(self.bundle, EXPECTED)

    def test_complete_replacement_matches_independent_inventory(self):
        verify_inventory(self.bundle, EXPECTED)
        self.assertEqual((self.bundle / "database.sql").read_bytes(), DATABASE)
        self.assertEqual((self.bundle / "asset-41.bin").read_bytes(), ASSET)

    def test_tabletop_answer_key_agrees_with_checker_observations(self):
        # These row labels bind the written decisions to the executable cases
        # above; the checker only establishes byte coverage, not restore readiness.
        text = DOC.read_text(encoding="utf-8")
        answer_key = text.split("## Answer key", 1)[1].split("## Decision points", 1)[0]
        answers = {}
        for line in answer_key.splitlines():
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            if len(cells) == 3 and cells[0].startswith("`"):
                answers[cells[0].strip("`")] = cells[1]

        self.assertEqual(
            set(answers),
            {"missing", "wrong-length", "mismatched-digest", "complete"},
            "answer key must name exactly the four checker cases",
        )
        cases = {
            "missing": lambda: (self.bundle / "asset-41.bin").unlink(),
            "wrong-length": lambda: (self.bundle / "asset-41.bin").write_bytes(ASSET[:7]),
            "mismatched-digest": lambda: (self.bundle / "asset-41.bin").write_bytes(b"x" * len(ASSET)),
            "complete": lambda: None,
        }
        for label, arrange_case in cases.items():
            with self.subTest(case=label):
                (self.bundle / "asset-41.bin").write_bytes(ASSET)
                arrange_case()
                try:
                    verify_inventory(self.bundle, EXPECTED)
                except InventoryMismatch:
                    observed = "Fail"
                else:
                    observed = "Pass"
                answer = answers[label].split(":", 1)[0]
                self.assertEqual(
                    answer,
                    observed,
                    f"answer key outcome for {label} must match verify_inventory",
                )


if __name__ == "__main__":
    unittest.main()
