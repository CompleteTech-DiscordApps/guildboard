"""Regression tests for deterministic T12 verification case ordering."""

import tempfile
import unittest
from pathlib import Path

from scripts.verification.run_verification_order import (
    VerificationOrderError,
    verify_module_order,
)


class VerificationOrderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.suite_dir = self.root / "tests" / "verification"
        self.suite_dir.mkdir(parents=True)
        (self.root / "tests" / "__init__.py").write_text("", encoding="utf-8")
        (self.suite_dir / "__init__.py").write_text("", encoding="utf-8")

    def tearDown(self):
        self.temp.cleanup()

    def add_module(self, source):
        (self.suite_dir / "test_sample.py").write_text(source, encoding="utf-8")

    def test_independent_cases_pass_in_both_orders(self):
        self.add_module(
            "import unittest\n"
            "class Cases(unittest.TestCase):\n"
            " def test_alpha(self): self.assertEqual(1 + 1, 2)\n"
            " def test_beta(self): self.assertTrue('guildboard')\n"
        )
        result = verify_module_order(self.root, self.suite_dir, "test_sample.py")
        self.assertEqual(result["cases"], 2)
        self.assertEqual([row["outcome"] for row in result["outcomes"]], ["pass", "pass"])

    def test_shared_state_dependency_fails_when_reversed(self):
        self.add_module(
            "import unittest\n"
            "state = []\n"
            "class Cases(unittest.TestCase):\n"
            " def test_a_seed(self): state.append('ready')\n"
            " def test_b_consume(self): self.assertEqual(state, ['ready'])\n"
        )
        with self.assertRaisesRegex(VerificationOrderError, "reverse run contains"):
            verify_module_order(self.root, self.suite_dir, "test_sample.py")

    def test_order_sensitive_skip_fails_comparison(self):
        self.add_module(
            "import unittest\n"
            "state = []\n"
            "class Cases(unittest.TestCase):\n"
            " def test_a_seed(self): state.append('ready')\n"
            " def test_b_selective_skip(self):\n"
            "  if state: self.skipTest('state was set')\n"
        )
        with self.assertRaisesRegex(VerificationOrderError, "outcomes or skips diverged"):
            verify_module_order(self.root, self.suite_dir, "test_sample.py")

    def test_class_setup_error_is_rejected_as_partial_execution(self):
        self.add_module(
            "import unittest\n"
            "class Cases(unittest.TestCase):\n"
            " @classmethod\n"
            " def setUpClass(cls): raise RuntimeError('synthetic setup fault')\n"
            " def test_alpha(self): pass\n"
            " def test_beta(self): pass\n"
        )
        with self.assertRaisesRegex(VerificationOrderError, "partial or executed unexpected"):
            verify_module_order(self.root, self.suite_dir, "test_sample.py")

    def test_empty_discovery_and_missing_module_fail(self):
        (self.suite_dir / "test_sample.py").write_text("VALUE = 1\n", encoding="utf-8")
        with self.assertRaisesRegex(VerificationOrderError, "found no tests"):
            verify_module_order(self.root, self.suite_dir, "test_sample.py")
        with self.assertRaisesRegex(VerificationOrderError, "missing selected module"):
            verify_module_order(self.root, self.suite_dir, "test_missing.py")


if __name__ == "__main__":
    unittest.main()
