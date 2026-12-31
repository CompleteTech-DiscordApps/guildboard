"""Check the paper exercise and its answer key, without simulating a service."""

import re
import unittest
from pathlib import Path
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/operator-restore-rejoin.md"


class RestoreRejoin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")
        cls.cards = {}
        for line in cls.text.splitlines():
            if line.startswith("| ") and line[2:3].isdigit():
                time, case, evidence, decision, action = (
                    cell.strip() for cell in line.strip("|").split("|")
                )
                if case in cls.cards:
                    raise ValueError(f"Duplicate exercise card: {case}")
                cls.cards[case] = time, evidence, decision, action

    def test_local_sources_and_section_links(self):
        links = re.findall(r"\]\(([^)]*)\)", self.text)
        required = {
            "../runbooks/README.md",
            "../specifications/GB-T0-S1-system-contract.md",
            "../specifications/GB-T5-S1-persistence-recovery-contract.md",
        }
        self.assertLessEqual(required, {link.partition("#")[0] for link in links})
        for link in links:
            with self.subTest(link=link):
                path, separator, fragment = unquote(link).partition("#")
                target = (GUIDE.parent / path).resolve() if path else GUIDE
                self.assertTrue(target.is_relative_to(ROOT) and target.is_file())
                if separator:
                    headings = re.findall(
                        r"^#{1,6} (.+)$", target.read_text(encoding="utf-8"), re.M
                    )
                    anchors = {
                        re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")
                        for title in headings
                    }
                    self.assertIn(fragment, anchors)

    def check_card(self, case, prompt, decision, *safeguards):
        _, evidence, call, action = self.cards[case]
        self.assertIn(prompt, evidence)
        self.assertEqual(call, decision)
        for phrase in safeguards:
            self.assertIn(phrase, action)

    def test_timeline_and_scope(self):
        self.assertEqual(list(self.cards), [
            "Baseline", "Entry", "Queued ACK", "Reader", "Denied", "Revoked",
            "Late ACK", "Unverified", "Conflict", "Earlier lineage", "Complete",
            "Gap", "Intact", "Interrupted", "Missing asset", "Control", "Drift", "Clean",
        ])
        times = [card[0] for card in self.cards.values()]
        self.assertEqual(times, sorted(times))
        for time in times:
            self.assertRegex(time, r"^(?:[01]\d|2[0-3]):[0-5]\d$")
        text = " ".join(self.text.split())
        for phrase in (
            "synthetic", "UTC", "GB-T11.04.01.T1", "GB-T11.04.01.V1",
            "guildId, boardId, lineageId, actorUserId, operationId",
            "no new revision", "no new receipt", "no broadcast",
            "no automatic replay", "writes stay fenced",
            "names-only diagnostics", "Quarantine interrupted output",
            "RPO and RTO", "cutover remain pending",
        ):
            self.assertIn(phrase, text)
        self.check_card("Baseline", "isolation", "Proceed on paper", "closed")
        self.check_card("Entry", "exact cut", "Hold", "isolation", "T10")
        self.check_card("Queued ACK", "after the fence", "Stop", "suppress", "escalate")

    def test_authority_before_lookup_and_at_release(self):
        self.check_card("Reader", "membership", "Read checks only", "no write")
        self.check_card("Denied", "before lookup", "Deny", "no lookup", "unknown")
        self.check_card("Revoked", "before release", "Suppress", "no receipt", "unknown")

    def test_late_ack_and_digest_mismatch_are_distinct(self):
        self.check_card("Unverified", "late ACK", "Unresolved", "frozen", "no retry")
        self.check_card("Late ACK", "matching digest", "Historical only",
                        "clear only A/E", "Never mark L2 saved", "Leave B untouched")
        self.check_card("Conflict", "different digest", "IDEMPOTENCY_CONFLICT",
                        "unknown", "original")

    def test_earlier_lineage_requires_positive_coverage_evidence(self):
        self.check_card("Earlier lineage", "L0", "Resync", "snapshot", "no replay")
        self.check_card("Complete", "complete coverage", "LINEAGE_CHANGED",
                        "discard", "new intent")
        self.check_card("Gap", "incomplete coverage", "DEPENDENCY_UNAVAILABLE",
                        "unknown", "same identity")

    def test_first_read_requires_complete_state_and_assets(self):
        self.check_card("Intact", "contiguous tail", "Read only",
                        "digest", "assets", "pending")
        self.check_card("Interrupted", "gap", "Abort", "no partial", "restart")
        self.check_card("Missing asset", "first read", "Fail",
                        "isolate", "T5", "manifest", "Never substitute")

    def test_unaffected_board_is_an_independent_control(self):
        self.check_card("Control", "Board B", "Unchanged", "Leave B", "cannot clear A")
        self.check_card("Drift", "Board B", "Escalate", "widen", "T9")

    def test_handoff_even_on_clean_path(self):
        self.check_card("Clean", "guards", "Review only", "no cutover")
        handoff = self.text.split("## Escalation handoff\n", 1)[1]
        for term in ("incident commander", "T4/T5", "T9", "T10", "T12",
                     "alternate", "restricted", "observed", "next decision"):
            self.assertIn(term, handoff)


if __name__ == "__main__":
    unittest.main()
