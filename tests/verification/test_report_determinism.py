"""Focused tests for the offline T12 report determinism check."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts.verification.check_report_determinism import (
    ReportError,
    bounded,
    check_reports,
    decode_report,
    first_difference,
    run_report,
)


ROOT = Path(__file__).resolve().parents[2]


class ReportDeterminismTests(unittest.TestCase):
    def test_decoded_objects_ignore_object_key_order(self):
        self.assertIsNone(first_difference({"a": 1, "b": [2, 3]}, {"b": [2, 3], "a": 1}))

    def test_list_order_is_preserved_and_first_location_is_bounded(self):
        self.assertEqual(first_difference({"rows": [1, 2]}, {"rows": [2, 1]}), "$.rows[0]")
        self.assertEqual(len(bounded("$" + ".field" * 40)), 160)

    def test_missing_key_reports_its_location(self):
        self.assertEqual(first_difference({"rows": {"one": 1}}, {"rows": {}}), "$.rows.one")

    def test_empty_output_is_rejected(self):
        with self.assertRaisesRegex(ReportError, "empty JSON output"):
            decode_report(" \n", "fixture")

    def test_duplicate_keys_are_rejected_at_any_depth(self):
        with self.assertRaisesRegex(ReportError, "repeated JSON key"):
            decode_report('{"nested":{"same":1,"same":2}}', "fixture")

    def test_invalid_json_is_rejected(self):
        with self.assertRaisesRegex(ReportError, "invalid JSON"):
            decode_report('{"unfinished":', "fixture")

    def test_nonstandard_json_constant_is_rejected(self):
        with self.assertRaisesRegex(ReportError, "invalid JSON constant"):
            decode_report('{"value":NaN}', "fixture")

    def test_nonzero_process_exit_is_rejected_without_dumping_output(self):
        def runner(*args, **kwargs):
            return subprocess.CompletedProcess(args[0], 7, '{"private":"value"}', "trace")

        with self.assertRaisesRegex(ReportError, "status 7") as caught:
            run_report("fixture", ("substitute",), "11", runner=runner)
        self.assertNotIn("private", str(caught.exception))
        self.assertNotIn("trace", str(caught.exception))

    def test_process_gets_fixed_seed_and_bytecode_disabled(self):
        seen = []

        def runner(command, **kwargs):
            seen.append((command, kwargs["env"]["PYTHONHASHSEED"],
                         kwargs["env"]["PYTHONDONTWRITEBYTECODE"]))
            return subprocess.CompletedProcess(command, 0, '{"ok":true}', "")

        check_reports((("fixture", ("substitute",)),), ("5", "9"), runner=runner)
        self.assertEqual(seen, [(('substitute',), "5", "1"), (('substitute',), "9", "1")])

    def test_small_substitute_scripts_cover_stable_and_unstable_reports(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            stable = root / "stable.py"
            stable.write_text(
                "import json\nprint(json.dumps({'items': [1, 2, 3]}))\n", encoding="utf-8"
            )
            unstable = root / "unstable.py"
            unstable.write_text(
                "import json\nprint(json.dumps({'rows': list(set('abcdefghi'))}))\n",
                encoding="utf-8",
            )
            check_reports((("stable fixture", (sys.executable, str(stable))),),
                          ("1", "8675309"), cwd=root)
            with self.assertRaisesRegex(ReportError, r"at \$\.rows\[0\]"):
                check_reports((("unstable fixture", (sys.executable, str(unstable))),),
                              ("1", "8675309"), cwd=root)

    def test_actual_repository_reports_match_across_seeds(self):
        check_reports()


if __name__ == "__main__":
    unittest.main()
