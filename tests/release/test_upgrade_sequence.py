import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts.release.upgrade_sequence import analyze


def fixture():
    return {
        "initial": {"api": "1.0.0", "worker": "1.0.0", "store": "1.0.0"},
        "surfaces": ["api", "worker", "store"],
        "compatibility": [
            {"consumer": "api", "consumerVersion": "2.0.0", "provider": "worker", "providerVersion": "1.0.0", "compatible": False},
            {"consumer": "api", "consumerVersion": "2.0.0", "provider": "worker", "providerVersion": "2.0.0", "compatible": True},
            {"consumer": "worker", "consumerVersion": "2.0.0", "provider": "api", "providerVersion": "2.0.0", "compatible": True},
            {"consumer": "api", "consumerVersion": "2.0.0", "provider": "store", "providerVersion": "1.0.0", "compatible": True},
            {"consumer": "worker", "consumerVersion": "1.0.0", "provider": "store", "providerVersion": "1.0.0", "compatible": True},
            {"consumer": "worker", "consumerVersion": "2.0.0", "provider": "store", "providerVersion": "1.0.0", "compatible": True},
            {"consumer": "store", "consumerVersion": "1.0.0", "provider": "api", "providerVersion": "2.0.0", "compatible": True},
            {"consumer": "store", "consumerVersion": "1.0.0", "provider": "worker", "providerVersion": "1.0.0", "compatible": True},
            {"consumer": "store", "consumerVersion": "1.0.0", "provider": "worker", "providerVersion": "2.0.0", "compatible": True},
            {"consumer": "api", "consumerVersion": "2.0.0+linux", "provider": "worker", "providerVersion": "2.0.0", "compatible": True},
            {"consumer": "worker", "consumerVersion": "2.0.0", "provider": "api", "providerVersion": "2.0.0+linux", "compatible": True},
            {"consumer": "api", "consumerVersion": "2.0.0+linux", "provider": "worker", "providerVersion": "1.0.0", "compatible": True},
            {"consumer": "worker", "consumerVersion": "1.0.0", "provider": "api", "providerVersion": "2.0.0+linux", "compatible": True},
            {"consumer": "api", "consumerVersion": "2.0.0+linux", "provider": "store", "providerVersion": "1.0.0", "compatible": True},
            {"consumer": "store", "consumerVersion": "1.0.0", "provider": "api", "providerVersion": "2.0.0+linux", "compatible": True},
        ],
        "upgrade": [
            {"component": "api", "version": "2.0.0"},
            {"component": "worker", "version": "2.0.0"},
        ],
        "recovery": [
            {"component": "worker", "version": "1.0.0"},
            {"component": "api", "version": "1.0.0"},
        ],
        "rollback": [],
    }


class UpgradeSequenceTests(unittest.TestCase):
    def test_finally_compatible_plan_reports_broken_intermediate_step(self):
        result = analyze(fixture())
        self.assertEqual(result["upgrade"]["finalStatus"], "compatible")
        self.assertEqual(result["upgrade"]["firstIncompatible"], {
            "step": 1, "component": "api", "version": "2.0.0",
        })
        self.assertEqual(result["upgrade"]["steps"][1]["pairs"][0]["status"], "incompatible")
        self.assertEqual(result["upgrade"]["steps"][2]["pairs"][0]["status"], "compatible")

    def test_recovery_incompatibility_is_reported_separately(self):
        result = analyze(fixture())
        self.assertEqual(result["recovery"]["steps"][1]["pairs"][0]["consumerVersion"], "2.0.0")
        self.assertEqual(result["recovery"]["steps"][1]["pairs"][0]["providerVersion"], "1.0.0")
        self.assertEqual(result["recovery"]["steps"][1]["pairs"][0]["status"], "incompatible")
        self.assertEqual(result["recovery"]["firstIncompatible"], {
            "step": 1, "component": "worker", "version": "1.0.0",
        })
        self.assertEqual(result["upgrade"]["firstIncompatible"]["step"], 1)

    def test_rollback_replays_from_upgraded_state(self):
        data = fixture()
        data["rollback"] = [{"component": "worker", "version": "1.0.0"}]
        result = analyze(data)
        self.assertEqual(result["rollback"]["steps"][1]["pairs"][0]["status"], "incompatible")
        self.assertEqual(result["rollback"]["firstIncompatible"], {
            "step": 1, "component": "worker", "version": "1.0.0",
        })

    def test_unlisted_pair_is_unknown_and_does_not_count_as_compatible(self):
        data = fixture()
        data["compatibility"] = []
        result = analyze(data)
        self.assertEqual(result["upgrade"]["steps"][1]["pairs"][0]["status"], "unknown")
        self.assertEqual(result["upgrade"]["finalStatus"], "unknown")

    def test_missing_rollback_is_explicit(self):
        result = analyze(fixture())
        self.assertFalse(result["rollbackSupported"])
        self.assertEqual(len(result["rollback"]["steps"]), 1)
        self.assertEqual(result["rollback"]["steps"][0]["step"], 0)

    def test_surfaces_are_checked_independently_and_labels_are_exact(self):
        data = fixture()
        data["upgrade"][0]["version"] = "2.0.0+linux"
        result = analyze(data)
        self.assertEqual(result["upgrade"]["finalStatus"], "compatible")
        api_worker = result["upgrade"]["steps"][1]["pairs"][0]
        self.assertEqual(api_worker["consumerVersion"], "2.0.0+linux")
        self.assertEqual(api_worker["status"], "compatible")
        self.assertEqual(result["upgrade"]["final"]["store"], "1.0.0")

    def test_rejects_duplicate_rows_and_unknown_fields(self):
        data = fixture()
        data["compatibility"].append(copy.deepcopy(data["compatibility"][0]))
        with self.assertRaises(ValueError):
            analyze(data)
        data = fixture()
        data["surprise"] = True
        with self.assertRaises(ValueError):
            analyze(data)

    def test_cli_reports_invalid_json_without_echoing_input(self):
        secret = b'{"initial":"private fixture"'
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.json"
            path.write_bytes(secret)
            result = subprocess.run(
                [sys.executable, "scripts/release/upgrade_sequence.py", str(path)],
                capture_output=True,
                check=False,
            )
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, b"")
        self.assertNotIn(secret, result.stderr)


if __name__ == "__main__":
    unittest.main()
