"""Check the synthetic intake identities against the release contract."""

from pathlib import Path
import re
import unittest

from test_t13_release_contract import precedence, valid_version


DOCUMENT = Path(__file__).resolve().parents[2] / "docs/verification/t13-maintenance-intake-examples.md"


class MaintenanceExerciseIdentities(unittest.TestCase):
    def identities(self):
        text = DOCUMENT.read_text()
        identities = re.findall(
            r"(R[12]): version `([^`]+)`, source SHA `([0-9a-f]{40})`,\s*"
            r"and artifact-index SHA-256 `([0-9a-f]{64})`", text
        )
        self.assertEqual([row[0] for row in identities], ["R1", "R2"])
        return identities

    def test_r1_is_a_valid_supported_version(self):
        self.assertTrue(valid_version(self.identities()[0][1]))

    def test_r2_is_a_distinct_forward_release(self):
        _, v1, sha1, digest1 = self.identities()[0]
        _, v2, sha2, digest2 = self.identities()[1]
        self.assertTrue(valid_version(v2))
        self.assertGreater(precedence(v2), precedence(v1))
        self.assertNotEqual(sha1, sha2)
        self.assertNotEqual(digest1, digest2)


if __name__ == "__main__":
    unittest.main()
