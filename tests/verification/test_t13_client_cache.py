"""Check the synthetic launch comparison pairings in the T13 exercise."""

import json
from pathlib import Path
import unittest


DOCUMENT = Path(__file__).resolve().parents[2] / "docs/verification/t13-client-cache.md"
DIMENSIONS = ("client_build", "app_build", "sdk", "mapping", "route", "cohort")


def examples():
    text = DOCUMENT.read_text(encoding="utf-8")
    start = text.index("```json\n") + len("```json\n")
    end = text.index("\n```", start)
    return json.loads(text[start:end])


class ClientLaunchPairings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = examples()
        cls.rows = {row["id"]: row for row in data["rows"]}
        cls.pairings = {pair["left"] + ":" + pair["right"]: pair for pair in data["pairings"]}

    def test_available_pairs_change_only_the_named_dimension(self):
        expected = {
            "base-cold:client-B-cold": "client_build",
            "base-cold:app-2-cold": "app_build",
            "base-cold:map-2-cold": "mapping",
            "base-cold:base-warm": "cohort",
            "base-cold:base-override": "route",
        }
        self.assertEqual(set(self.pairings) - {"base-cold:mapping-unavailable"}, set(expected))
        for key, changed in expected.items():
            with self.subTest(pair=key):
                pair = self.pairings[key]
                left, right = self.rows[pair["left"]], self.rows[pair["right"]]
                differences = {field for field in DIMENSIONS if left[field] != right[field]}
                self.assertEqual(pair["changed"], changed)
                self.assertEqual(differences, {changed})
                self.assertEqual(left["prerequisite"], "available")
                self.assertEqual(right["prerequisite"], "available")

    def test_unavailable_mapping_readback_is_inconclusive(self):
        pair = self.pairings["base-cold:mapping-unavailable"]
        left, right = self.rows[pair["left"]], self.rows[pair["right"]]
        self.assertEqual(pair["changed"], "mapping")
        self.assertEqual(right["prerequisite"], "mapping-readback-unavailable")
        self.assertIsNone(right["mapping"])
        self.assertEqual(pair["interpretation"], "inconclusive because mapping prerequisite is unavailable")
        self.assertEqual(left["mapping"], "map-1")

    def test_override_pair_is_not_proxy_acceptance(self):
        pair = self.pairings["base-cold:base-override"]
        self.assertIn("not proxy verification", pair["interpretation"])
        self.assertEqual(self.rows[pair["right"]]["route"], "url-override")


if __name__ == "__main__":
    unittest.main()
