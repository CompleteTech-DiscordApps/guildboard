"""Exercise the release notes comparison through its read-only interface."""

import json
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/release/known_issue_carryover.py"
GUIDE = ROOT / "docs/releases/known-issue-carryover.md"
OLD = "a" * 40
NEW = "b" * 40


def issue(number=1, surface="http-api"):
    return {"issue": f"GB-T13.DEMO{number}", "surface": surface,
            "impact": "List may be incomplete", "workaround": "Retry"}


def resolution(row, revision=NEW):
    return {"issue": row["issue"], "surface": row["surface"],
            "revision": revision, "ref": "synthetic/recheck.md"}


def review(before, after, resolutions=(), prior=()):
    return {
        "previous": {"revision": OLD, "issues": before, "resolutions": list(prior)},
        "candidate": {"revision": NEW, "issues": after, "resolutions": list(resolutions)},
    }


def run_cli(raw):
    return subprocess.run([sys.executable, "-I", "-B", str(SCRIPT)],
                          input=raw, capture_output=True, timeout=5)


class CarryoverTests(unittest.TestCase):
    def compare(self, data):
        result = run_cli(json.dumps(data).encode())
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, b"")
        return json.loads(result.stdout)

    def assert_invalid(self, raw):
        result = run_cli(raw)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, b"invalid review input\n")

    def test_resolution_explains_only_one_surface_and_one_issue(self):
        api, export, other = issue(), issue(surface="data-export"), issue(2)
        evidence = resolution(api)
        result = self.compare(review([api, export, other], [], [evidence]))
        self.assertEqual(result["resolved"], [evidence])
        self.assertEqual(result["omitted"], [export, other])
        self.assertEqual(result["unused_resolutions"], [])

    def test_no_evidence_stale_evidence_and_unrelated_evidence_leave_omission(self):
        row = issue()
        for evidence, reason in (
            ([], None),
            ([resolution(row, OLD)], "revision_mismatch"),
            ([resolution(issue(2))], "no_previous_issue"),
            ([resolution(issue(surface="websocket"))], "no_previous_issue"),
        ):
            with self.subTest(evidence=evidence):
                result = self.compare(review([row], [], evidence))
                self.assertEqual(result["omitted"], [row])
                self.assertEqual(result["resolved"], [])
                self.assertEqual(result["unused_resolutions"], [
                    {"source": "candidate", "reason": reason, **item} for item in evidence
                ])

    def test_history_alone_is_not_an_active_issue(self):
        result = self.compare(review([], [], prior=[resolution(issue(), OLD)]))
        self.assertEqual(result, {
            "previous_revision": OLD, "candidate_revision": NEW,
            "newly_disclosed": [], "continuing": [], "changed": [], "reopened": [],
            "resolved": [], "omitted": [], "unused_resolutions": [],
        })

    def test_show_only_changed_fields_with_both_values(self):
        for fields in ({"workaround": "Refresh"}, {"impact": "List is empty"},
                       {"impact": "List is empty", "workaround": "None known"}):
            with self.subTest(fields=fields):
                old = issue()
                result = self.compare(review([old, issue(2)], [issue(3), issue(2), old | fields]))
                self.assertEqual(result["newly_disclosed"], [issue(3)])
                self.assertEqual(result["continuing"], [issue(2)])
                self.assertEqual(result["changed"], [{
                    "issue": old["issue"], "surface": old["surface"],
                    "changes": {k: {"before": old[k], "after": v} for k, v in fields.items()},
                }])

    def test_reopening_is_scoped_and_active_disclosure_wins_over_resolution(self):
        api, export = issue(), issue(surface="data-export")
        data = review([], [api, export], [resolution(api)], [resolution(api, OLD)])
        result = self.compare(data)
        self.assertEqual(result["reopened"], [api])
        self.assertEqual(result["newly_disclosed"], [export])
        self.assertEqual(result["resolved"], [])
        self.assertEqual(result["unused_resolutions"], [
            {"source": "candidate", "reason": "still_disclosed", **resolution(api)}
        ])

    def test_stale_previous_resolution_does_not_establish_a_reopening(self):
        result = self.compare(review([], [issue()], prior=[resolution(issue())]))
        self.assertEqual(result["reopened"], [])
        self.assertEqual(result["newly_disclosed"], [issue()])
        self.assertEqual(result["unused_resolutions"][0]["reason"], "revision_mismatch")

    def test_reordering_all_lists_preserves_exact_output(self):
        data = review([issue(3), issue(2), issue(1)], [issue(4), issue(5), issue(2)],
                      [resolution(issue(3)), resolution(issue(1))],
                      [resolution(issue(5), OLD), resolution(issue(4), OLD)])
        first = run_cli(json.dumps(data).encode())
        self.assertEqual(first.returncode, 0)
        self.assertEqual(json.loads(first.stdout)["reopened"], [issue(4), issue(5)])
        for snapshot in data.values():
            snapshot["issues"].reverse()
            snapshot["resolutions"].reverse()
        self.assertEqual(run_cli(json.dumps(data).encode()).stdout, first.stdout)

    def test_no_last_write_wins_for_duplicate_scope_or_json_member(self):
        for side in ("previous", "candidate"):
            for field, row in (("issues", issue()), ("resolutions", resolution(issue()))):
                with self.subTest(side=side, field=field):
                    data = review([], [])
                    data[side][field] = [row, row]
                    self.assert_invalid(json.dumps(data).encode())
        raw = json.dumps(review([issue()], [])).replace('"issues":', '"issues": [], "issues":', 1)
        self.assert_invalid(raw.encode())

    def test_reject_malformed_or_unsafe_fields_without_echoing_input(self):
        for patch in ({"issue": ""}, {"surface": ["http-api"]}, {"impact": " "},
                      {"workaround": "line\nbreak"}, {"impact": "x" * 257},
                      {"extra": "private-marker"}, {"issue": "../unscoped"}):
            with self.subTest(patch=patch):
                self.assert_invalid(json.dumps(review([issue() | patch], [])).encode())
        for patch in ({"ref": "../unscoped"}, {"revision": "abc"}, {"ref": None}):
            data = review([issue()], [], [resolution(issue()) | patch])
            self.assert_invalid(json.dumps(data).encode())

    def test_invalid_or_incomplete_snapshot_cannot_be_treated_as_empty(self):
        for side in ("previous", "candidate"):
            for patch in ({"issues": None}, {"resolutions": {}}, {"revision": "abc"},
                          {"revision": "B" * 40}, {"unknown": "private-marker"}):
                data = review([issue()], [])
                data[side].update(patch)
                self.assert_invalid(json.dumps(data).encode())
            data = review([issue()], [])
            del data[side]["issues"]
            self.assert_invalid(json.dumps(data).encode())

    def test_bounds_and_incomplete_input(self):
        rows = [issue(n) for n in range(128)]
        data = review(rows, [])
        self.assertEqual(len(self.compare(data)["omitted"]), 128)
        data["previous"]["issues"].append(issue(128))
        self.assert_invalid(json.dumps(data).encode())
        raw = json.dumps(review([], [])).encode()
        self.assertEqual(run_cli(raw.ljust(256 * 1024)).returncode, 0)
        for bad in (raw.ljust(256 * 1024 + 1), raw[:-1], b"\xff", b"[" * 2000, b"{}"):
            self.assert_invalid(bad)

    def test_workbook_example_runs_as_written(self):
        text = GUIDE.read_text(encoding="utf-8")
        self.assertIn("(notes-review-workbook.md#known-limitations-and-notices)", text)
        example = text.split("```json\n", 1)[1].split("\n```", 1)[0]
        result = run_cli(example.encode())
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        for group in ("newly_disclosed", "continuing", "changed", "omitted", "resolved", "reopened"):
            self.assertEqual(len(report[group]), 1, group)
        self.assertEqual(report["omitted"][0]["surface"], "data-export")
        self.assertEqual(report["resolved"][0]["surface"], "http-api")


if __name__ == "__main__":
    unittest.main()
