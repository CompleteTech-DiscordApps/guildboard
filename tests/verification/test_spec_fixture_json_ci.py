from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from scripts.verification.spec_fixture_json_ci import (
    FixtureJsonError,
    check_inventory,
    validate_document,
)


class ValidateDocumentTests(unittest.TestCase):
    def test_rejects_duplicate_root_members(self):
        with self.assertRaisesRegex(FixtureJsonError, "duplicate decoded object member"):
            validate_document(b'{"first":1,"first":2}', "case.json")

    def test_rejects_duplicate_decoded_keys_including_escaped_equivalent(self):
        with self.assertRaises(FixtureJsonError) as caught:
            validate_document(b'{"outer":{"name":1,"na\\u006de":2}}', "case.json")
        self.assertIn("case.json", str(caught.exception))
        self.assertIn("$.member[0]", str(caught.exception))
        self.assertNotIn("na\\u006de", str(caught.exception))

    def test_allows_unrelated_sibling_keys(self):
        validate_document(b'{"left":{"same":1},"right":{"same":2}}', "case.json")

    def test_rejects_overflow_exponent(self):
        with self.assertRaisesRegex(FixtureJsonError, "finite numeric"):
            validate_document(b'{"items":[1e9999]}', "case.json")

    def test_rejects_trailing_data_after_one_document(self):
        with self.assertRaisesRegex(FixtureJsonError, "trailing data"):
            validate_document(b'{"ok":true} false', "case.json")

    def test_rejects_invalid_utf8_before_parsing(self):
        with self.assertRaisesRegex(FixtureJsonError, "UTF-8"):
            validate_document(b'{"value":"\xff"}', "case.json")

    def test_reports_array_structural_location_without_content(self):
        with self.assertRaises(FixtureJsonError) as caught:
            validate_document(b'{"safe":[{"x":0,"x":1}]}', "private.json")
        self.assertIn("$.member[0][0]", str(caught.exception))
        self.assertNotIn('"x"', str(caught.exception))

    def test_depth_error_is_clean_and_located(self):
        nested = b"[" * 300 + b"0" + b"]" * 300
        with self.assertRaises(FixtureJsonError) as caught:
            validate_document(nested, "deep.json", max_depth=32)
        self.assertIn("maximum nesting depth", str(caught.exception))
        self.assertIn("$", str(caught.exception))


class InventoryTests(unittest.TestCase):
    def test_rejects_empty_inventory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs/specifications/fixtures").mkdir(parents=True)
            with self.assertRaisesRegex(FixtureJsonError, "empty JSON fixture inventory"):
                check_inventory(root)

    def test_checks_all_checked_in_fixtures(self):
        root = Path(__file__).resolve().parents[2]
        checked = check_inventory(root)
        self.assertGreater(len(checked), 0)
        self.assertTrue(all(path.endswith(".json") for path in checked))


if __name__ == "__main__":
    unittest.main()
