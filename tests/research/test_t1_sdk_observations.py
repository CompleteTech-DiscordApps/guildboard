"""Exercise static SDK declaration observations using only synthetic archive bytes."""
import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("t1_sdk_probe", ROOT / "scripts/research/t1-sdk-probe.py")
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class DeclarationObservationsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.archive = Path(self.temp.name) / "fixture.tgz"
        self.files = {path: b"// synthetic declaration\n" for path in probe.PATHS}
        self.files[probe.PATHS[0]] = json.dumps({
            "name": "@discord/embedded-app-sdk", "version": "2.5.0"
        }).encode()
        self.files[probe.PATHS[1]] = b"""export interface AuthorizeInput {
    client_id: string;
    scope: OAuthScopes[];
    response_type?: 'code';
    code_challenge?: string;
    state?: string;
    prompt?: 'none';
    code_challenge_method?: 'S256';
}
export interface AuthorizeResponse { code: string; }
"""
        self.files[probe.PATHS[2]] = b"""readonly guildId: string | null;
readonly channelId: string | null;
readonly mobileAppVersion: string | null;
"""
        self.files["package/output/schema/types.d.ts"] = b"'identify' | 'guilds' | 'guilds.members.read'"
        self.files[probe.PATHS[-1]] = b"// inert synthetic module, never executed\n"

    def make_archive(self, duplicate=None):
        output = io.BytesIO()
        entries = list(self.files.items())
        if duplicate is not None:
            entries.append((duplicate, self.files[duplicate]))
        with tarfile.open(fileobj=output, mode="w:gz") as tar:
            for name, data in entries:
                member = tarfile.TarInfo(name)
                member.size = len(data)
                tar.addfile(member, io.BytesIO(data))
        raw = output.getvalue()
        self.archive.write_bytes(raw)
        return "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()

    def inspect_fixture(self, duplicate=None):
        integrity = self.make_archive(duplicate)
        module_hash = hashlib.sha256(self.files[probe.PATHS[-1]]).hexdigest()
        with patch.object(probe, "INTEGRITY", integrity), patch.object(probe, "URL_MODULE_HASH", module_hash):
            return probe.inspect(self.archive)

    def test_observations_match_recorded_evidence(self):
        report, module = self.inspect_fixture()
        evidence = json.loads((ROOT / "docs/research/t1-sdk-evidence.json").read_text())
        for field in ("authorize_input_declaration", "authorize_response_declaration",
                      "nullable_sdk_context", "candidate_scope_literals_present"):
            with self.subTest(field=field):
                self.assertEqual(report[field], evidence[field])
        self.assertEqual(module, self.files[probe.PATHS[-1]])

    def test_original_archive_pin_rejects_fixture(self):
        self.make_archive()
        with self.assertRaisesRegex(ValueError, "archive does not match fixed 2.5.0 integrity pin"):
            probe.inspect(self.archive)

    def test_changed_package_version_rejected(self):
        self.files[probe.PATHS[0]] = b'{"name":"@discord/embedded-app-sdk","version":"2.5.1"}'
        with self.assertRaisesRegex(ValueError, "unexpected package identity"):
            self.inspect_fixture()

    def test_missing_authorization_field_rejected(self):
        path = probe.PATHS[1]
        self.files[path] = self.files[path].replace(b"    state?: string;\n", b"")
        with self.assertRaisesRegex(ValueError, "authorize declaration observations changed"):
            self.inspect_fixture()

    def test_changed_nullable_context_rejected(self):
        path = probe.PATHS[2]
        self.files[path] = self.files[path].replace(b"channelId: string | null", b"channelId: string")
        with self.assertRaisesRegex(ValueError, "nullable context declaration changed"):
            self.inspect_fixture()

    def test_missing_scope_rejected(self):
        path = "package/output/schema/types.d.ts"
        self.files[path] = self.files[path].replace(b" | 'guilds.members.read'", b"")
        with self.assertRaisesRegex(ValueError, "candidate membership scope declarations changed"):
            self.inspect_fixture()

    def test_duplicate_selected_declaration_rejected(self):
        with self.assertRaisesRegex(ValueError, "missing, duplicate or invalid selected SDK member"):
            self.inspect_fixture(duplicate=probe.PATHS[1])


if __name__ == "__main__":
    unittest.main()
