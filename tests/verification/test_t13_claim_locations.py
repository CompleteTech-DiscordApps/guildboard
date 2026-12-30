"""Read-only checks for local T13 guide navigation targets."""

import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/verification/t13_claim_locations.py"
spec = importlib.util.spec_from_file_location("t13_claim_locations", SCRIPT)
checker = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = checker
spec.loader.exec_module(checker)


class ClaimLocationTests(unittest.TestCase):
    def test_real_guide_links_are_scanned_and_resolve(self):
        findings = checker.check_guides(ROOT)
        self.assertEqual(findings, [])

    def test_heading_duplicates_get_distinct_github_style_fragments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text(
                "[first](target.md#same-heading)\n"
                "[second](target.md#same-heading-1)\n"
                "[explicit](target.md#manual-anchor)\n",
                encoding="utf-8",
            )
            (root / "target.md").write_text(
                "# Same heading\n\n# Same heading\n\n"
                '<a id="manual-anchor"></a>\n## Child\n',
                encoding="utf-8",
            )
            self.assertEqual(checker.check_guides(root, ("guide.md",)), [])

    def test_reports_ambiguous_anchor_and_moved_heading(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text(
                "[ambiguous](target.md#manual)\n"
                "[moved](target.md#old-heading)\n",
                encoding="utf-8",
            )
            (root / "target.md").write_text(
                '<a id="manual"></a>\n<a id="manual"></a>\n',
                encoding="utf-8",
            )
            findings = checker.check_guides(root, ("guide.md",))
            self.assertEqual([item.code for item in findings], ["ambiguous-anchor", "moved-heading"])
            self.assertEqual([item.line for item in findings], [1, 2])

    def test_reports_broken_path_unresolved_reference_and_checkout_escape(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text(
                "[broken](missing.md)\n"
                "[unresolved][no-definition]\n"
                "[outside](../outside.md)\n"
                "```md\n[ignored](also-missing.md)\n```\n"
                "[external](https://example.test/#ignored)\n",
                encoding="utf-8",
            )
            findings = checker.check_guides(root, ("guide.md",))
            self.assertEqual(
                [(item.code, item.line) for item in findings],
                [("missing-target", 1), ("unresolved-reference", 2), ("outside-checkout", 3)],
            )

    def test_reference_style_links_and_fenced_definitions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text(
                "[claim][source]\n"
                "[source]: target.md#cited-section\n"
                "```md\n[ghost][missing]\n[missing]: nowhere.md\n```\n",
                encoding="utf-8",
            )
            (root / "target.md").write_text("## Cited section\n", encoding="utf-8")
            self.assertEqual(checker.check_guides(root, ("guide.md",)), [])


if __name__ == "__main__":
    unittest.main()
