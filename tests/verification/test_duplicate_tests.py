"""Tests for static detection of unittest definitions shadowed before discovery."""

import tempfile
import unittest
from pathlib import Path

from scripts.verification.check_duplicate_tests import scan_repository


class DuplicateTestDefinitionsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "tests" / "verification").mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    def add(self, relative, source):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")
        return path

    def test_duplicate_sync_and_async_methods_include_both_locations(self):
        self.add(
            "tests/verification/test_sample.py",
            "import unittest\n"
            "class Cases(unittest.TestCase):\n"
            "    def test_sync(self): pass\n"
            "    def test_sync(self): pass\n"
            "    async def test_async(self): pass\n"
            "    async def test_async(self): pass\n",
        )
        findings = scan_repository(self.root)
        self.assertEqual([item["kind"] for item in findings], ["duplicate_test_method"] * 2)
        self.assertEqual(
            [(item["first"]["line"], item["duplicate"]["line"]) for item in findings],
            [(3, 4), (5, 6)],
        )

    def test_reused_test_class_name_is_reported_but_distinct_classes_are_allowed(self):
        self.add(
            "tests/verification/test_classes.py",
            "import unittest as ut\n"
            "class First(ut.TestCase):\n    def test_same(self): pass\n"
            "class Second(ut.TestCase):\n    def test_same(self): pass\n"
            "class First(ut.TestCase):\n    def test_other(self): pass\n",
        )
        findings = scan_repository(self.root)
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["kind"], "duplicate_test_class")
        self.assertEqual(findings[0]["name"], "First")
        self.assertEqual(findings[0]["first"]["line"], 2)
        self.assertEqual(findings[0]["duplicate"]["line"], 6)

    def test_test_class_replaced_by_non_test_class_is_reported(self):
        self.add(
            "tests/verification/test_shadow.py",
            "import unittest\n"
            "class Cases(unittest.TestCase): pass\n"
            "class Cases: pass\n",
        )
        findings = scan_repository(self.root)
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["kind"], "duplicate_test_class")
        self.assertEqual(findings[0]["first"]["line"], 2)
        self.assertEqual(findings[0]["duplicate"]["line"], 3)

    def test_conditional_definitions_are_checked_in_their_enclosing_scope(self):
        self.add(
            "tests/verification/test_conditional.py",
            "import unittest\n"
            "class Cases(unittest.TestCase):\n"
            "    if FLAG:\n        def test_conditional(self): pass\n"
            "    else:\n        def test_conditional(self): pass\n",
        )
        findings = scan_repository(self.root)
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["first"]["line"], 4)
        self.assertEqual(findings[0]["duplicate"]["line"], 6)

    def test_nested_function_definitions_are_not_class_methods(self):
        self.add(
            "tests/verification/test_nested.py",
            "import unittest\n"
            "class Cases(unittest.TestCase):\n"
            "    def test_outer(self):\n"
            "        def test_inner(): pass\n"
            "        def test_inner(): pass\n",
        )
        self.assertEqual(scan_repository(self.root), [])

    def test_syntax_error_is_a_deterministic_finding(self):
        self.add("tests/verification/test_broken.py", "class Broken(:\n")
        findings = scan_repository(self.root)
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["kind"], "syntax_error")
        self.assertEqual(findings[0]["path"], "tests/verification/test_broken.py")
        self.assertEqual(findings[0]["first"]["line"], 1)

    def test_build_trees_are_ignored_and_checkout_paths_are_relative(self):
        self.add(
            "build/tests/test_ignored.py",
            "import unittest\nclass Cases(unittest.TestCase):\n"
            " def test_x(self): pass\n def test_x(self): pass\n",
        )
        self.add(
            "tests/verification/test_visible.py",
            "import unittest\nclass Cases(unittest.TestCase):\n"
            " def test_x(self): pass\n def test_x(self): pass\n",
        )
        findings = scan_repository(self.root)
        self.assertEqual([item["path"] for item in findings], ["tests/verification/test_visible.py"])

    def test_current_checkout_scan_returns_sorted_relative_findings(self):
        findings = scan_repository(Path(__file__).resolve().parents[2])
        self.assertEqual(findings, sorted(findings, key=lambda item: (
            item["path"], item["first"]["line"], item["duplicate"]["line"], item["kind"]
        )))


if __name__ == "__main__":
    unittest.main()
