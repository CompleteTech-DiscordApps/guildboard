"""Offline registry checks for GB-T12.04.02.T1. No receipt is evaluated."""

import json
import subprocess
import sys
import unittest
from copy import deepcopy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.verification import t12_receipt_codec as codec
from scripts.verification import t12_registry_consistency as registry


class RegistryConsistencyTests(unittest.TestCase):
    def setUp(self):
        path = ROOT / "docs/research/t12-validation-matrix.json"
        self.matrix = json.loads(path.read_text(encoding="utf-8"))
        self.rows = self.matrix["external_rows"]
        self.external = codec.EXTERNAL.copy()
        self.classes = codec.CLASS_BY_ROW.copy()

    def compare(self):
        return registry.compare(self.rows, self.external, self.classes)

    def row(self, identifier):
        return next(row for row in self.rows if row["id"] == identifier)

    def command(self, data=None):
        args = [sys.executable, "-I", "-B"]
        if sys.flags.optimize:
            args.append("-O")
        args.append(str(ROOT / "scripts/verification/t12_registry_consistency.py"))
        if data is not None:
            args.append("--stdin")
        return subprocess.run(args, input=data, capture_output=True, cwd=ROOT.parent, timeout=10)

    def test_checked_in_inputs_and_command_agree(self):
        before = deepcopy((self.rows, self.external, self.classes))
        report = self.compare()
        self.assertEqual(report["external"], [
            "discord-android", "discord-ios", "discord-mac", "discord-previews",
            "discord-web-chromium", "discord-web-firefox", "discord-win",
            "vps-load", "vps-network", "vps-recovery",
        ])
        self.assertEqual(report["findings"], [])
        self.assertEqual(report["supportNotes"], {
            "discord-previews": "exploratory", "discord-web-firefox": "undecided",
        })
        self.assertEqual(report["scope"], "registry consistency only")
        self.assertEqual((self.rows, self.external, self.classes), before)
        run = self.command()
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads(run.stdout), report)

    def test_support_and_execution_status_do_not_filter_or_qualify_rows(self):
        before = self.compare()
        for row in self.rows:
            row["status"] = "passed"
            row["environment"] = "supported"
        self.assertEqual(self.compare(), before)
        for identifier in ("discord-previews", "discord-web-firefox"):
            self.rows.remove(self.row(identifier))
        self.assertEqual(self.compare()["findings"], [
            {"id": "discord-previews", "issue": "missing_from_matrix"},
            {"id": "discord-web-firefox", "issue": "missing_from_matrix"},
        ])

    def test_rename_group_swap_and_repetitions_are_order_independent(self):
        self.row("discord-ios")["id"] = "discord-iphone"
        self.row("vps-load")["group"] = "client-at"
        self.rows.extend([self.row("discord-win")] * 2 + [self.row("vps-load")])
        before = deepcopy(self.rows)
        first = self.command(json.dumps(self.matrix).encode())
        self.assertEqual(first.returncode, 1, first.stderr)
        self.assertEqual(json.loads(first.stdout)["findings"], [
            {"id": "discord-ios", "issue": "missing_from_matrix"},
            {"id": "discord-iphone", "issue": "extra_in_matrix"},
            {"id": "discord-win", "issue": "duplicate_in_matrix", "count": 3},
            {"id": "vps-load", "issue": "duplicate_in_matrix", "count": 2},
            {"id": "vps-load", "issue": "wrong_group", "expected": "vps", "actual": "client-at"},
        ])
        self.assertEqual(self.compare(), json.loads(first.stdout))
        self.assertEqual(self.rows, before)
        self.rows.reverse()
        second = self.command(json.dumps(self.matrix).encode())
        self.assertEqual(second.returncode, 1)
        self.assertEqual(first.stdout, second.stdout)

    def test_conflicting_duplicate_and_matching_class_mistake_are_both_visible(self):
        self.rows.append(dict(self.row("discord-android"), group="vps"))
        self.classes["discord-android"] = "real_godaddy"
        findings = self.compare()["findings"]
        self.assertEqual(findings, [
            {"id": "discord-android", "issue": "duplicate_in_matrix", "count": 2},
            {"id": "discord-android", "issue": "wrong_group", "expected": "client-at", "actual": "vps"},
            {"id": "discord-android", "issue": "wrong_class",
             "expected": "real_discord", "actual": "real_godaddy"},
        ])
        self.rows.reverse()
        self.assertEqual(self.compare()["findings"], findings)

    def test_class_map_is_compared_independently_of_matrix_and_external(self):
        del self.classes["discord-mac"]
        self.classes["discord-other"] = "real_discord"
        self.classes["vps-recovery"] = "hosted_ci"
        self.assertEqual(self.compare()["findings"], [
            {"id": "discord-mac", "issue": "missing_from_classes"},
            {"id": "discord-other", "issue": "extra_in_classes"},
            {"id": "vps-recovery", "issue": "wrong_class",
             "expected": "real_godaddy", "actual": "hosted_ci"},
        ])

    def test_external_is_the_membership_reference(self):
        self.external.remove("vps-network")
        self.external.add("vps-new")
        self.assertEqual(self.compare()["findings"], [
            {"id": "vps-network", "issue": "extra_in_matrix"},
            {"id": "vps-network", "issue": "extra_in_classes"},
            {"id": "vps-new", "issue": "missing_from_matrix"},
            {"id": "vps-new", "issue": "missing_from_classes"},
        ])

    def test_repetition_alone_fails_even_with_the_same_set_of_ids(self):
        self.rows.append(self.row("discord-ios").copy())
        run = self.command(json.dumps(self.matrix).encode())
        self.assertEqual(run.returncode, 1)
        self.assertEqual(json.loads(run.stdout)["findings"], [
            {"id": "discord-ios", "issue": "duplicate_in_matrix", "count": 2},
        ])
        self.rows.pop()
        self.external = [*self.external, "vps-load"]
        self.assertEqual(self.compare()["findings"], [
            {"id": "vps-load", "issue": "duplicate_in_external", "count": 2},
        ])

    def test_unknown_family_is_never_treated_as_vps_by_default(self):
        self.external.add("other-network")
        self.rows.append({"id": "other-network", "group": "vps"})
        self.classes["other-network"] = "real_godaddy"
        self.assertEqual(self.compare()["findings"], [
            {"id": "other-network", "issue": "unknown_family"},
        ])

    def test_only_external_classes_are_compared(self):
        for key in ("offline", "local", "hosted", "review", "merged"):
            del self.classes[key]
        self.assertEqual(self.compare()["findings"], [])
        self.rows.append({"id": "local", "group": "client-at"})
        self.assertEqual(self.compare()["findings"], [{"id": "local", "issue": "extra_in_matrix"}])

    def test_malformed_matrix_never_returns_a_consistency_report(self):
        for data in (b'{}', b'{"external_rows": [], "external_rows": []}',
                     b'{"external_rows":[{"id":"discord-ios","id":"other","group":"vps"}]}',
                     b'{"external_rows":{}}', b'{"external_rows":[null]}',
                     b'{"external_rows":[{"id":[],"group":"vps"}]}', b'\xff',
                     b' ' * registry.MAX_BYTES + b'{"external_rows":[]}'):
            with self.subTest(prefix=data[:32]):
                run = self.command(data)
                self.assertEqual(run.returncode, 2)
                self.assertEqual(run.stdout, b"")
                self.assertEqual(run.stderr.splitlines(), [b"Invalid T12 registry input"])


if __name__ == "__main__":
    unittest.main()
