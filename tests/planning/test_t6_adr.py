"""Regression checks for the proposed T6 documentation and protocol handoff."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
ADR_PATH = ROOT / "docs/adr/0202-modes-and-presentation.md"


class T6AdrTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.adr = ADR_PATH.read_text(encoding="utf-8")
        cls.workstream = (ROOT / "docs/workstreams/T6.md").read_text(encoding="utf-8")

    def test_mode_matrix_requires_t2_edit_authority(self):
        matrix = self.adr.split("#### Matrix A:", 1)[1].split("#### Matrix B:", 1)[0]
        cases = {
            "Viewer (read-only": ("Deny", "Deny", "Deny"),
            "Writer (mapped T2 edit capability": ("Allow", "Deny", "Deny"),
            "Moderator or administrator (no mapped edit capability": ("Deny", "Deny", "Deny"),
            "Moderator or administrator with both": ("Allow", "Allow", "Deny"),
            "Member with an active scoped T2 grant": (None, "Allow", "Deny"),
        }
        for role, expected in cases.items():
            with self.subTest(role=role):
                row = next((line for line in matrix.splitlines() if line.startswith(f"| {role}")), "")
                decisions = tuple(
                    cell.strip().split("**")[1] if "**" in cell else None
                    for cell in row.split("|")[2:5]
                )
                self.assertEqual(decisions, expected)
                self.assertIn("**Deny** (`FORBIDDEN`)", row.split("|")[-2])

        for doc in (self.adr, self.workstream):
            self.assertRegex(doc, r"- `open`: members with a mapped T2 edit capability")
        self.assertRegex(self.adr, r"`T01`.*read-only viewer.*`FORBIDDEN`.*writer.*\*\*accepted\*\*")
        self.assertRegex(self.adr, r"`T02`.*active grant matching.*\*\*accepted\*\*")

    def test_grace_rejoin_hands_current_watermark_to_reloaded_presenter(self):
        resume = next(line for line in self.adr.splitlines() if "P` reconnects and rejoins board" in line)
        self.assertRegex(resume, r"retain .*presentationEpoch.*lastAdmittedSequence.*rejoin response")
        contract = self.adr.split("**Wire protocol (ADR 0200", 1)[1].split("2. **Identity", 1)[0]
        self.assertRegex(contract, r"rejoin response supplies.*presentationEpoch.*lastAdmittedSequence")
        self.assertIn("only to the rejoining presenter", contract)
        self.assertIn("`lastAdmittedSequence + 1`", self.adr)
        self.assertRegex(
            self.adr,
            r"Resume after iframe reload.*lastAdmittedSequence = 500.*seq <= 500.*seq = 501",
        )

    def test_offline_evidence_is_limited_to_behavior_the_model_exercises(self):
        client = self.adr.split("#### 3. Client-local", 1)[1].split("### Full permission", 1)[0]
        self.assertNotIn("proven in `experiments/t6-presentation`", client)
        self.assertIn("rejoin from the cached presenter view without a new frame", client)
        self.assertIn("stream isolation across guild and board switches", client)
        self.assertIn("Programmatic vs user movement (unproven by the model)", client)
        self.assertIn("disconnect grace, which the model does not implement", client)
        self.assertIn("Lineage isolation remains unproven by the model", client)

    def test_proposed_adr_is_indexed_in_order_with_both_issues(self):
        index = (ADR_PATH.parent / "README.md").read_text(encoding="utf-8")
        numbers = re.findall(r"^\| `(\d{4})` \|", index.split("## ADR index", 1)[1], re.M)
        self.assertIn("0202", numbers)
        self.assertEqual(numbers, sorted(set(numbers)))
        row = next(line for line in index.splitlines() if line.startswith("| `0202` |"))
        title = self.adr.splitlines()[0].removeprefix("# ADR 0202: ")
        self.assertIn(f"| [{title}]({ADR_PATH.name}) | Proposed |", row)
        self.assertEqual(re.findall(r"\]\(https://[^)]+/issues/(\d+)\)", row), ["196", "197"])


if __name__ == "__main__":
    unittest.main()
