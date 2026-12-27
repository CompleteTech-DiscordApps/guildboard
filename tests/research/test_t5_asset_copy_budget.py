"""Multi-asset budget checks for the local research copy verifier."""

import hashlib
import json
from pathlib import Path
import runpy
import shutil
import tempfile
import unittest


verify = runpy.run_path(str(
    Path(__file__).resolve().parents[2]
    / "scripts/research/t5-asset-manifest-probe.py"
))["verify"]


class AssetCopyBudgetTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.source = base / "source"
        self.copy = base / "copy"
        self.source.mkdir()
        self.copy.mkdir()
        self.payloads = {
            "asset-a": b"repeat",
            "asset-b": b"x",
            "asset-c": b"repeat",
            "asset-d": b"a longer synthetic payload",
            "asset-e": b"123",
            "asset-f": b"other bytes",
            "asset-g": b"",
            "asset-h": b"last file",
        }
        for name, payload in self.payloads.items():
            (self.source / name).write_bytes(payload)
            shutil.copyfile(self.source / name, self.copy / name)
        self.manifest = {
            name: hashlib.sha256(payload).hexdigest()
            for name, payload in self.payloads.items()
        }
        self.total = sum(len(payload) for payload in self.payloads.values())

    def test_aggregate_budget_and_canonical_manifest(self):
        # Construct canonical JSON independently of the verifier's sort_keys path.
        canonical = "{" + ",".join(
            json.dumps(name) + ":" + json.dumps(self.manifest[name])
            for name in sorted(self.manifest)
        ) + "}"
        expected = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        reverse = dict(reversed(list(self.manifest.items())))
        self.assertEqual(verify(self.copy, self.manifest, byte_budget=self.total), expected)
        self.assertEqual(verify(self.copy, reverse, byte_budget=self.total), expected)

        self.assertTrue(all(len(data) <= self.total - 1 for data in self.payloads.values()))
        self.assertEqual(self.payloads["asset-a"], self.payloads["asset-c"])
        without_duplicate = self.total - len(self.payloads["asset-c"])
        with self.assertRaisesRegex(ValueError, "bytes exceed"):
            verify(self.copy, self.manifest, byte_budget=without_duplicate)
        with self.assertRaisesRegex(ValueError, "bytes exceed"):
            verify(self.copy, reverse, byte_budget=self.total - 1)

    def test_zero_remaining_budget_accepts_empty_suffix_only(self):
        prefix_and_empty = {k: v for k, v in self.manifest.items() if k != "asset-h"}
        prefix_budget = sum(len(self.payloads[k]) for k in prefix_and_empty)
        self.assertEqual(len(verify(self.copy, prefix_and_empty, byte_budget=prefix_budget)), 64)
        with self.assertRaisesRegex(ValueError, "bytes exceed"):
            verify(self.copy, self.manifest, byte_budget=prefix_budget)

    def test_same_length_corruption_and_corrected_copy(self):
        target = self.copy / "asset-h"
        original = self.payloads["asset-h"]
        target.write_bytes(b"!" + original[1:])
        self.assertEqual(target.stat().st_size, len(original))
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            verify(self.copy, self.manifest, byte_budget=self.total)
        shutil.copyfile(self.source / "asset-h", target)
        self.assertEqual(
            verify(self.copy, self.manifest, byte_budget=self.total),
            verify(self.source, self.manifest, byte_budget=self.total),
        )


if __name__ == "__main__":
    unittest.main()
