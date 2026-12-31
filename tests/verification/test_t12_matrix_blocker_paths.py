"""Offline graph checks for declared T12 matrix prerequisites."""
import unittest

from scripts.verification import t12_matrix_blocker_paths as paths
from scripts.verification import t12_regression_matrix as regression


def issue(issue_id, dependencies=()):
    return {"id": issue_id, "dependencies": list(dependencies)}


def audit(gates, rows=()):
    return {
        "gates": {gate: {"issue": number, "prerequisites": list(dependencies)}
                  for gate, number, dependencies in gates},
        "rows": list(rows),
    }


class MatrixBlockerPathsTest(unittest.TestCase):
    def test_diamond_reports_shared_prerequisite_and_deterministic_shortest_chain(self):
        manifest = {"items": [
            issue("gate", ["left", "right"]), issue("left", ["base"]),
            issue("right", ["base"]), issue("base"), issue("disconnected"),
        ]}
        result = paths.analyze(audit([("gate", 1, ["left", "right"])]), manifest)
        gate = result["gates"][0]
        self.assertEqual(gate["directDependencies"], ["left", "right"])
        self.assertEqual(gate["transitiveDependencies"], ["base", "left", "right"])
        chains = {row["id"]: row["chain"] for row in gate["prerequisites"]}
        self.assertEqual(chains["base"], ["gate", "left", "base"])
        self.assertEqual(gate["cycles"], [])
        self.assertEqual(result["sharedDependencies"], [])

    def test_cycle_and_missing_reference_are_reported_separately(self):
        manifest = {"items": [issue("gate", ["left"]), issue("left", ["gate", "absent"])]}
        gate = paths.analyze(audit([("gate", 2, ["left"])]), manifest)["gates"][0]
        self.assertEqual(gate["missingReferences"], [{"from": "left", "id": "absent"}])
        self.assertEqual(gate["cycles"], [["gate", "left", "gate"]])
        self.assertEqual(gate["transitiveDependencies"], ["left"])

    def test_overlapping_cycles_closed_by_cross_edge_are_both_reported(self):
        manifest = {"items": [
            issue("A", ["B", "C"]), issue("B", ["C"]), issue("C", ["A"]),
        ]}
        gate = paths.analyze(audit([("A", 7, ["B", "C"])]), manifest)["gates"][0]
        self.assertEqual(gate["cycles"], [["A", "B", "C", "A"], ["A", "C", "A"]])

    def test_disconnected_component_is_not_reported(self):
        manifest = {"items": [issue("gate", ["needed"]), issue("needed"),
                              issue("orphan-a", ["orphan-b"]), issue("orphan-b")]}
        gate = paths.analyze(audit([("gate", 3, ["needed"])]), manifest)["gates"][0]
        self.assertEqual(gate["transitiveDependencies"], ["needed"])
        self.assertEqual(gate["missingReferences"], [])

    def test_all_environments_for_a_shared_issue_row_are_included(self):
        manifest = {"items": [issue("gate", ["shared"]), issue("shared")]}
        rows = [
            {"issueId": "shared", "id": "same-row", "environment": "local"},
            {"issueId": "shared", "id": "same-row", "environment": "hosted"},
        ]
        gate = paths.analyze(audit([("gate", 4, ["shared"])], rows), manifest)["gates"][0]
        self.assertEqual(gate["prerequisites"][0]["rowEnvironments"], [
            {"row": "same-row", "environment": "hosted"},
            {"row": "same-row", "environment": "local"},
        ])

    def test_dependency_shared_by_selected_gates_is_not_a_cycle(self):
        manifest = {"items": [issue("gate-a", ["common"]), issue("gate-b", ["common"]), issue("common")]}
        result = paths.analyze(audit([("gate-a", 5, ["common"]), ("gate-b", 6, ["common"])]), manifest)
        self.assertEqual(result["sharedDependencies"], [{"id": "common", "gates": ["gate-a", "gate-b"]}])
        self.assertTrue(all(gate["cycles"] == [] for gate in result["gates"]))

    def test_actual_repository_audit_and_manifest(self):
        matrix_audit = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        report = paths.analyze(matrix_audit, paths.load_manifest(regression.ROOT))
        self.assertEqual({gate["id"] for gate in report["gates"]}, set(regression.GATES))
        for gate in report["gates"]:
            self.assertEqual(gate["directDependencies"], matrix_audit["gates"][gate["id"]]["prerequisites"])
            self.assertEqual(gate["missingReferences"], [])
            self.assertEqual(gate["cycles"], [])
            self.assertTrue(all(item["chain"][0] == gate["id"] for item in gate["prerequisites"]))
        self.assertIn("issue status is not evaluated", report["relationshipMeaning"])


if __name__ == "__main__":
    unittest.main()
