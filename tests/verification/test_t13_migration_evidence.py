"""Check migration comparison facts against retained repository evidence."""

import hashlib
import json
from pathlib import Path
import re
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/t13-migration-evidence.md"
SCHEMA = ROOT / "docs/evidence/GB-T5-02-01-V1-schema.md"
CLAIMS = ROOT / "docs/evidence/GB-T13-02-01-T1-guide-claims.json"
SOURCE_REVISION = "6f5e0b24f2e50fdca5e218a75bf0fd4266a21ef9"
MIGRATION_PATH = "database/migrations/0001_initial_innodb.sql"
MIGRATION_SHA256 = "045a76201bd00c399905a7e19b4f50c74dd141d00ca06eded8f3225c91987f8d"


class MigrationEvidenceComparison(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = DOC.read_text()
        cls.schema = SCHEMA.read_text()
        cls.claims = json.loads(CLAIMS.read_text())

    def test_cited_local_facts_resolve_to_evidence(self):
        self.assertIn("GB-T5.02.01.V1", self.document)
        self.assertIn(SOURCE_REVISION, self.schema)
        self.assertIn("MySQL Community 8.4.11", self.schema)
        self.assertIn("MariaDB 11.4.13-MariaDB-ubu2404", self.schema)
        self.assertIn("empty v0", self.schema)
        self.assertIn(MIGRATION_SHA256, self.schema)
        claim = next(row for row in self.claims["guides"] if row["claimId"] == "initial-schema-local")
        self.assertEqual(claim["claimStatus"], "supported")
        self.assertEqual(claim["evidenceIds"], ["initial-schema-independent-local"])
        evidence = next(row for row in self.claims["evidence"] if row["id"] == claim["evidenceIds"][0])
        self.assertEqual(evidence["issue"], "GB-T5.02.01.V1")
        self.assertEqual(evidence["revision"], SOURCE_REVISION)
        self.assertEqual(evidence["result"], "pass")
        self.assertEqual(evidence["ref"], "docs/evidence/GB-T5-02-01-V1-schema.md")
        sql = subprocess.check_output(["git", "-C", str(ROOT), "show", f"{SOURCE_REVISION}:{MIGRATION_PATH}"])
        self.assertEqual(hashlib.sha256(sql).hexdigest(), MIGRATION_SHA256)
        self.assertIn(MIGRATION_SHA256, self.document)

    def test_scope_exclusions_are_explicit(self):
        for phrase in (
            "nonempty historical upgrades and backfills", "Engine crash and outage durability",
            "disaster restore", "actual Discord and GoDaddy operation",
        ):
            self.assertIn(phrase, self.schema)
        flat = " ".join(self.document.split())
        self.assertIn("did not rerun SQL engines", flat)
        for phrase in (
            "nonempty upgrades and backfills", "engine crash/outage durability",
            "disaster restore", "GoDaddy/Discord operation",
        ):
            self.assertIn(phrase, flat)

    def test_examples_change_one_factor_and_remain_blocked(self):
        rows = re.findall(r"\| ([A-D]) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|", self.document)
        self.assertEqual([row[0] for row in rows], ["A", "B", "C", "D"])
        self.assertIn("Starting schema", rows[0][1])
        self.assertIn("Engine", rows[1][1])
        self.assertIn("Migration 0001 bytes", rows[2][1])
        self.assertIn("unchanged", rows[3][1])
        for row in rows:
            self.assertIn("No ", row[2])
            self.assertIn("Blocked", row[3])
        self.assertIn("Fixture success is one input", self.document)
        self.assertIn("never authorizes deployment", self.document)

    def test_operator_checklist_requires_provenance_and_observations(self):
        flat = " ".join(self.document.split())
        for phrase in (
            "exact migration file bytes", "Exact engine product/version",
            "Starting data provenance", "interruption and retry",
            "actual GoDaddy rollout evidence", "Mark unavailable observations as pending",
        ):
            self.assertIn(phrase, flat)


if __name__ == "__main__":
    unittest.main()
