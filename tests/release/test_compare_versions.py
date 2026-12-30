import subprocess
import sys
import unittest

from scripts.release.compare_versions import classify, parse_version


class CompareVersionsTests(unittest.TestCase):
    def test_classifies_identical_and_equal_precedence_strings(self):
        self.assertEqual(classify("1.2.3", "1.2.3"), "identical version string")
        self.assertEqual(
            classify("1.2.3+linux", "1.2.3+windows"),
            "different strings of equal precedence",
        )
        self.assertEqual(
            classify("1.2.3-alpha+one", "1.2.3-alpha+two"),
            "different strings of equal precedence",
        )

    def test_classifies_lower_versions_and_genuine_increases(self):
        self.assertEqual(classify("2.0.0", "1.9.9"), "lower version")
        self.assertEqual(classify("1.0.0", "1.0.0-rc.1"), "lower version")
        self.assertEqual(classify("1.0.0-rc.1", "1.0.0"), "genuine increase")
        self.assertEqual(classify("1.2.3", "1.2.4"), "genuine increase")

    def test_numeric_and_lexical_prerelease_identifiers_follow_semver(self):
        ordered = ["1.0.0-2", "1.0.0-10", "1.0.0-alpha", "1.0.0-beta"]
        for lower, higher in zip(ordered, ordered[1:]):
            with self.subTest(lower=lower, higher=higher):
                self.assertEqual(classify(lower, higher), "genuine increase")

    def test_longer_prerelease_sequence_has_higher_precedence(self):
        self.assertEqual(classify("1.0.0-alpha", "1.0.0-alpha.1"), "genuine increase")
        self.assertEqual(classify("1.0.0-alpha.2", "1.0.0-alpha"), "lower version")

    def test_build_metadata_does_not_affect_precedence(self):
        self.assertEqual(classify("1.0.0-rc.1+build.1", "1.0.0-rc.1+build.2"),
                         "different strings of equal precedence")

    def test_reuses_stage_candidate_syntax_and_length_boundary(self):
        self.assertEqual(len("1.2.3+" + "a" * 122), 128)
        parse_version("1.2.3+" + "a" * 122)
        for version in ["1.2.3-01", "01.2.3", "1.2.3+" + "a" * 123]:
            with self.subTest(version=version[:20]):
                with self.assertRaises(ValueError):
                    parse_version(version)

    def test_invalid_cli_input_does_not_echo_argument(self):
        secret = "1.2.3-01"
        result = subprocess.run(
            [sys.executable, "scripts/release/compare_versions.py", "1.2.3", secret],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("invalid version input", result.stderr)
        self.assertNotIn(secret, result.stdout + result.stderr)
        self.assertEqual(result.stdout, "")

    def test_help_explains_equal_precedence_and_exact_retry(self):
        result = subprocess.run(
            [sys.executable, "scripts/release/compare_versions.py", "--help"],
            capture_output=True, text=True, check=True,
        )
        self.assertIn("precedence cannot justify changed bytes", result.stdout)
        self.assertIn("exact retry still requires the", result.stdout)
        self.assertIn("staging identity checks", result.stdout)


if __name__ == "__main__":
    unittest.main()
