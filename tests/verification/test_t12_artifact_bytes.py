import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.verification.t12_artifact_bytes import read_artifact_bytes


class ArtifactBytesTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.artifacts = self.root / "artifacts"
        self.artifacts.mkdir()
        self.reference = "artifacts/evidence.json"

    def register(self, data, reference=None):
        reference = reference or self.reference
        path = self.root.joinpath(*reference.split("/"))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return [(reference, hashlib.sha256(data).hexdigest())]

    def test_returns_exact_bytes_with_newline_and_alternate_json_key_order(self):
        for data in (
            b'{"alpha":1,"beta":2}\n',
            b'{"beta":2,"alpha":1}',
        ):
            with self.subTest(data=data):
                registry = self.register(data)
                self.assertEqual(read_artifact_bytes(self.root, registry, self.reference), data)

    def test_missing_member_has_controlled_diagnostic(self):
        registry = [(self.reference, "a" * 64)]
        with self.assertRaisesRegex(ValueError, "^ARTIFACT_UNAVAILABLE$") as error:
            read_artifact_bytes(self.root, registry, self.reference)
        self.assertNotIn(str(self.root), str(error.exception))

    def test_unregistered_reference_is_not_read(self):
        registry = [("artifacts/other.json", "a" * 64)]
        with self.assertRaisesRegex(ValueError, "^ARTIFACT_NOT_REGISTERED$"):
            read_artifact_bytes(self.root, registry, self.reference)

    def test_duplicate_registry_reference_is_rejected(self):
        registry = [(self.reference, "a" * 64), (self.reference, "b" * 64)]
        with self.assertRaisesRegex(ValueError, "^DUPLICATE_ARTIFACT_REFERENCE$"):
            read_artifact_bytes(self.root, registry, self.reference)

    def test_replaced_bytes_fail_digest_before_return(self):
        original = b'{"result":"approved"}\n'
        registry = self.register(original)
        self.root.joinpath(*self.reference.split("/")).write_bytes(b'{"result":"denied"}\n')
        with self.assertRaisesRegex(ValueError, "^ARTIFACT_DIGEST_MISMATCH$"):
            read_artifact_bytes(self.root, registry, self.reference)

    def test_oversized_content_is_bounded(self):
        data = b"x" * 9
        registry = self.register(data)
        with self.assertRaisesRegex(ValueError, "^ARTIFACT_TOO_LARGE$"):
            read_artifact_bytes(self.root, registry, self.reference, max_bytes=8)

    def test_file_symlink_is_rejected(self):
        target = self.root / "target.json"
        target.write_bytes(b"opaque")
        link = self.root.joinpath(*self.reference.split("/"))
        link.symlink_to(target)
        registry = [(self.reference, hashlib.sha256(b"opaque").hexdigest())]
        with self.assertRaisesRegex(ValueError, "^ARTIFACT_UNAVAILABLE$"):
            read_artifact_bytes(self.root, registry, self.reference)

    def test_directory_symlink_is_rejected(self):
        elsewhere = self.root / "elsewhere"
        elsewhere.mkdir()
        (elsewhere / "evidence.json").write_bytes(b"opaque")
        (self.root / "linked").symlink_to(elsewhere, target_is_directory=True)
        reference = "linked/evidence.json"
        registry = [(reference, hashlib.sha256(b"opaque").hexdigest())]
        with self.assertRaisesRegex(ValueError, "^ARTIFACT_UNAVAILABLE$"):
            read_artifact_bytes(self.root, registry, reference)

    def test_interrupted_read_has_controlled_diagnostic(self):
        data = b"opaque"
        registry = self.register(data)
        with patch("scripts.verification.t12_artifact_bytes.os.read", side_effect=InterruptedError):
            with self.assertRaisesRegex(ValueError, "^ARTIFACT_READ_INTERRUPTED$"):
                read_artifact_bytes(self.root, registry, self.reference)

    def test_diagnostics_do_not_include_path_or_content(self):
        private_content = b"private synthetic marker"
        registry = self.register(private_content)
        self.root.joinpath(*self.reference.split("/")).write_bytes(b"replacement")
        with self.assertRaises(ValueError) as error:
            read_artifact_bytes(self.root, registry, self.reference)
        diagnostic = str(error.exception)
        self.assertNotIn(str(self.root), diagnostic)
        self.assertNotIn("private synthetic marker", diagnostic)

    def test_unsafe_and_absolute_references_are_rejected(self):
        for reference in ("../outside", "/absolute/path", "artifacts//evidence.json"):
            with self.subTest(reference=reference):
                with self.assertRaisesRegex(ValueError, "^INVALID_ARTIFACT_REFERENCE$"):
                    read_artifact_bytes(self.root, [], reference)


if __name__ == "__main__":
    unittest.main()
