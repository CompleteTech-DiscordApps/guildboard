"""Candidate notes portability checks over synthetic staged inventories."""

import unittest

from scripts.release import check_notes_links


class NotesLinksTests(unittest.TestCase):
    def check(self, notes, files, notes_path="notes.md"):
        return check_notes_links.check_notes(notes, files, notes_path)

    def categories(self, report):
        return [finding["category"] for finding in report["findings"]]

    def test_inline_reference_image_and_valid_fragments_resolve(self):
        notes = """# Release Notes

See [the guide](guides/start.md) and [same page](#release-notes).
Reference [policy][policy].
![diagram](images/flow.png)

[policy]: docs/policy.md
"""
        report = self.check(notes, ["notes.md", "guides/start.md", "docs/policy.md",
                                    "images/flow.png"])
        self.assertEqual(report["outcome"], "OK")
        self.assertEqual(report["findings"], [])

    def test_moved_notes_file_flags_checkout_only_relative_path(self):
        # The source note lives below docs/, but the published note is at the
        # candidate root. This path works from the source checkout only.
        report = self.check("See [the contract](../docs/contract.md).\n",
                            ["notes.md", "docs/contract.md"], "notes.md")
        self.assertIn("checkout-only", self.categories(report))
        self.assertEqual(report["findings"][0]["line"], 1)

    def test_case_mismatch_and_missing_packaged_attachment_are_reported(self):
        notes = "[Overview](Guide/Start.md)\n![chart](images/missing.png)\n"
        report = self.check(notes, ["notes.md", "guide/start.md"])
        self.assertIn("case-mismatch", self.categories(report))
        self.assertIn("missing-packaged-file", self.categories(report))

    def test_duplicate_reference_definitions_are_reported(self):
        notes = """[manual][guide]

[guide]: guide.md
[GUIDE]: other.md
"""
        report = self.check(notes, ["notes.md", "guide.md", "other.md"])
        self.assertIn("duplicate-reference-definition", self.categories(report))

    def test_external_links_are_manual_review_and_values_are_not_echoed(self):
        secretish = "https://example.invalid/private/customer-token"
        report = self.check(f"[source]({secretish})\n", ["notes.md"])
        self.assertIn("external-manual-review", self.categories(report))
        self.assertNotIn(secretish, repr(report))

    def test_escaped_destinations_and_fenced_examples(self):
        notes = r"""[escaped](guides/a\(b\).md)

```md
[sample](missing/should-not-be-checked.md)
```
"""
        report = self.check(notes, ["notes.md", "guides/a(b).md"])
        self.assertEqual(report["findings"], [])


if __name__ == "__main__":
    unittest.main()
