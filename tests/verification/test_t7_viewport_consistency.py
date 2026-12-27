import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t7_viewport_consistency import validate

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "docs/research/t7-browser-evidence.json"
SCRIPT = ROOT / "scripts/verification/t7_viewport_consistency.py"


def records(run, width, height):
    row = next(r for r in run["viewports"] if (r["width"], r["height"]) == (width, height))
    name = f"synthetic viewport {width}x{height} reflows controls"
    check = next(c for c in run["checks"] if c["name"] == name)
    return row, check


class ViewportConsistencyTests(unittest.TestCase):
    def setUp(self):
        self.evidence = json.loads(EVIDENCE.read_text())
        self.primary = self.evidence["browser_result"]
        self.fallback = self.evidence["campaign_verifications"][0]["local_browser_fallback"]

    def assert_problem(self, run, dimensions):
        errors = validate(self.evidence)
        self.assertTrue(any(run in e and dimensions in e for e in errors), errors)

    def test_historical_evidence_is_consistent_and_untouched(self):
        original = copy.deepcopy(self.evidence)
        self.assertEqual(validate(self.evidence), [])
        self.assertEqual(self.evidence, original)
        self.assertEqual(original["campaign_verifications"][0]["docker_harness"]["result"],
                         "blocked-or-failed")

    def test_equal_widths_at_different_heights_and_independent_runs(self):
        row, check = records(self.fallback, 320, 256)
        row["minimumControlWidth"] = check["details"]["minimumControlWidth"] = 44.25
        self.fallback["viewports"].reverse()
        self.fallback["checks"].reverse()
        self.assertEqual(validate(self.evidence), [])
        _, tall = records(self.fallback, 320, 640)
        tall["details"], check["details"] = check["details"], tall["details"]
        self.assert_problem("local_browser_fallback", "320x640")
        self.assert_problem("local_browser_fallback", "320x256")

    def test_recomputes_each_boundary_without_rounding(self):
        row, check = records(self.primary, 360, 640)
        for key, allowed, refused in (("scrollWidth", 361, 361.001),
                                      ("minimumControlWidth", 44, 43.999),
                                      ("minimumControlHeight", 44, 43.999)):
            with self.subTest(key=key):
                row[key] = check["details"][key] = allowed
                self.assertEqual(validate(self.evidence), [])
                row[key] = check["details"][key] = refused
                self.assert_problem("browser_result", "360x640")
                row[key] = check["details"][key] = allowed

    def test_rejects_invalid_measurements_in_either_copy(self):
        row, check = records(self.fallback, 390, 844)
        for record in (row, check["details"]):
            for key in tuple(record):
                original = record[key]
                for invalid in (True, False, float("nan"), float("inf"), -float("inf"), "44", None):
                    with self.subTest(key=key, invalid=invalid):
                        record[key] = invalid
                        self.assert_problem("local_browser_fallback", "390x844")
                del record[key]
                self.assert_problem("local_browser_fallback", "390x844")
                record[key] = original

    def test_duplicate_cannot_supply_a_missing_pair_or_named_check(self):
        for key, index in (("viewports", 0), ("checks", 1)):
            row_or_check = records(self.primary, 320, 640)[index]
            other = records(self.primary, 320, 256)[index]
            seq = self.primary[key]
            pos = seq.index(other)
            seq[pos] = row_or_check
            self.assert_problem("browser_result", "320x640")
            self.assert_problem("browser_result", "320x256")
            seq[pos] = other

    def test_unexpected_pair_and_extra_viewport_check(self):
        row, check = records(self.primary, 768, 1024)
        self.primary["viewports"].append(dict(row, height=1023))
        self.assert_problem("browser_result", "768x1023")
        self.primary["viewports"].pop()
        self.primary["checks"].append(dict(check, name=check["name"].replace("1024", "1023")))
        self.assert_problem("browser_result", "768x1023")

    def test_inconsistent_details_and_results(self):
        row, check = records(self.primary, 1024, 768)
        for field in check["details"]:
            with self.subTest(field=field):
                check["details"][field] += 0.25
                self.assert_problem("browser_result", "1024x768")
                check["details"][field] = row[field]
        check["result"] = "fail"
        self.assert_problem("browser_result", "1024x768")
        row["minimumControlHeight"] = check["details"]["minimumControlHeight"] = 42
        self.assert_problem("browser_result", "1024x768")
        self.primary["result"] = "fail"
        self.assertEqual(validate(self.evidence), [])

    def test_missing_runs(self):
        del self.evidence["browser_result"]
        del self.evidence["campaign_verifications"][0]["local_browser_fallback"]
        errors = validate(self.evidence)
        for name in ("browser_result", "local_browser_fallback"):
            self.assertTrue(any(name in e for e in errors), errors)

    def test_command_status_and_read_only_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            args = [sys.executable, "-B", str(SCRIPT)]
            clean = subprocess.run(args, cwd=tmp, capture_output=True, text=True)
            self.assertEqual(clean.returncode, 0, clean.stderr)
            self.fallback["viewports"].pop()
            path = Path(tmp) / "altered.json"
            contents = json.dumps(self.evidence)
            path.write_text(contents)
            bad = subprocess.run([*args, str(path)], cwd=tmp, capture_output=True, text=True)
            self.assertNotEqual(bad.returncode, 0)
            self.assertIn("local_browser_fallback", bad.stderr)
            self.assertIn("568x320", bad.stderr)
            self.assertEqual(path.read_text(), contents)
