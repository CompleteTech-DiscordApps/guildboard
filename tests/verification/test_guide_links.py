"""Offline coverage for local Markdown guide navigation checks."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.verification.guide_links import check, check_guide, resolve


class GuideLinkTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "checkout"
        self.root.mkdir()
        (self.root / "docs").mkdir()
        (self.root / "shared notes.md").write_text("target", encoding="utf-8")
        (self.root / "docs" / "target.md").write_text("target", encoding="utf-8")
        (self.root / "README.md").write_text("# guide\n", encoding="utf-8")

    def write_guide(self, text: str) -> None:
        (self.root / "docs" / "guide.md").write_text(text, encoding="utf-8")

    def test_inline_relative_paths_parent_segments_escaped_spaces_and_fragments(self):
        self.write_guide(
            "[parent](../README.md#foundation) [space](../shared\\ notes.md#part) "
            "[same](target.md#section)\n"
        )
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual([], result["unsupported"])

    def test_reference_links_are_resolved_from_guide_and_keep_definition_line(self):
        self.write_guide("[manual][guide]\n\n[guide]: target.md#topic\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual([], result["unsupported"])

    def test_missing_file_and_case_mismatch_are_reported_with_lines(self):
        self.write_guide("[missing](absent.md)\n[wrong case](Target.md)\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([1, 2], [item["line"] for item in result["broken"]])
        self.assertEqual("file does not exist", result["broken"][0]["reason"])
        self.assertEqual("path casing does not match", result["broken"][1]["reason"])

    def test_external_urls_and_code_examples_are_ignored(self):
        self.write_guide(
            "[web](https://example.test/missing) [mail](mailto:a@example.test)\n"
            "`[inline](gone.md)`\n\n```md\n[example](gone.md)\n```\n"
            "~~~\n[also example](gone.md)\n~~~\n"
        )
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual([], result["unsupported"])

    def test_conflicting_reference_definitions_are_reported_as_unsupported(self):
        (self.root / "docs" / "one.md").write_text("1", encoding="utf-8")
        (self.root / "docs" / "two.md").write_text("2", encoding="utf-8")
        self.write_guide("[x][same]\n[same]: one.md\n[same]: two.md\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual(3, result["unsupported"][0]["line"])
        self.assertIn("conflicting reference", result["unsupported"][0]["reason"])

    def test_local_reference_followed_by_external_definition_keeps_first_and_reports_conflict(self):
        self.write_guide(
            "[manual][guide]\n[guide]: missing.md\n[guide]: https://example.test\n"
        )
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual("missing.md", result["broken"][0]["destination"])
        self.assertEqual(3, result["unsupported"][0]["line"])
        self.assertIn("conflicting reference", result["unsupported"][0]["reason"])

    def test_linked_image_destination_inside_label_is_checked(self):
        (self.root / "docs" / "target.md").write_text("target", encoding="utf-8")
        self.write_guide("[![preview](missing.png)](target.md)\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual(["missing.png"], [item["destination"] for item in result["broken"]])
        self.assertEqual([], result["unsupported"])

    def test_angle_destinations_allow_optional_titles_in_inline_and_reference_links(self):
        self.write_guide(
            '[manual](<target.md> "Manual")\n'
            '[guide][reference]\n[reference]: <target.md> "Manual"\n'
        )
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual([], result["unsupported"])

    def test_existing_target_case_mismatch_is_checked_even_if_exists_is_case_insensitive(self):
        guide = self.root / "docs" / "guide.md"
        with patch.object(Path, "exists", return_value=True):
            ok, reason = resolve(self.root, guide, "Target.md")
        self.assertFalse(ok)
        self.assertEqual("path casing does not match", reason)

    def test_outside_checkout_destination_is_rejected(self):
        outside = Path(self.temp.name) / "outside.md"
        outside.write_text("private", encoding="utf-8")
        (self.root / "docs" / "escape.md").symlink_to(outside)
        self.write_guide("[escape](escape.md)\n[absolute](/tmp/outside.md)\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual(2, len(result["broken"]))
        self.assertIn("escapes the checkout", result["broken"][0]["reason"])
        self.assertIn("absolute local paths", result["broken"][1]["reason"])

    def test_unclosed_inline_destination_is_reported_separately(self):
        self.write_guide("[broken](target.md\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual(1, len(result["unsupported"]))

    def test_missing_reference_definition_is_unsupported(self):
        self.write_guide("[manual][not-defined]\n")
        result = check_guide(self.root, "docs/guide.md")
        self.assertEqual([], result["broken"])
        self.assertEqual("reference label has no definition", result["unsupported"][0]["reason"])

    def test_check_aggregates_guides(self):
        self.write_guide("[missing](nope.md)\n")
        result = check(self.root, ("docs/guide.md",))
        self.assertEqual("docs/guide.md", result["broken"][0]["guide"])


if __name__ == "__main__":
    unittest.main()
