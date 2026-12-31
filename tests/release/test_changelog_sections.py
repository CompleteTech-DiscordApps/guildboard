import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts.release.changelog_sections import compare, parse_changelog


class ChangelogSectionTests(unittest.TestCase):
    def test_classifies_moved_retained_and_unmatched_with_source_lines(self):
        previous = """# Changelog

## Unreleased

- moved note
- retained note
- edited old wording
"""
        proposed = """# Changelog

## 2.0.0
- moved note
- new release note

## Unreleased
- retained note
- edited new wording
"""
        result = compare(previous, proposed, "## 2.0.0")
        self.assertEqual([pair["from"]["text"] for pair in result["moved"]], ["- moved note"])
        self.assertEqual([pair["from"]["text"] for pair in result["retained"]], ["- retained note"])
        self.assertEqual(result["unmatched"]["previous_unreleased"][0]["line"], 7)
        self.assertEqual(result["unmatched"]["proposed_target"][0]["section"], "2.0.0")
        self.assertEqual(result["unmatched"]["proposed_unreleased"][0]["text"], "- edited new wording")
        self.assertTrue(result["human_reconciliation_required"])

    def test_preserves_multiline_entries_and_ignores_headings_in_fences(self):
        source = """## Unreleased
- first line
  continuation

  more detail

```md
## Fake
- not an entry
```
## 1.2.3
- final
"""
        parsed = parse_changelog(source)
        self.assertNotIn("Fake", parsed.sections)
        self.assertEqual(parsed.sections["Unreleased"][0].text,
                         "- first line\n  continuation\n\n  more detail\n\n```md\n## Fake\n- not an entry\n```")
        self.assertEqual(parsed.sections["1.2.3"][0].line, 12)

    def test_atx_headings_end_entries_without_becoming_entry_text(self):
        for level in range(1, 7):
            with self.subTest(level=level):
                source = f"## Unreleased\n- note\n\n{'#' * level} Heading\n- next\n"
                parsed = parse_changelog(source)
                expected = ["- note"] if level == 2 else ["- note", "- next"]
                self.assertEqual([entry.text for entry in parsed.sections["Unreleased"]], expected)
                if level == 2:
                    self.assertEqual([entry.text for entry in parsed.sections["Heading"]], ["- next"])
                self.assertNotIn("### Heading", [entry.text for entry in parsed.sections["Unreleased"]])

    def test_subheading_does_not_make_unchanged_entry_unmatched(self):
        previous = "## Unreleased\n- No application release or deployment is available.\n\n### Authorization policy\n- policy note\n"
        proposed = "## 1.2.3\n- No application release or deployment is available.\n\n## Unreleased\n### Authorization policy\n- policy note\n"
        result = compare(previous, proposed, "## 1.2.3")
        self.assertFalse(result["human_reconciliation_required"])
        self.assertEqual([pair["from"]["text"] for pair in result["moved"]],
                         ["- No application release or deployment is available."])

    def test_nested_bullet_stays_with_parent_and_partial_move_needs_reconciliation(self):
        previous = "## Unreleased\n- alpha\n  - important detail\n- beta\n"
        split = "## 1.0.0\n- alpha\n\n## Unreleased\n  - important detail\n- beta\n"

        result = compare(previous, split, "## 1.0.0")
        self.assertEqual(result["moved"], [])
        self.assertEqual([entry["text"] for entry in result["unmatched"]["previous_unreleased"]],
                         ["- alpha\n  - important detail"])
        self.assertEqual([entry["text"] for entry in result["unmatched"]["proposed_target"]], ["- alpha"])
        self.assertEqual([entry["text"] for entry in result["unmatched"]["proposed_unreleased"]],
                         ["  - important detail"])
        self.assertEqual([pair["from"]["text"] for pair in result["retained"]], ["- beta"])
        self.assertTrue(result["human_reconciliation_required"])

        whole_entry = "## 1.0.0\n- alpha\n  - important detail\n\n## Unreleased\n- beta\n"
        complete = compare(previous, whole_entry, "## 1.0.0")
        self.assertEqual([pair["from"]["text"] for pair in complete["moved"]],
                         ["- alpha\n  - important detail"])
        self.assertEqual([pair["from"]["text"] for pair in complete["retained"]], ["- beta"])
        self.assertFalse(complete["human_reconciliation_required"])

    def test_repeated_bullets_are_matched_by_occurrence_and_duplicates_reported(self):
        previous = "## Unreleased\n- same\n- same\n"
        proposed = "## 3.0.0\n- same\n\n## Unreleased\n- same\n- same\n"
        result = compare(previous, proposed, "## 3.0.0")
        self.assertEqual(len(result["moved"]), 1)
        self.assertEqual(len(result["retained"]), 1)
        self.assertEqual(len(result["duplicated"]), 2)

    def test_identical_text_under_other_heading_does_not_match(self):
        previous = "## Unreleased\n- same\n"
        proposed = "## 3.0.0\n- same\n\n## Unreleased\n"
        result = compare(previous, proposed, "## 3.0.0")
        self.assertEqual(len(result["moved"]), 1)
        self.assertEqual(result["retained"], [])

    def test_rearranged_sections_do_not_change_classification(self):
        old = "## Unreleased\n- alpha\n- beta\n"
        first = "## 4.0.0\n- alpha\n\n## Unreleased\n- beta\n"
        second = "## Unreleased\n- beta\n\n## 4.0.0\n- alpha\n"
        a = compare(old, first, "## 4.0.0")
        b = compare(old, second, "## 4.0.0")
        self.assertEqual([x["from"]["text"] for x in a["moved"]], [x["from"]["text"] for x in b["moved"]])
        self.assertEqual([x["from"]["text"] for x in a["retained"]], [x["from"]["text"] for x in b["retained"]])

    def test_missing_target_heading_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "missing ## 4.0.0"):
            compare("## Unreleased\n- a\n", "## Unreleased\n", "## 4.0.0")

    def test_crlf_inputs_are_normalized(self):
        result = compare("## Unreleased\r\n- note\r\n", "## 5.0.0\r\n- note\r\n\r\n## Unreleased\r\n", "## 5.0.0")
        self.assertEqual(result["moved"][0]["from"]["text"], "- note")
        self.assertEqual(result["moved"][0]["from"]["line"], 2)

    def test_cli_reads_temporary_previous_file_and_current_changelog(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "old.md").write_text("## Unreleased\n- x\n", encoding="utf-8")
            (root / "now.md").write_text("## 6.0.0\n- x\n\n## Unreleased\n", encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "scripts/release/changelog_sections.py", str(root / "old.md"),
                 "--current", str(root / "now.md"), "--target-heading", "## 6.0.0"],
                capture_output=True, text=True, check=True,
            )
            self.assertEqual(json.loads(result.stdout)["target_section"], "6.0.0")


if __name__ == "__main__":
    unittest.main()
