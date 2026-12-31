"""Keep the T5 publication handoff tied to its cited implementation and limits."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
HANDOFF = ROOT / "docs/verification/t5-publication-handoff.md"
PUBLISHER = ROOT / "apps/api/src/private-asset-publication.ts"
FAULTS = ROOT / "tests/engineering/t5-private-asset-publication.test.mjs"
CONTRACT = ROOT / "docs/specifications/GB-T5-S1-persistence-recovery-contract.md"
ISSUE = ROOT.parent / "issues/189.md"


class PublicationHandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = HANDOFF.read_text()
        cls.publisher = PUBLISHER.read_text()
        cls.faults = FAULTS.read_text()
        cls.contract = CONTRACT.read_text()
        cls.issue = ISSUE.read_text()

    def test_cited_local_sources_exist(self):
        for path in (HANDOFF, PUBLISHER, FAULTS, CONTRACT, ISSUE):
            with self.subTest(path=path.relative_to(ROOT.parent)):
                self.assertTrue(path.is_file())

    def test_exact_retry_conflict_and_uncertain_directory_branches_match_code(self):
        for source in (
            'outcome: "published"',
            'if (existing === "conflict") return conflict;',
            "await directory.sync();",
            'return unavailable;',
        ):
            with self.subTest(source=source):
                self.assertIn(source, self.publisher)
        self.assertIn('"file sync failure removes its own stage and a directory sync failure can retry"', self.faults)
        self.assertIn('test(`process death at ${barrier} recovers in a fresh child`', self.faults)
        self.assertIn("ASSET_CONFLICT", self.publisher)

    def test_sql_reference_is_downstream_and_failure_cases_do_not_claim_atomicity(self):
        self.assertIn("durable file and directory publication on the same filesystem", self.contract)
        self.assertIn("before SQL makes references reachable", self.contract)
        self.assertIn("does not claim upload decoding or scanning, resource reservation, SQL asset metadata or board-reference creation", self.text)
        self.assertIn("must not be described as atomic with SQL", self.text)
        self.assertIn("durable commit witness", self.text)
        self.assertIn("failed transaction does not authorize deletion", self.text)

    def test_maintainer_claim_and_open_owner_inputs_are_named(self):
        self.assertIn("Scoped writer claim after accepted #147", self.issue)
        for owner in ("Ingress and storage owners", "SQL and recovery owners", "Collection and retention owners"):
            with self.subTest(owner=owner):
                self.assertIn(owner, self.text)
        self.assertIn("Actual integration execution, owner evidence, independent review, approval, CI and real-platform verification remain pending.", self.text)

    def test_all_local_links_resolve_and_success_is_not_misrepresented(self):
        links = re.findall(r"\[[^\]]+\]\(([^)#]+)(?:#[^)]*)?\)", self.text)
        for target in links:
            if "://" in target:
                continue
            resolved = (HANDOFF.parent / target).resolve()
            with self.subTest(target=target):
                self.assertTrue(resolved.is_file(), f"broken reference: {target}")
        self.assertIn("not proof that a board can reach the object", self.text)
        self.assertIn("no completed execution or acceptance", self.text)
        self.assertNotRegex(self.text, r"(?i)publisher (?:atomically saves|saves the board|creates the durable board reference)")


if __name__ == "__main__":
    unittest.main()
