"""Offline coverage checks for the synthetic operator communications tabletop."""

from pathlib import Path
import re
import unittest


DOC = Path(__file__).parents[2] / "docs/verification/operator-communications-drill.md"


def markdown_heading_anchors(text):
    """Return GitHub-style anchors for the document's plain ATX headings."""
    anchors = set()
    for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", text, re.MULTILINE):
        anchor = heading.lower()
        anchor = re.sub(r"[^\w\- ]", "", anchor)
        anchors.add(re.sub(r"\s+", "-", anchor.strip()))
    return anchors


class OperatorCommunicationsDrillTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding="utf-8")

    def test_local_references_exist(self):
        references = (
            "../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs",
            "../runbooks/README.md#outage-triage-and-handoff",
            "../runbooks/partial-outage-tabletop.md",
            "../../SECURITY.md",
        )
        for reference in references:
            with self.subTest(reference=reference):
                target = reference.split("#", 1)[0]
                self.assertTrue((DOC.parent / target).resolve().is_file())
                self.assertIn(reference, self.text)
                if "#" in reference:
                    anchor = reference.split("#", 1)[1]
                    target_text = (DOC.parent / target).resolve().read_text(encoding="utf-8")
                    self.assertIn(anchor, markdown_heading_anchors(target_text))

    def test_timed_conflicting_reports_and_later_correction_are_present(self):
        for marker in ("00:00", "00:10", "00:20", "00:35", "00:50"):
            with self.subTest(marker=marker):
                self.assertIn(f"| {marker} |", self.text)
        self.assertIn("conflicting synthetic reports", self.text.lower())
        self.assertIn("Correct the earlier missing-row report", self.text)
        self.assertIn("healthy process", self.text)
        self.assertIn("has not compared acknowledged operation identities", self.text)

    def test_accountable_roles_cover_decision_boundaries(self):
        for role in (
            "SRE on-call / incident commander",
            "T10 deployment responder",
            "T4/T5 collaboration and persistence responders",
            "T9 security responder",
            "Communications owner",
            "T12 QE",
        ):
            with self.subTest(role=role):
                self.assertIn(role, self.text)
        self.assertIn("T7/T8 client convergence", self.text)

    def test_privacy_and_communication_gates_are_explicit(self):
        for required in (
            "approved audience",
            "approved channel",
            "approved content",
            "Keep internal evidence references and raw diagnostics restricted",
            "credentials, personal data, board content, and raw operational details",
            "not sent",
            "next review time",
        ):
            with self.subTest(required=required):
                self.assertIn(required, self.text)

    def test_unknown_reconciliation_blocks_writes_and_all_clear(self):
        self.assertIn("Keep affected writes held", self.text)
        self.assertIn("Withhold all-clear", self.text)
        self.assertIn("recovery is undetermined and the incident stays open", self.text)
        self.assertIn("do not retry as a new operation", self.text)

    def test_actual_execution_and_acceptance_remain_pending(self):
        self.assertIn("Actual execution and acceptance remain pending", self.text)
        self.assertIn("offline synthetic tabletop and document checks only", self.text)
        self.assertIn("no message was sent", self.text)


if __name__ == "__main__":
    unittest.main()
