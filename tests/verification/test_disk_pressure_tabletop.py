"""Offline decision exercise for synthetic disk and asset pressure cases."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/runbooks/disk-pressure-tabletop.md"

RECOVERY = {
    "capacity_stable",
    "mount_visibility",
    "sql_asset_integrity",
    "receipt_integrity",
}


def decide(observations):
    """Return an admission posture and recovery gate from observed facts."""
    inode_exhausted = observations.get("inode_exhausted") is True
    mount_visible = observations.get("mount_visible") is True
    integrity_uncertain = observations.get("integrity_uncertain") is True

    if inode_exhausted or not mount_visible or integrity_uncertain:
        admission = "restricted"
    else:
        admission = "normal"

    checks = observations.get("recovery", {})
    recovery = "eligible for owner decision" if all(
        checks.get(name) is True for name in RECOVERY
    ) else "hold restrictions"
    return admission, recovery


class DiskPressureTabletopTest(unittest.TestCase):
    def test_runbook_has_local_references_and_synthetic_boundaries(self):
        content = DOCUMENT.read_text()
        links = re.findall(r"\]\(([^)]+)\)", content)
        for link in links:
            if link.startswith(("https://", "http://", "#")):
                continue
            target = (DOCUMENT.parent / link.partition("#")[0]).resolve()
            with self.subTest(link=link):
                self.assertTrue(target.is_file())
        for phrase in (
            "inode exhaustion with free bytes",
            "asset mount visibility lost",
            "capacity recovering; receipt integrity unresolved",
            "Blank handoff",
            "not a completed drill",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, content)

    def test_each_synthetic_observation_restricts_admission(self):
        base = {"inode_exhausted": False, "mount_visible": True,
                "integrity_uncertain": False,
                "recovery": {name: True for name in RECOVERY}}
        cases = (
            {**base, "inode_exhausted": True},
            {**base, "mount_visible": False},
            {**base, "integrity_uncertain": True},
        )
        for observations in cases:
            with self.subTest(observations=observations):
                self.assertEqual(decide(observations)[0], "restricted")

    def test_every_single_unmet_recovery_requirement_holds_restrictions(self):
        for missing in RECOVERY:
            checks = {name: True for name in RECOVERY}
            checks[missing] = False
            with self.subTest(missing=missing):
                self.assertEqual(
                    decide({"mount_visible": True, "recovery": checks})[1],
                    "hold restrictions",
                )
                del checks[missing]
                self.assertEqual(
                    decide({"mount_visible": True, "recovery": checks})[1],
                    "hold restrictions",
                )

    def test_only_complete_recovery_evidence_allows_owner_decision(self):
        checks = {name: True for name in RECOVERY}
        observations = {"mount_visible": True, "recovery": checks}
        self.assertEqual(decide(observations),
                         ("normal", "eligible for owner decision"))

    def test_missing_facts_fail_closed_for_admission(self):
        self.assertEqual(decide({}), ("restricted", "hold restrictions"))


if __name__ == "__main__":
    unittest.main()
