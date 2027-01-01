import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_backup_failure_domains import InventoryError, assess_failure_domains


def generation(generation_id, lineage, location, *, verified=True, copies=None):
    artifacts = [("sql", "v1"), ("replay", "v1"), ("asset", "v2")]
    if copies is None:
        copies = [
            {
                "class": artifact_class,
                "version": version,
                "locations": [location],
                "location_evidence_complete": True,
                "content_verified": True,
            }
            for artifact_class, version in artifacts
        ]
    return {
        "generation_id": generation_id,
        "lineage_id": lineage,
        "verified": verified,
        "required_artifacts": [
            {"class": artifact_class, "version": version}
            for artifact_class, version in artifacts
        ],
        "copies": copies,
    }


def scenario(scenario_id, *locations):
    return {"scenario_id": scenario_id, "failed_locations": list(locations)}


class BackupFailureDomainTests(unittest.TestCase):
    def test_unverified_intact_generation_is_unknown(self):
        result = assess_failure_domains(
            {"generations": [generation("g1", "line-a", "safe", verified=False)]},
            [scenario("no-failures")],
        )[0]
        self.assertEqual(result["status"], "unknown")
        self.assertIsNone(result["surviving_generation_id"])
        self.assertEqual(result["missing_artifact_classes"], [])

    def test_verified_intact_generation_survives_after_unverified_one(self):
        result = assess_failure_domains(
            {"generations": [
                generation("g1", "line-a", "safe", verified=False),
                generation("g2", "line-b", "safe"),
            ]},
            [scenario("no-failures")],
        )[0]
        self.assertEqual(result["status"], "survives")
        self.assertEqual(result["surviving_generation_id"], "g2")
        self.assertEqual(result["surviving_lineage_id"], "line-b")

    def test_colocated_replicas_are_removed_together(self):
        copies = [
            {
                "class": "sql",
                "version": "v1",
                "locations": ["same-site"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
            {
                "class": "sql",
                "version": "v1",
                "locations": ["same-site"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
            {
                "class": "replay",
                "version": "v1",
                "locations": ["same-site"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
            {
                "class": "asset",
                "version": "v2",
                "locations": ["same-site"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
        ]
        result = assess_failure_domains(
            {"generations": [generation("g1", "line-a", "unused", copies=copies)]},
            [scenario("site-loss", "same-site")],
        )[0]
        self.assertEqual(result["status"], "lost")
        self.assertEqual(result["missing_artifact_classes"], ["asset", "replay", "sql"])

    def test_shared_location_across_generations_and_surviving_independent_set(self):
        inventory = {
            "generations": [
                generation("g1", "line-a", "shared"),
                generation("g2", "line-b", "independent"),
            ]
        }
        results = assess_failure_domains(
            inventory, [scenario("shared-loss", "shared"), scenario("both-loss", "shared", "independent")]
        )
        self.assertEqual(results[0]["status"], "survives")
        self.assertEqual(results[0]["surviving_generation_id"], "g2")
        self.assertEqual(results[0]["surviving_lineage_id"], "line-b")
        self.assertEqual(results[1]["status"], "lost")

    def test_missing_location_evidence_is_unknown(self):
        copies = [
            {
                "class": "sql",
                "version": "v1",
                "locations": ["failed"],
                "location_evidence_complete": False,
                "content_verified": True,
            },
            {
                "class": "replay",
                "version": "v1",
                "locations": ["safe"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
            {
                "class": "asset",
                "version": "v2",
                "locations": ["safe"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
        ]
        result = assess_failure_domains(
            {"generations": [generation("g1", "line-a", "unused", copies=copies)]},
            [scenario("partial", "failed")],
        )[0]
        self.assertEqual(result["status"], "unknown")
        self.assertIn("sql", result["unknown_artifact_classes"])

    def test_unverifiable_copy_does_not_establish_survival(self):
        copies = [
            {
                "class": "sql",
                "version": "v1",
                "locations": ["safe"],
                "location_evidence_complete": True,
                "content_verified": False,
            },
            {
                "class": "replay",
                "version": "v1",
                "locations": ["safe"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
            {
                "class": "asset",
                "version": "v2",
                "locations": ["safe"],
                "location_evidence_complete": True,
                "content_verified": True,
            },
        ]
        result = assess_failure_domains(
            {"generations": [generation("g1", "line-a", "unused", copies=copies)]},
            [scenario("copy-unverified")],
        )[0]
        self.assertEqual(result["status"], "unknown")
        self.assertEqual(result["surviving_generation_id"], None)

    def test_complementary_fragments_from_incompatible_generations_do_not_combine(self):
        first = generation("g1", "line-a", "safe")
        second = generation("g2", "line-b", "safe")
        first["copies"] = [copy for copy in first["copies"] if copy["class"] != "asset"]
        second["copies"] = [copy for copy in second["copies"] if copy["class"] == "asset"]
        result = assess_failure_domains(
            {"generations": [first, second]}, [scenario("fragmented")]
        )[0]
        self.assertEqual(result["status"], "lost")
        self.assertIn("asset", result["missing_artifact_classes"])

    def test_artifact_versions_are_not_collapsed(self):
        item = generation("g1", "line-a", "safe")
        item["required_artifacts"].append({"class": "sql", "version": "v2"})
        result = assess_failure_domains(
            {"generations": [item]}, [scenario("wrong-version")]
        )[0]
        self.assertEqual(result["status"], "lost")
        self.assertEqual(result["missing_artifact_classes"], ["sql"])

    def test_invalid_shapes_fail_closed(self):
        good = {"generations": [generation("g1", "line-a", "safe")]}
        with self.assertRaises(InventoryError):
            assess_failure_domains(good, [scenario("duplicate", "safe"), scenario("duplicate")])
        broken = {"generations": [generation("g1", "line-a", "safe")]}
        broken["generations"][0]["verified"] = 1
        with self.assertRaises(InventoryError):
            assess_failure_domains(broken, [scenario("s")])


if __name__ == "__main__":
    unittest.main()
