import contextlib
import io
import json
import unittest
from unittest.mock import patch

from scripts.verification import t12_environment_gaps as gaps


class EnvironmentGapsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = gaps.load_registry()
        cls.by_id = dict(cls.registry)

    def inventory(self, rows):
        return {"rows": [{"id": row_id, "fields": list(fields)} for row_id, fields in rows]}

    def test_complete_inventory_is_ordered_and_never_qualifies(self):
        inventory = self.inventory((row_id, fields) for row_id, fields in reversed(self.registry))
        report = gaps.audit(inventory, self.registry)
        self.assertEqual([row["id"] for row in report["rows"]], [row_id for row_id, _ in self.registry])
        self.assertTrue(all(not any(row[key] for key in ("missing", "duplicate", "unknown", "misplaced"))
                            for row in report["rows"]))
        self.assertFalse(report["qualifies_evidence"])
        self.assertFalse(report["advances_gate"])

    def test_mobile_and_desktop_fields_are_checked_on_the_actual_row(self):
        mobile = list(self.by_id["discord-ios"])
        desktop_only = self.by_id["discord-win"][1]
        mobile.remove("discord-os-at-device-builds")
        mobile.append(desktop_only)
        report = gaps.audit(self.inventory([("discord-ios", mobile)]), self.registry)
        row = next(item for item in report["rows"] if item["id"] == "discord-ios")
        self.assertEqual(row["missing"], ["discord-os-at-device-builds"])
        self.assertEqual(row["misplaced"], [{"field": desktop_only, "expected_rows": ["discord-win", "discord-mac"]}])
        self.assertNotIn("supported-platform-setting", row["missing"])

    def test_preview_fields_cannot_fill_stable_client_rows(self):
        preview_only = "exact-client-build-channel"
        report = gaps.audit(self.inventory([("discord-win", [preview_only])]), self.registry)
        row = next(item for item in report["rows"] if item["id"] == "discord-win")
        self.assertIn(preview_only, row["misplaced"][0]["field"])
        self.assertEqual(row["misplaced"], [{"field": preview_only, "expected_rows": ["discord-previews"]}])
        self.assertIn("app-build-sdk", row["missing"])

    def test_firefox_support_decision_belongs_to_firefox_row(self):
        report = gaps.audit(self.inventory([("discord-web-chromium", ["support-decision"])]), self.registry)
        chromium = next(item for item in report["rows"] if item["id"] == "discord-web-chromium")
        firefox = next(item for item in report["rows"] if item["id"] == "discord-web-firefox")
        self.assertEqual(chromium["misplaced"], [{"field": "support-decision", "expected_rows": ["discord-web-firefox"]}])
        self.assertIn("support-decision", firefox["missing"])

    def test_recovery_evidence_is_required_on_recovery_row(self):
        report = gaps.audit(self.inventory([]), self.registry)
        recovery = next(item for item in report["rows"] if item["id"] == "vps-recovery")
        self.assertEqual(recovery["missing"], list(self.by_id["vps-recovery"]))

    def test_duplicates_unknown_fields_and_unknown_rows_are_reported(self):
        report = gaps.audit(self.inventory([
            ("vps-recovery", ["app-db-backup-tools-builds", "app-db-backup-tools-builds", "fixture-secret-value"]),
            ("made-up-row", ["made-up-field"]),
        ]), self.registry)
        recovery = next(item for item in report["rows"] if item["id"] == "vps-recovery")
        self.assertEqual(recovery["duplicate"], [{"field": "app-db-backup-tools-builds", "count": 2}])
        self.assertEqual(recovery["unknown"], ["fixture-secret-value"])
        self.assertEqual(report["unknown_rows"], [{"id": "made-up-row", "fields": ["made-up-field"]}])

    def test_inventory_order_does_not_change_registered_row_order(self):
        first = self.inventory([("vps-recovery", []), ("discord-win", [])])
        second = self.inventory([("discord-win", []), ("vps-recovery", [])])
        self.assertEqual(gaps.audit(first, self.registry), gaps.audit(second, self.registry))

    def test_malformed_inventory_is_rejected_without_echoing_fixture(self):
        malformed = [None, [], {"rows": "not-rows"}, {"rows": [{"id": "x", "fields": ["secret"]} , {"id": "x", "fields": []}]},
                     {"rows": [{"id": "x", "fields": ["private text"]}], "extra": "secret"}]
        for value in malformed:
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "^invalid inventory$"):
                gaps.audit(value, self.registry)
        output, errors = io.StringIO(), io.StringIO()
        with patch("sys.stdin", io.StringIO('{"rows":[{"id":"fixture-secret-value","fields":null}]}')):
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                status = gaps.main([])
        self.assertEqual(status, 2)
        self.assertEqual(output.getvalue(), "")
        self.assertNotIn("fixture-secret-value", errors.getvalue())

    def test_cli_reads_json_and_reports_malformed_json_nonzero(self):
        output = io.StringIO()
        with patch("sys.stdin", io.StringIO('{"rows":[]}')), contextlib.redirect_stdout(output):
            self.assertEqual(gaps.main([]), 0)
        self.assertEqual(json.loads(output.getvalue()), gaps.audit({"rows": []}, self.registry))
        output, errors = io.StringIO(), io.StringIO()
        with patch("sys.stdin", io.StringIO("not json")), contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            self.assertEqual(gaps.main([]), 2)
        self.assertEqual(output.getvalue(), "")
        self.assertIn("Invalid environment inventory", errors.getvalue())

    def test_registry_field_presence_is_not_an_evidence_status(self):
        report = gaps.audit(self.inventory(self.registry), self.registry)
        self.assertEqual(set(report), {"evidence_level", "qualifies_evidence", "advances_gate", "rows", "unknown_rows"})
        self.assertEqual(report["evidence_level"], "synthetic-inventory-preflight")
        self.assertFalse(report["qualifies_evidence"])
        self.assertFalse(report["advances_gate"])


if __name__ == "__main__":
    unittest.main()
