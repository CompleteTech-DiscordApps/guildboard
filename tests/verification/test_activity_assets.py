"""Synthetic build-tree checks for the Activity asset verifier."""

import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "check_activity_assets", ROOT / "scripts/verification/check_activity_assets.py"
)
CHECKER = importlib.util.module_from_spec(SPEC)
assert SPEC.loader
SPEC.loader.exec_module(CHECKER)


class ActivityAssetTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name) / "engineering-build"
        self.activity = self.base / "activity"
        self.activity.mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    @staticmethod
    def hash_bytes(data):
        return hashlib.sha256(data).hexdigest()

    def make_bundle(self, files, shell_template=None):
        for name, contents in files.items():
            path = self.activity / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(contents.encode() if isinstance(contents, str) else contents)
        assets = {
            name: self.hash_bytes((self.activity / name).read_bytes()) for name in sorted(files)
        }
        bundle_id = self.hash_bytes(
            (json.dumps(assets, separators=(",", ":"), ensure_ascii=False) + "\n").encode()
        )
        if shell_template is None:
            shell_template = (
                '<link rel="stylesheet" href="/activity-assets/{id}/css/main.css">'
                '<script type="module" src="/activity-assets/{id}/js/main.js"></script>'
            )
        shell = shell_template.format(id=bundle_id).encode()
        (self.activity / "index.html").write_bytes(shell)
        outputs = {
            f"engineering-build/activity/{name}": value for name, value in assets.items()
        }
        outputs["engineering-build/activity/index.html"] = self.hash_bytes(shell)
        manifest = self.base / "manifest.json"
        manifest.write_text(json.dumps({"format": 1, "outputs": outputs}), encoding="utf-8")
        return bundle_id, manifest

    def check(self, manifest):
        return CHECKER.check(
            self.activity / "index.html", manifest, self.activity
        )

    def test_nested_imports_escaped_names_fragments_and_inline_data(self):
        _, manifest = self.make_bundle(
            {
                "js/main.js": "export {};",
                "css/main.css": '@import "nested/theme.css#theme"; .a{mask:url(#local)}',
                "css/nested/theme.css": (
                    '.font{src:url(../../fonts/font\\ face.woff2#glyph);'
                    'background:url(data:font/woff2;base64,AA==)}'
                ),
                "fonts/font face.woff2": b"synthetic font bytes",
            }
        )
        self.assertEqual(self.check(manifest), 0)

    def test_missing_font_fails(self):
        _, manifest = self.make_bundle(
            {"js/main.js": "export {};", "css/main.css": ".x{src:url(fonts/missing.woff2)}"}
        )
        with self.assertRaisesRegex(CHECKER.AssetError, "absent from completed manifest"):
            self.check(manifest)

    def test_non_namespaced_shell_assets_fail(self):
        cases = (
            '<link rel="stylesheet" href="css/main.css">'
            '<script src="/activity-assets/{id}/js/main.js"></script>',
            '<link rel="stylesheet" href="https://example.invalid/main.css">'
            '<script src="/activity-assets/{id}/js/main.js"></script>',
            '<img src="/images/logo.svg">'
            '<script src="/activity-assets/{id}/js/main.js"></script>',
        )
        for shell in cases:
            with self.subTest(shell=shell):
                _, manifest = self.make_bundle(
                    {"js/main.js": "export {};", "css/main.css": "a{}"}, shell
                )
                with self.assertRaisesRegex(CHECKER.AssetError, "outside the required bundle namespace"):
                    self.check(manifest)

    def test_unquoted_hex_escape_with_whitespace_terminator(self):
        _, manifest = self.make_bundle(
            {
                "js/main.js": "export {};",
                "css/main.css": ".font{src:url(../fonts/font\\20 face.woff2)}",
                "fonts/font face.woff2": b"synthetic font bytes",
            }
        )
        self.assertEqual(self.check(manifest), 0)

    def test_css_reference_scan_does_not_slice_remaining_suffix(self):
        class NoSuffixSlices(str):
            def __getitem__(self, key):
                if isinstance(key, slice):
                    raise AssertionError("scanner copied a CSS suffix")
                return super().__getitem__(key)

        text = NoSuffixSlices("a{color:red}" * 10000)
        self.assertEqual(CHECKER.css_references(text, "large.css"), [])

    def test_mixed_bundle_ids_fail(self):
        self.make_bundle(
            {"js/main.js": "export {};", "css/main.css": "a{}"},
            '<link rel="stylesheet" href="/activity-assets/{id}/css/main.css">'
            '<script src="/activity-assets/' + "f" * 64 + '/js/main.js"></script>',
        )
        with self.assertRaisesRegex(CHECKER.AssetError, "mixed bundle IDs"):
            self.check(self.base / "manifest.json")

    def test_changed_asset_bytes_fail_manifest_verification(self):
        _, manifest = self.make_bundle(
            {"js/main.js": "export {};", "css/main.css": ".x{src:url(../font.woff2)}", "font.woff2": b"a"}
        )
        (self.activity / "font.woff2").write_bytes(b"changed")
        with self.assertRaisesRegex(CHECKER.AssetError, "bytes differ"):
            self.check(manifest)

    def test_css_import_cycle_fails(self):
        _, manifest = self.make_bundle(
            {
                "js/main.js": "export {};",
                "css/main.css": '@import "other.css";',
                "css/other.css": '@import "main.css";',
            }
        )
        with self.assertRaisesRegex(CHECKER.AssetError, "CSS import cycle"):
            self.check(manifest)

    def test_unsupported_css_syntax_fails_clearly(self):
        _, manifest = self.make_bundle(
            {"js/main.js": "export {};", "css/main.css": "a{src:var(--dynamic-url)}"}
        )
        self.assertEqual(self.check(manifest), 0)
        (self.activity / "css/main.css").write_text("@import var(--dynamic-url);", encoding="utf-8")
        outputs = json.loads(manifest.read_text())
        outputs["outputs"]["engineering-build/activity/css/main.css"] = self.hash_bytes(
            (self.activity / "css/main.css").read_bytes()
        )
        manifest.write_text(json.dumps(outputs))
        files = {name: (self.activity / name).read_bytes() for name in ("js/main.js", "css/main.css")}
        # The bundle namespace binds exact bytes; update it to isolate syntax behavior.
        assets = {name: self.hash_bytes(files[name]) for name in sorted(files)}
        bundle_id = self.hash_bytes((json.dumps(assets, separators=(",", ":")) + "\n").encode())
        shell = (self.activity / "index.html").read_text().replace(
            re_bundle_id(self.activity / "index.html"), bundle_id
        ).encode()
        (self.activity / "index.html").write_bytes(shell)
        outputs["outputs"] = {
            **{f"engineering-build/activity/{name}": value for name, value in assets.items()},
            "engineering-build/activity/index.html": self.hash_bytes(shell),
        }
        manifest.write_text(json.dumps(outputs))
        with self.assertRaisesRegex(CHECKER.AssetError, "unsupported CSS @import syntax"):
            self.check(manifest)


def re_bundle_id(shell):
    import re

    return re.search(r"activity-assets/([0-9a-f]{64})/", shell.read_text()).group(1)


if __name__ == "__main__":
    unittest.main()
