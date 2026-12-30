"""Read-only consistency checks for the T13 service input worksheet."""

import json
from pathlib import Path
import re
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKSHEET = ROOT / "docs/verification/t13-service-inputs.md"
API = ROOT / "infra/godaddy/services/guildboard-api@.service"
MIGRATE = ROOT / "infra/godaddy/services/guildboard-migrate@.service"
BACKUP = ROOT / "infra/godaddy/services/guildboard-backup@.service"
CONTRACT = ROOT / "planning/configuration-contract.md"


def unit_inputs(source):
    """Return only directive names and credential identifiers, never values."""
    envfiles = re.findall(r"^EnvironmentFile=([^\n]+)$", source, re.MULTILINE)
    credentials = re.findall(r"^LoadCredential=([^:\n]+):", source, re.MULTILINE)
    return {"environment_files": envfiles, "credentials": credentials}


def worksheet_payload(source):
    match = re.search(r"<!-- inputs-json-start -->\s*```json\s*(.*?)\s*```\s*<!-- inputs-json-end -->", source, re.DOTALL)
    if not match:
        raise ValueError("worksheet input manifest missing")
    return json.loads(match.group(1))


def expected_manifest(api, migrate, backup, contract):
    required = re.findall(r"^- `([A-Z][A-Z0-9_]*)`", contract, re.MULTILINE)
    return {
        "api": unit_inputs(api),
        "migration": unit_inputs(migrate),
        "backup": unit_inputs(backup),
        "base_contract_names": sorted(set(required) & {
            "PORT", "NODE_ENV", "DATABASE_URL", "DISCORD_CLIENT_ID", "SESSION_SECRET"
        }),
    }


class T13ServiceInputsTests(unittest.TestCase):
    def test_worksheet_matches_unit_templates_and_base_contract(self):
        actual = expected_manifest(
            API.read_text(), MIGRATE.read_text(), BACKUP.read_text(), CONTRACT.read_text()
        )
        self.assertEqual(worksheet_payload(WORKSHEET.read_text()), actual)
        self.assertEqual(actual["api"]["credentials"], ["session-secret", "discord-client-secret"])
        self.assertEqual(actual["migration"]["credentials"], [])
        self.assertEqual(actual["backup"]["credentials"], ["backup-key", "offhost-backup-credential"])
        self.assertEqual(actual["base_contract_names"], [
            "DATABASE_URL", "DISCORD_CLIENT_ID", "NODE_ENV", "PORT", "SESSION_SECRET"
        ])

    def test_synthetic_unit_drift_changes_comparison(self):
        baseline = expected_manifest(
            API.read_text(), MIGRATE.read_text(), BACKUP.read_text(), CONTRACT.read_text()
        )
        with tempfile.TemporaryDirectory() as directory:
            changed = Path(directory) / "synthetic-api.service"
            changed.write_text(API.read_text() + "\nLoadCredential=discord-bot-token:/synthetic/path\n")
            drifted = expected_manifest(
                changed.read_text(), MIGRATE.read_text(), BACKUP.read_text(), CONTRACT.read_text()
            )
        self.assertNotEqual(baseline, drifted)
        self.assertEqual(drifted["api"]["credentials"][-1], "discord-bot-token")

    def test_synthetic_contract_drift_changes_comparison(self):
        baseline = expected_manifest(
            API.read_text(), MIGRATE.read_text(), BACKUP.read_text(), CONTRACT.read_text()
        )
        with tempfile.TemporaryDirectory() as directory:
            changed = Path(directory) / "synthetic-contract.md"
            changed.write_text(CONTRACT.read_text().replace(
                "- `PORT`: ASCII decimal digits only, integer in inclusive range 1–65535;",
                "- `SYNTHETIC_PORT`: ASCII decimal digits only, integer in inclusive range 1–65535;",
            ))
            drifted = expected_manifest(
                API.read_text(), MIGRATE.read_text(), BACKUP.read_text(), changed.read_text()
            )
        self.assertNotEqual(baseline, drifted)
        self.assertNotEqual(drifted["base_contract_names"], baseline["base_contract_names"])

    def test_missing_worksheet_or_malformed_manifest_fails_closed(self):
        with self.assertRaises(ValueError):
            worksheet_payload("No manifest")
        with self.assertRaises(json.JSONDecodeError):
            worksheet_payload("<!-- inputs-json-start -->\n```json\n{\n```\n<!-- inputs-json-end -->")


if __name__ == "__main__":
    unittest.main()
