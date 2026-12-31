"""Check the synthetic follower rehearsal, without exercising an Activity."""
import re
import unittest
from pathlib import Path


DOCS = Path(__file__).resolve().parents[2] / "docs"
GUIDE = DOCS / "verification/guide-presentation-disconnect.md"
COLUMNS = ("Outcome", "Local view", "Current presenter", "Board access", "Edit E", "Next step")
# The service result for E is an independent input in each paper scenario.
EXPECTED = {
    "Same presentation": (
        "Personal", "Ash (P1)", "Open, can edit", "Unknown", "Choose whether to follow Ash",
    ),
    "Presenter handoff": (
        "Personal", "Bay (P2)", "Locked, read only", "Accepted", "Choose whether to follow Bay",
    ),
    "Presentation ended": (
        "Personal", "None", "Open, can edit", "Rejected", "Navigate independently",
    ),
    "Board unavailable": (
        "Hidden", "Unknown", "Unverified", "Unknown, hidden", "Stop and check context",
    ),
    "Read access lost": (
        "Hidden", "Withheld", "Denied", "Unknown, hidden", "Stop and request access review",
    ),
}

# Catch conflicting advice outside the table, even if the safe rows remain.
UNSAFE = (
    r"\bauto[- ]?(?:re)?follow|\bautomatically (?:resume|rejoin|follow|refollow)",
    r"\b(?:re-?follow|follow(?:ing)?|rejoin)(?: \w+){0,3} automatically\b",
    r"\b(?:following|reconnecting|the presenter) (?:grants|gives|restores|allows) "
    r"(?:you )?(?:write|edit)",
    r"\b(?:reconnect(?:ing)?|read denial|loss of access) (?:means|confirms|proves) "
    r"(?:that )?(?:edit E|E|the edit|pending edits?) (?:was|is|are|were)",
    r"\b(?:resend|resubmit|duplicate) (?:the |a )?(?:pending |unknown |original )?edit",
    r"\b(?:keep|continue) (?:viewing|using|sharing) (?:the )?(?:cached|old|stale) (?:board|view)",
    r"\b(?:use|watch|rely on) (?:the )?(?:viewport|camera) (?:motion|movement) to verify",
    r"\b(?:verified|tested|passed) (?:in|on) (?:real |live )?discord\b",
)


def check_advice(text):
    prose = " ".join(text.translate(str.maketrans("", "", "*_`")).split())
    for pattern in UNSAFE:
        match = re.search(pattern, prose, re.IGNORECASE)
        if match:
            raise AssertionError(f"Contradictory advice: {match.group()}")


class PresentationDisconnectTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")

    def test_decisions_keep_view_presenter_authority_and_edit_separate(self):
        rows = [
            tuple(cell.strip() for cell in line[1:-1].split("|"))
            for line in self.text.splitlines() if line.startswith("|") and line.endswith("|")
        ]
        self.assertEqual(len(rows), 2 + len(EXPECTED))
        self.assertEqual(rows[0], COLUMNS)
        self.assertEqual(rows[1], ("---",) * len(COLUMNS))
        self.assertCountEqual([row[0] for row in rows[2:]], EXPECTED.keys())
        for outcome, *cells in rows[2:]:
            with self.subTest(outcome=outcome):
                self.assertEqual(tuple(cells), EXPECTED[outcome])

    def test_recovery_and_nonvisual_checks(self):
        prose = " ".join(self.text.lower().split())
        for phrase in (
            "gb-t13.02.02.v1", "synthetic", "unresolved", "fresh read access",
            "same guild, board, lineage and presentation epoch", "explicit choice",
            "following gives no edit permission", "durable acceptance",
            "keyboard", "visible focus", "screen reader", "without viewport motion",
            "authorized channel", "stop viewing, following, editing and retrying",
            "denial cannot settle e", "no discord client",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, prose)

    def test_no_conflicting_instructions(self):
        check_advice(self.text)

    def test_unsafe_additions_cannot_hide_behind_correct_rows(self):
        for instruction in (
            "Automatically\n**follow** the old presenter.",
            "Following resumes automatically.",
            "Following grants edit permission.",
            "Reconnecting means pending edits are saved.",
            "Read denial proves E was rejected.",
            "Resubmit the pending edit.",
            "Keep viewing the cached board.",
            "Use viewport motion to verify the presenter.",
            "Tested on real Discord.",
        ):
            with self.subTest(instruction=instruction), self.assertRaises(AssertionError):
                check_advice(self.text + "\n" + instruction)

    def test_links_resolve_to_current_guide_anchors_and_decisions(self):
        anchors = {
            "lock-and-modes", "join-and-draw", "save-and-history",
            "permission-recovery", "accessible-options", "manual-verification",
        }
        targets = re.findall(r"\[[^\]]+\]\(([^)]+)\)", self.text)
        expected = {f"../board-user-guide.md#{anchor}" for anchor in anchors}
        expected.update({"../adr/0202-modes-and-presentation.md", "../adr/0400-activity-interface.md"})
        self.assertEqual(set(targets), expected)
        for target in targets:
            with self.subTest(target=target):
                path, _, anchor = target.partition("#")
                source = (GUIDE.parent / path).read_text(encoding="utf-8")
                if anchor:
                    self.assertEqual(source.count(f'<a id="{anchor}"></a>'), 1)


if __name__ == "__main__":
    unittest.main()
