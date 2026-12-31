import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_copy_retirement import RetirementInputError, preview_retirements

MEMBERS = ("database", "replay", "asset")
POINTS = [{"id": "point-a", "required_members": list(MEMBERS)},
          {"id": "point-b", "required_members": list(MEMBERS)}]


def copy(inventory_id, destination, name, available, refs):
    return {"inventory_id": inventory_id, "destination": destination, "name": name,
            "available": available, "members": [
                {"restore_point": point, "copy_set": set_id, "member": member}
                for point, set_id, member in refs]}


COPIES = [
    copy("a-db", "vault-a", "backup.tar", True, [("point-a", "set-a", "database")]),
    copy("a-replay", "vault-a", "backup.tar", True, [("point-a", "set-a", "replay")]),
    copy("a-asset", "vault-a", "backup.tar", True, [("point-a", "set-a", "asset")]),
    copy("b-db", "vault-b", "backup.tar", True, [("point-a", "set-b", "database")]),
    copy("b-replay", "vault-b", "backup.tar", True, [("point-a", "set-b", "replay")]),
    copy("b-asset", "vault-b", "backup.tar", True, [("point-a", "set-b", "asset")]),
    copy("unavailable", "vault-c", "backup.tar", False,
         [("point-a", "set-c", member) for member in MEMBERS]),
    copy("shared", "vault-a", "common.bin", True,
         [("point-a", "set-a", "database"), ("point-b", "set-pb", "database")]),
    copy("pb-rest", "vault-b", "tail.bin", True,
         [("point-b", "set-pb", member) for member in MEMBERS if member != "database"]),
]


class CopyRetirementTests(unittest.TestCase):
    def test_retirements_individually_safe_can_jointly_break_coverage(self):
        for retirement in (("a-db", "a-replay", "a-asset"),
                           ("b-db", "b-replay", "b-asset")):
            self.assertEqual(preview_retirements(POINTS, COPIES, retirement)["points"][0]["status"], "covered")
        result = preview_retirements(POINTS, COPIES,
                                     ["a-db", "a-replay", "a-asset", "b-db", "b-replay", "b-asset"])
        self.assertEqual(result["points"][0]["status"], "known_loss")

    def test_duplicate_names_on_distinct_destinations_are_distinct_copies(self):
        result = preview_retirements(POINTS, COPIES, ["a-db", "a-replay", "a-asset"])
        self.assertEqual(result["points"][0]["status"], "covered")

    def test_unavailable_copy_and_intact_alternative(self):
        result = preview_retirements(POINTS, COPIES, ["a-db", "a-replay", "a-asset"])
        self.assertEqual(result["points"][0]["status"], "covered")
        no_alt = preview_retirements(POINTS, COPIES,
                                     ["a-db", "a-replay", "a-asset", "b-db", "b-replay", "b-asset"])
        self.assertEqual(no_alt["points"][0]["status"], "known_loss")

    def test_shared_inventory_identity_is_retired_for_every_reference(self):
        result = preview_retirements(POINTS, COPIES, ["shared"])
        self.assertEqual(result["points"][0]["status"], "covered")
        self.assertEqual(result["points"][1]["status"], "known_loss")

    def test_retention_obligations_are_reported(self):
        result = preview_retirements(POINTS, COPIES, ["shared"], ["shared"])
        self.assertEqual(result["retention_obligations_retired"], ["shared"])

    def test_permutations_have_deterministic_output(self):
        expected = preview_retirements(POINTS, COPIES, ["a-db", "b-db"], ["shared"])
        actual = preview_retirements(list(reversed(POINTS)), list(reversed(COPIES)),
                                     ["b-db", "a-db"], ["shared"])
        self.assertEqual(actual, expected)

    def test_invalid_records_rejected(self):
        bad_points = [[], [{"id": "point-a", "required_members": ["database", "database"]}],
                      [{"id": "point-a", "required_members": []}],
                      [{"id": "point-a", "required_members": list(MEMBERS), "extra": 1}]]
        for points in bad_points:
            with self.subTest(points=points), self.assertRaises(RetirementInputError):
                preview_retirements(points, COPIES, [])
        for copies in ([{}], [copy("x", "v", "n", 1, [("point-a", "s", "database")])],
                       [copy("x", "v", "n", True, [("missing", "s", "database")])],
                       [copy("x", "v", "n", True, [("point-a", "s", "unknown")])]):
            with self.subTest(copies=copies), self.assertRaises(RetirementInputError):
                preview_retirements(POINTS, copies, [])

    def test_unknown_retirement_and_obligation_rejected(self):
        for retire, obligations in ((["missing"], []), ([], ["missing"])):
            with self.subTest(retire=retire), self.assertRaises(RetirementInputError):
                preview_retirements(POINTS, COPIES, retire, obligations)


if __name__ == "__main__":
    unittest.main()
