import tempfile
import unittest
from pathlib import Path

from scripts.verification.check_unittest_shadowing import inspect_source, scan


class UnittestShadowingTests(unittest.TestCase):
    def scan_temporary_source(self, source):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            suite = root / "tests" / "verification"
            suite.mkdir(parents=True)
            (suite / "test_fixture.py").write_text(source)
            return scan(root, ("verification",))

    def test_reports_duplicate_methods_async_methods_and_top_level_classes(self):
        source = '''\
import unittest
class TestSame(unittest.TestCase):
    @staticmethod
    def test_repeated(self): pass
    @unittest.skip("decorated")
    async def test_repeated(self): pass
class TestSame(unittest.TestCase):
    def test_other(self): pass
'''
        findings, errors = self.scan_temporary_source(source)
        self.assertEqual(errors, [])
        self.assertEqual([(item.scope, item.name, item.certainty,
                           item.first.line, item.later.line) for item in findings], [
            ("module", "TestSame", "definite", 2, 7),
            ("TestSame", "test_repeated", "definite", 4, 6),
        ])

    def test_conditional_definitions_are_marked_conditional(self):
        source = '''\
import unittest
class TestBranches(unittest.TestCase):
    if choose_one:
        def test_choice(self): pass
    else:
        async def test_choice(self): pass
'''
        findings, errors = self.scan_temporary_source(source)
        self.assertEqual(errors, [])
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0].certainty, "conditional")
        self.assertEqual((findings[0].first.line, findings[0].later.line), (4, 6))

    def test_similar_names_distinct_classes_and_nested_scopes_do_not_collide(self):
        source = '''\
import unittest
class TestFirst(unittest.TestCase):
    def test_case(self):
        def test_case(self): pass
    class TestNested(unittest.TestCase):
        def test_case(self): pass
class TestSecond(unittest.TestCase):
    def test_cases(self): pass
'''
        findings, errors = self.scan_temporary_source(source)
        self.assertEqual(errors, [])
        self.assertEqual(findings, [])

    def test_syntax_error_is_reported_without_aborting_other_files(self):
        self.assertEqual(inspect_source("class TestBroken(:\n", "broken.py"),
                         ([], "broken.py:1: syntax error"))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "tests" / "verification").mkdir(parents=True)
            (root / "tests" / "verification" / "broken.py").write_text("class TestBroken(:\n")
            (root / "tests" / "verification" / "good.py").write_text(
                "class TestGood:\n    def test_one(self): pass\n    def test_one(self): pass\n")
            findings, errors = scan(root, ("verification",))
        self.assertEqual(len(findings), 1)
        self.assertEqual(errors, ["tests/verification/broken.py:1: syntax error"])

    def test_import_time_code_is_never_executed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            suite = root / "tests" / "verification"
            suite.mkdir(parents=True)
            marker = root / "executed"
            (suite / "test_side_effect.py").write_text(
                f"from pathlib import Path\nPath({str(marker)!r}).write_text('ran')\n"
                "class TestSafe:\n    def test_one(self): pass\n")
            findings, errors = scan(root, ("verification",))
            self.assertEqual(findings, [])
            self.assertEqual(errors, [])
            self.assertFalse(marker.exists())


if __name__ == "__main__":
    unittest.main()
