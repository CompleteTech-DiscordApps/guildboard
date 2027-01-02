import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_copy_independence import (  # noqa: E402
    CopyObservation,
    RequiredItem,
    review_copy_independence,
)


REQUIRED = [
    RequiredItem("db", "database", "cut-7"),
    RequiredItem("replay-8", "replay", "cut-7"),
    RequiredItem("asset-1", "asset", "cut-7"),
    RequiredItem("key-ref", "key", "cut-7"),
]


def complete_copies():
    return [
        CopyObservation("db", "cut-7", "remote-db", "region-b", True),
        CopyObservation("replay-8", "cut-7", "remote-replay", "region-b", True),
        CopyObservation("asset-1", "cut-7", "remote-assets", "region-b", True),
        CopyObservation("key-ref", "cut-7", "remote-keys", "region-c", True),
    ]


class CopyIndependenceTests(unittest.TestCase):
    def test_complete_independent_recovery_set(self):
        result = review_copy_independence(REQUIRED, complete_copies(), "source-vps")
        self.assertTrue(result["recoverable"])
        self.assertEqual([item["status"] for item in result["items"]],
                         ["independent"] * 4)

    def test_shared_mount_aliases_are_one_source_location(self):
        copies = [
            CopyObservation("db", "cut-7", "shared-mount", "source-vps", True),
            CopyObservation("replay-8", "cut-7", "shared-mount", "source-vps", True),
            CopyObservation("asset-1", "cut-7", "shared-mount", "source-vps", True),
            CopyObservation("key-ref", "cut-7", "remote-keys", "region-c", True),
        ]
        result = review_copy_independence(REQUIRED, copies, "source-vps")
        self.assertFalse(result["recoverable"])
        self.assertEqual([item["status"] for item in result["items"]],
                         ["missing", "missing", "missing", "independent"])
        for item in result["items"][:3]:
            self.assertEqual(item["removed_source_locations"], ["shared-mount"])

    def test_missing_replay_segment_is_proven_missing(self):
        copies = [copy for copy in complete_copies() if copy.item_id != "replay-8"]
        result = review_copy_independence(REQUIRED, copies, "source-vps")
        replay = result["items"][1]
        self.assertEqual(replay["status"], "missing")
        self.assertEqual(replay["unknown_domain_locations"], [])

    def test_unavailable_key_reference_is_missing_without_reading_key_material(self):
        copies = [copy for copy in complete_copies() if copy.item_id != "key-ref"]
        copies.append(CopyObservation("key-ref", "cut-7", "remote-keys", "region-c", False))
        result = review_copy_independence(REQUIRED, copies, "source-vps")
        self.assertEqual(result["items"][3]["status"], "missing")

    def test_wrong_generation_copy_is_not_accepted(self):
        copies = [copy for copy in complete_copies() if copy.item_id != "replay-8"]
        copies.append(CopyObservation("replay-8", "cut-6", "remote-replay", "region-b", True))
        result = review_copy_independence(REQUIRED, copies, "source-vps")
        self.assertEqual(result["items"][1]["status"], "missing")

    def test_unknown_domain_is_separate_from_missing(self):
        copies = [copy for copy in complete_copies() if copy.item_id != "asset-1"]
        copies.append(CopyObservation("asset-1", "cut-7", "opaque-location", None, True))
        result = review_copy_independence(REQUIRED, copies, "source-vps")
        self.assertEqual(result["items"][2]["status"], "unknown_domain")
        self.assertEqual(result["items"][2]["unknown_domain_locations"], ["opaque-location"])

    def test_unknown_alias_prevents_known_domain_from_proving_independence(self):
        for known_domain in ("region-b", "source-vps"):
            with self.subTest(known_domain=known_domain):
                copies = [copy for copy in complete_copies() if copy.item_id != "db"] + [
                    CopyObservation("db", "cut-7", "remote-db", known_domain, True),
                    CopyObservation("db", "cut-7", "remote-db", None, True),
                ]
                result = review_copy_independence(REQUIRED, copies, "source-vps")
                database = result["items"][0]
                self.assertFalse(result["recoverable"])
                self.assertEqual(database["status"], "unknown_domain")
                self.assertEqual(database["independent_locations"], [])
                self.assertEqual(database["unknown_domain_locations"], ["remote-db"])
                self.assertEqual(database["removed_source_locations"], [])

    def test_conflicting_alias_domain_evidence_is_unknown(self):
        copies = [
            CopyObservation("db", "cut-7", "shared-id", "source-vps", True),
            CopyObservation("asset-1", "cut-7", "shared-id", "region-b", True),
        ]
        result = review_copy_independence(REQUIRED, copies, "source-vps")
        self.assertEqual(result["items"][0]["status"], "unknown_domain")
        self.assertEqual(result["items"][2]["status"], "unknown_domain")

    def test_invalid_and_ambiguous_inputs_are_rejected(self):
        with self.assertRaises(ValueError):
            review_copy_independence([], [], "source-vps")
        with self.assertRaises(ValueError):
            review_copy_independence([RequiredItem("db", [], "cut-7")], [], "source-vps")
        with self.assertRaises(ValueError):
            review_copy_independence(REQUIRED + [REQUIRED[0]], [], "source-vps")
        with self.assertRaises(ValueError):
            review_copy_independence(REQUIRED, [CopyObservation("db", "cut-7", "x", "", True)], "source-vps")
        with self.assertRaises(ValueError):
            review_copy_independence(REQUIRED, [CopyObservation("db", "cut-7", "x", "r", 1)], "source-vps")
