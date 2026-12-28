"""Offline comparison of independently declared artifact and row evidence."""

import hashlib
from pathlib import Path
import tempfile
import unittest

from scripts.verification.t11_backup_inventory import InventoryMismatch, verify_inventory
from scripts.verification.t11_restore_observations import Inventory, Row, compare


# Bytes and expectations are declared before creating the private bundle. The
# content is opaque: neither row inventory is obtained by parsing these files.
FILES = {
    "base.sql": b"INSERT INTO synthetic_cut VALUES (7, 1);\n",
    "replay-8.bin": b"synthetic replay position 8\n",
    "replay-9.bin": b"synthetic replay position 9\n",
    "asset-1.bin": b"synthetic asset referenced at cut 7\n",
}
EXPECTED = {name: (len(data), hashlib.sha256(data).hexdigest())
            for name, data in FILES.items()}
SCOPE = ("guild", "board", "lineage")
ACK_ROWS = (
    Row(*SCOPE, "actor", "op7", 7),
    Row(*SCOPE, "actor", "op8", 8),
    Row(*SCOPE, "actor", "op9", 9),
)
# Separately supplied observations, not derived from the acknowledgments or bytes.
RECOVERED_ROWS = (
    Row("guild", "board", "lineage", "actor", "op7", 7),
    Row("guild", "board", "lineage", "actor", "op8", 8),
    Row("guild", "board", "lineage", "actor", "op9", 9),
)


def inventory(rows, through=9):
    return Inventory("guild", "board", through, tuple(rows))


def observation(recovered, through=9):
    return compare(SCOPE, 9, 7, 2, inventory(ACK_ROWS), inventory(recovered, through))


class RecoveryDrill(unittest.TestCase):
    def setUp(self):
        parent = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.bundle = parent / "bundle"
        self.bundle.mkdir(mode=0o700)
        for name, data in FILES.items():
            (self.bundle / name).write_bytes(data)

    def assert_intact(self):
        verify_inventory(self.bundle, EXPECTED)
        self.assertEqual({p.name: p.read_bytes() for p in self.bundle.iterdir()}, FILES)

    def test_complete_recovery_observations(self):
        self.assert_intact()
        result = observation(RECOVERED_ROWS)
        self.assertEqual(result.present, ACK_ROWS)
        self.assertEqual((result.missing, result.unresolved, result.gaps, result.contradictions),
                         ((), (), (), ()))
        self.assertEqual(result.loss, "none")
        self.assert_intact()

    def test_missing_acknowledged_operation_at_cut(self):
        self.assert_intact()
        result = observation(RECOVERED_ROWS[1:])
        self.assertEqual(result.present, ACK_ROWS[1:])
        self.assertEqual(result.missing, (ACK_ROWS[0],))
        self.assertEqual((result.unresolved, result.gaps, result.contradictions), ((), (), ()))
        self.assertEqual(result.loss, "at_or_before_cut")
        self.assert_intact()

    def test_incomplete_coverage_leaves_later_acknowledgment_unresolved(self):
        self.assert_intact()
        result = observation(RECOVERED_ROWS[:2], through=8)
        self.assertEqual(result.present, ACK_ROWS[:2])
        self.assertEqual(result.missing, ())
        self.assertEqual(result.unresolved, (ACK_ROWS[2],))
        self.assertEqual(result.gaps, ("recovered: incomplete coverage",
                                       "recovered: absence not established for acknowledged rows"))
        self.assertEqual(result.contradictions, ())
        self.assertEqual(result.loss, "unknown")
        self.assert_intact()

    def test_corruption_does_not_change_independent_row_comparison(self):
        self.assert_intact()
        before = observation(RECOVERED_ROWS)
        artifact = self.bundle / "asset-1.bin"
        artifact.write_bytes(b"x" * len(FILES[artifact.name]))
        with self.assertRaisesRegex(InventoryMismatch, "digest differs"):
            verify_inventory(self.bundle, EXPECTED)
        after = observation(RECOVERED_ROWS)
        self.assertEqual(after, before)
        self.assertEqual(after.loss, "none")
        self.assertEqual(after.present, ACK_ROWS)
        self.assertEqual(artifact.read_bytes(), b"x" * len(FILES[artifact.name]))


if __name__ == "__main__":
    unittest.main()
