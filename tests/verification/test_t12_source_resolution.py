import copy
import json
import tempfile
import unittest
from pathlib import Path

from scripts.verification import t12_source_resolution as resolver


class T12SourceResolutionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "planning").mkdir()
        (self.root / "docs/research").mkdir(parents=True)
        (self.root / "docs/specifications").mkdir(parents=True)
        self.trace = [{
            "feature": "GB-T12.04.02", "requirement": "run acceptance checks",
            "workstream": "T12", "release_gate": "GB-T13.G3",
            "tests": ["GB-T12.04.02.V1"], "documentation": "GB-T12.D1",
        }]
        self.platforms = {"external_rows": [
            {"id": "vps-network", "environment": "owned VPS", "status": "not-run",
             "required_evidence": ["https", "wss"]},
            {"id": "vps-load", "environment": "owned VPS load", "status": "not-run",
             "required_evidence": ["bounded-load"]},
        ]}
        self._write("planning/traceability.json", self.trace)
        self._write("docs/research/t12-validation-matrix.json", self.platforms)
        self._write("docs/specifications/contract.md", "contract\n")
        self.report = {"requirements": [{
            "workstream": self.trace[0]["workstream"], "gate": self.trace[0]["release_gate"],
            "verification": self.trace[0]["tests"], "handoff": self.trace[0]["documentation"],
            "feature": self.trace[0]["feature"], "text": self.trace[0]["requirement"],
            "source": "planning/traceability.json#/0",
            "scopeObservationLinks": [{
                "row": ["platform-network", "vps-network"], "source": "docs/specifications/contract.md",
                "environmentSource": "docs/research/t12-validation-matrix.json#/external_rows/0",
            }], "issueLevelObservationLinks": [],
        }], "mvp": [{"source": "docs/specifications/contract.md", "observations": []}]}

    def tearDown(self):
        self.temp.cleanup()

    def _write(self, name, value):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(value, str):
            path.write_text(value, encoding="utf-8")
        else:
            path.write_text(json.dumps(value), encoding="utf-8")

    def test_unchanged_controls_and_plain_specification_resolve(self):
        self.assertEqual(resolver.resolve_report(self.report, self.root), [])

    def test_trace_array_insertion_marks_saved_pointer_stale(self):
        self._write("planning/traceability.json", [{"feature": "new"}, *self.trace])
        stale = resolver.resolve_report(self.report, self.root)
        self.assertEqual(len(stale), 1)
        self.assertIn("traceability record does not match", stale[0]["reason"])

    def test_reordered_platform_rows_mark_saved_environment_pointer_stale(self):
        self._write("docs/research/t12-validation-matrix.json",
                    {"external_rows": list(reversed(self.platforms["external_rows"]))})
        stale = resolver.resolve_report(self.report, self.root)
        self.assertEqual(len(stale), 1)
        self.assertIn("platform row does not match", stale[0]["reason"])

    def test_incorrect_requirement_pointer_segment_is_stale(self):
        report = copy.deepcopy(self.report)
        report["requirements"][0]["source"] = "planning/traceability.json#/missing"
        stale = resolver.resolve_report(report, self.root)
        self.assertEqual(len(stale), 1)
        self.assertIn("unresolved pointer", stale[0]["reason"])

    def test_missing_plain_specification_document_is_stale(self):
        report = copy.deepcopy(self.report)
        report["mvp"][0]["source"] = "docs/specifications/missing.md"
        stale = resolver.resolve_report(report, self.root)
        self.assertEqual(len(stale), 1)
        self.assertIn("does not resolve to a file", stale[0]["reason"])

    def test_different_valid_requirement_record_is_stale(self):
        self._write("planning/traceability.json", [{**self.trace[0], "release_gate": "GB-T13.G1"}])
        stale = resolver.resolve_report(self.report, self.root)
        self.assertEqual(len(stale), 1)
        self.assertIn("does not match report identity or fields", stale[0]["reason"])


if __name__ == "__main__":
    unittest.main()
