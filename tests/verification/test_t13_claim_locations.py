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
        board_links = checker._links((ROOT / "docs/board-user-guide.md").read_text(encoding="utf-8"))
        destinations = {link.destination for link in board_links}
        self.assertIn("research/t5-durability-research.md", destinations)
        self.assertIn(
            "specifications/GB-T13-S1-documentation-release-contract.md#guide-ownership-and-claims",
            destinations,
        )
        self.assertIn("../SECURITY.md", destinations)
        findings = checker.check_guides(ROOT)
        self.assertEqual(findings, [])

    def test_heading_duplicates_get_distinct_github_style_fragments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text(
                "[first](target.md#same-heading)\n"
                "[second](target.md#same-heading-1)\n"
                "[collision](target.md#foo-1)\n"
                "[collision suffix](target.md#foo-1-1)\n"
                "[explicit](target.md#manual-anchor)\n",
                encoding="utf-8",
            )
            (root / "target.md").write_text(
                "# Same heading\n\n# Same heading\n\n"
                "# Foo\n\n# Foo\n\n# Foo-1\n\n"
                "Foo\n---\n\nFoo\n---\n\nFoo-1\n---\n\n"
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

    def test_wrapped_reference_link_reports_missing_target_at_start_line(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text(
                "[local\nreference][target]\n[target]: missing.md\n", encoding="utf-8"
            )
            findings = checker.check_guides(root, ("guide.md",))
            self.assertEqual(
                [(item.code, item.line, item.target) for item in findings],
                [("missing-target", 1, "missing.md")],
            )

    def test_named_html_anchor_is_a_valid_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "guide.md").write_text("[manual](target.md#manual)\n", encoding="utf-8")
            (root / "target.md").write_text('<a name="manual"></a>\n', encoding="utf-8")
            self.assertEqual(checker.check_guides(root, ("guide.md",)), [])

    def test_root_relative_link_resolves_from_checkout_root(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs").mkdir()
            (root / "docs/guide.md").write_text(
                "[status](/README.md#foundation-status)\n", encoding="utf-8"
            )
            (root / "README.md").write_text("## Foundation status\n", encoding="utf-8")
            self.assertEqual(checker.check_guides(root, ("docs/guide.md",)), [])


if __name__ == "__main__":
    unittest.main()
