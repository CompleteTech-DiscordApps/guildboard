"""Exercise dependency reachability without changing canonical planning files."""
import copy
import unittest
from unittest.mock import patch

from scripts.verification import t12_regression_matrix as regression


class MatrixReachabilityTest(unittest.TestCase):
    def setUp(self):
        self.matrix = regression.load(regression.ROOT, regression.MATRIX)
        self.backlog = regression.load(regression.ROOT, regression.BACKLOG)
        self.items = {item["id"]: item for item in self.backlog["items"]}

    def audit_with_backlog(self, backlog, matrix):
        original_load = regression.load
        with patch.object(regression, "load", side_effect=lambda root, path: (
            backlog if path == regression.BACKLOG else original_load(root, path)
        )):
            return regression.audit(regression.ROOT, matrix)

    @staticmethod
    def disconnect(items, target):
        incoming = []
        for item in items.values():
            if target in item["dependencies"]:
                incoming.append(item["id"])
                item["dependencies"] = [dep for dep in item["dependencies"] if dep != target]
        return incoming

    def test_indirect_trace_verification_lost_and_restored(self):
        target = "GB-T0.01.01.V1"
        trace = regression.load(regression.ROOT, regression.TRACE)
        self.assertTrue(any(target in row["tests"] and row["release"] in {"MVP", "v1.0"}
                            for row in trace))
        self.assertIn(target, regression.prerequisite_closure(regression.G3, self.items))
        self.assertNotIn(target, self.items[regression.G3]["dependencies"])
        self.assertNotIn(target, regression.prerequisite_closure(regression.G1, self.items))
        changed = copy.deepcopy(self.backlog)
        items = {item["id"]: item for item in changed["items"]}
        removed = self.disconnect(items, target)
        self.assertTrue(removed)
        self.assertIn(target, items)
        self.assertNotIn(target, regression.prerequisite_closure(regression.G3, items))
        for gate in regression.GATES:
            self.assertEqual(items[gate]["dependencies"], self.items[gate]["dependencies"])
        with self.assertRaisesRegex(ValueError, r"verification outside G3 prerequisite closure"):
            self.audit_with_backlog(changed, self.matrix)
        # Restore one original edge whose parent remains reachable from G3.
        parent = next(key for key in removed if key in regression.prerequisite_closure(regression.G3, items))
        items[parent]["dependencies"].append(target)
        self.assertIn(target, regression.prerequisite_closure(regression.G3, items))
        self.audit_with_backlog(changed, self.matrix)
        regression.audit(regression.ROOT, self.matrix)

    def test_mandatory_mvp_verification_disconnected_from_g1(self):
        target = "GB-T1.01.01.V1"
        self.assertTrue(any(target in ids for ids in self.matrix["mvp"].values()))
        self.assertIn(target, regression.prerequisite_closure(regression.G1, self.items))
        changed = copy.deepcopy(self.backlog)
        items = {item["id"]: item for item in changed["items"]}
        removed = self.disconnect(items, target)
        self.assertIn(regression.G1, removed)
        self.assertIn(target, items)
        self.assertNotIn(target, regression.prerequisite_closure(regression.G1, items))
        matrix = copy.deepcopy(self.matrix)
        matrix["nativePrerequisites"][regression.G1] = sorted(items[regression.G1]["dependencies"])
        with self.assertRaisesRegex(ValueError, r"mandatory MVP direct verification outside G1 prerequisite closure"):
            self.audit_with_backlog(changed, matrix)
        regression.audit(regression.ROOT, self.matrix)

    def test_diamond_keeps_reachability_until_both_paths_are_removed(self):
        items = {
            "gate": {"dependencies": ["left", "right"]},
            "left": {"dependencies": ["verification"]},
            "right": {"dependencies": ["verification"]},
            "verification": {"dependencies": []},
        }
        self.assertIn("verification", regression.prerequisite_closure("gate", items))
        items["left"]["dependencies"].clear()
        self.assertIn("verification", regression.prerequisite_closure("gate", items))
        items["right"]["dependencies"].clear()
        self.assertNotIn("verification", regression.prerequisite_closure("gate", items))


if __name__ == "__main__":
    unittest.main()
