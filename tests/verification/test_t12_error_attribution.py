import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/verification/t12_error_attribution.py"


def run_record(run):
    return {
        "runs": [run],
    }


def base_run(**updates):
    value = {
        "run_id": "synthetic-a",
        "coverage_complete": True,
        "eligible_volume": 10_000,
        "observations": [],
        "explanations": [],
    }
    value.update(updates)
    return value


class ErrorAttributionTests(unittest.TestCase):
    def invoke(self, document):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "input.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            before = path.read_bytes()
            result = subprocess.run(
                [sys.executable, "-I", str(SCRIPT), str(path)],
                cwd=directory,
                capture_output=True,
                text=True,
            )
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(set(p.name for p in Path(directory).iterdir()), {"input.json"})
            return result

    def result(self, run):
        proc = self.invoke(run_record(run))
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return json.loads(proc.stdout)["runs"][0]

    def test_exact_threshold_and_one_additional_error(self):
        observations = [{"observation_id": f"e{i}", "category": "application_error"}
                        for i in range(11)]
        ten = self.result(base_run(observations=observations[:10]))
        eleven = self.result(base_run(observations=observations))
        self.assertEqual((ten["numerator"], ten["denominator"], ten["fraction"], ten["comparison"]),
                         (10, 10_000, "1/1000", "at_or_below_candidate"))
        self.assertEqual((eleven["numerator"], eleven["fraction"], eleven["comparison"]),
                         (11, "11/10000", "above_candidate"))

    def test_reviewed_repeated_mismatched_and_contradictory_explanations(self):
        run = base_run(
            explanations=[
                {"run_id": "synthetic-a", "observation_id": "explained", "reviewed": True, "state": "explained"},
                {"run_id": "synthetic-a", "observation_id": "repeat", "reviewed": True, "state": "explained"},
                {"run_id": "synthetic-a", "observation_id": "repeat", "reviewed": True, "state": "explained"},
                {"run_id": "synthetic-a", "observation_id": "conflict", "reviewed": True, "state": "explained"},
                {"run_id": "synthetic-a", "observation_id": "conflict", "reviewed": True, "state": "contradictory"},
                {"run_id": "synthetic-b", "observation_id": "explained", "reviewed": True, "state": "explained"},
                {"run_id": "synthetic-a", "observation_id": "unknown", "reviewed": True, "state": "explained"},
                {"run_id": "synthetic-a", "observation_id": "unreviewed", "reviewed": False, "state": "explained"},
            ],
            observations=[
                {"observation_id": "explained", "category": "application_error"},
                {"observation_id": "repeat", "category": "application_error"},
                {"observation_id": "conflict", "category": "application_error"},
                {"observation_id": "unreviewed", "category": "application_error"},
                {"observation_id": "throttle", "category": "throttling"},
            ],
        )
        result = self.result(run)
        by_id = {item["observation_id"]: item for item in result["application_errors"]}
        self.assertEqual(by_id["explained"]["attribution"], "explained")
        self.assertEqual(by_id["repeat"]["explanation_count"], 2)
        self.assertEqual(by_id["repeat"]["attribution"], "explained")
        self.assertEqual(by_id["conflict"]["attribution"], "contradictory")
        self.assertEqual(result["numerator"], 2)
        self.assertEqual(result["contradictory_application_errors"], 1)
        self.assertEqual(len(result["rejected_mismatched_explanations"]), 2)
        self.assertEqual(len(result["unreviewed_explanations"]), 1)
        self.assertEqual(by_id["unreviewed"]["attribution"], "unresolved")
        self.assertEqual(result["other_failure_counts"]["throttling"], 1)

    def test_non_application_failures_stay_out_of_numerator(self):
        categories = ("conflict", "throttling", "dropped_offered_work", "generator_saturation")
        result = self.result(base_run(observations=[
            {"observation_id": str(i), "category": category}
            for i, category in enumerate(categories)
        ]))
        self.assertEqual(result["numerator"], 0)
        self.assertEqual(result["comparison"], "at_or_below_candidate")
        self.assertEqual(sum(result["other_failure_counts"].values()), 4)

    def test_missing_zero_and_incomplete_denominators_are_indeterminate(self):
        cases = [
            (base_run(eligible_volume=None), "missing_denominator", None),
            (base_run(eligible_volume=0), "zero_eligible_volume", 0),
            (base_run(coverage_complete=False), "incomplete_observation_coverage", 10_000),
        ]
        for run, reason, denominator in cases:
            with self.subTest(reason=reason):
                result = self.result(run)
                self.assertEqual(result["comparison"], "indeterminate")
                self.assertEqual(result["indeterminate_reason"], reason)
                self.assertEqual(result["denominator"], denominator)
                self.assertIsNone(result["fraction"])

    def test_runs_are_not_pooled(self):
        doc = {"runs": [
            base_run(run_id="one", observations=[{"observation_id": "x", "category": "application_error"}]),
            base_run(run_id="two", eligible_volume=5_000,
                     observations=[{"observation_id": "y", "category": "application_error"}]),
        ]}
        proc = self.invoke(doc)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        results = json.loads(proc.stdout)["runs"]
        self.assertEqual([item["run_id"] for item in results], ["one", "two"])
        self.assertEqual([item["denominator"] for item in results], [10_000, 5_000])

    def test_invalid_records_fail_closed(self):
        bad_runs = [
            base_run(eligible_volume=True),
            base_run(coverage_complete=1),
            base_run(observations=[{"observation_id": "x", "category": "application_error"},
                                   {"observation_id": "x", "category": "conflict"}]),
            base_run(observations=[{"observation_id": "x", "category": "not-a-category"}]),
            base_run(explanations=[{"run_id": "synthetic-a", "observation_id": "x",
                                    "reviewed": True, "state": "approved"}]),
        ]
        for run in bad_runs:
            with self.subTest(run=run):
                proc = self.invoke(run_record(run))
                self.assertEqual(proc.returncode, 2)
                self.assertIn("Attribution error:", proc.stderr)


if __name__ == "__main__":
    unittest.main()
