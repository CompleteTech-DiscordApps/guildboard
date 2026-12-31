import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/board-user-guide.md"
QUEUE = ROOT / "docs/verification/t7-request-queue-walkthrough.md"
WORKSHEET = ROOT / "docs/verification/guide-request-withdrawal.md"
MODES = ROOT / "docs/adr/0202-modes-and-presentation.md"
AUTH = ROOT / "docs/adr/0110-roles-permissions-onboarding.md"
ACTIVITY = ROOT / "docs/adr/0400-activity-interface.md"


def markdown_links(path):
    text = path.read_text(encoding="utf-8")
    return text, re.findall(r"\[[^\]]+\]\(([^)]+)\)", text)


def folded(text):
    return " ".join(text.split())


class RequestWithdrawalGuideTests(unittest.TestCase):
    def setUp(self):
        self.text = folded(WORKSHEET.read_text(encoding="utf-8"))
        self.guide = folded(GUIDE.read_text(encoding="utf-8"))
        self.queue = folded(QUEUE.read_text(encoding="utf-8"))
        self.modes = folded(MODES.read_text(encoding="utf-8"))
        self.auth = folded(AUTH.read_text(encoding="utf-8"))
        self.activity = folded(ACTIVITY.read_text(encoding="utf-8"))

    def test_cited_sources_resolve_to_expected_claims(self):
        self.assertIn("[board user guide](../board-user-guide.md#drawing-requests)", self.text)
        self.assertIn("[T7 request queue walkthrough](t7-request-queue-walkthrough.md)", self.text)
        self.assertIn('<a id="drawing-requests"></a>', self.guide)
        self.assertIn("### 2. Withdrawal before review", self.queue)
        self.assertIn("Rowan sees the withdrawn outcome", self.queue)
        self.assertIn("There is no grant", self.queue)
        self.assertIn("Withdraw own pending", self.modes)
        self.assertIn("A pending request or unconfirmed grant gives the participant no additional authority", self.guide)

    def test_all_local_markdown_links_in_worksheet_are_valid(self):
        _, links = markdown_links(WORKSHEET)
        self.assertTrue(links)
        for target in links:
            with self.subTest(target=target):
                self.assertFalse(target.startswith(("http:", "https:")))
                relative, separator, anchor = target.partition("#")
                path = (WORKSHEET.parent / relative).resolve()
                self.assertTrue(path.is_file(), f"broken local reference: {target}")
                if separator and anchor:
                    source = path.read_text(encoding="utf-8")
                    anchors = set(re.findall(r'<a id="([^"]+)"></a>', source))
                    anchors.update(re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", source, re.MULTILINE))
                    slug = re.sub(r"[^a-z0-9 -]", "", anchor.lower()).replace(" ", "-")
                    self.assertTrue(anchor in anchors or slug in anchors,
                                    f"broken local anchor: {target}")

    def test_disappearance_is_not_a_withdrawal_confirmation(self):
        self.assertIn("Queue disappearance", self.text)
        self.assertIn("does not tell the participant whether withdrawal committed", self.text)
        self.assertIn("missing queue row is not confirmation", self.text.lower())
        self.assertIn("Do not infer that Rowan's withdrawal was confirmed", self.text)

    def test_confirmed_withdrawal_has_no_grant_but_effective_grant_is_distinct(self):
        self.assertIn("withdrawal confirmed", self.text.lower())
        self.assertIn("Rowan has no edit capability or grant", self.text)
        self.assertIn("approval already effective", self.text.lower())
        self.assertIn("The grant is now effective until the server-provided expiry", self.text)
        self.assertIn("Only an authorized moderator can separately revoke a grant", self.text)
        self.assertIn("grant_count", self.queue)
        queue_test = folded((ROOT / "tests/verification/test_t7_request_queue_walkthrough.py").read_text(encoding="utf-8"))
        self.assertIn('0, timeline["grant_count"]', queue_test)

    def test_interrupted_result_cannot_be_a_misleading_success(self):
        self.assertIn("interrupted outcome", self.text.lower())
        self.assertIn("Treat the outcome as unknown", self.text)
        self.assertIn("do not show an effective grant or a withdrawn result", self.text)
        self.assertIn("unknown", self.guide.lower())
        self.assertIn("unknown", self.activity.lower())
        self.assertIn("pending", self.queue.lower())

    def test_new_request_uses_a_different_identity(self):
        self.assertIn("req-studio-51", self.text)
        self.assertIn("req-studio-52", self.text)
        self.assertIn("its identity differs", self.text)
        self.assertIn("never reuse a request id within a lineage", self.auth.lower())

    def test_keyboard_and_spoken_checks_are_observations_not_claims(self):
        for phrase in ("Keyboard and spoken feedback checks", "actual focus target",
                       "exact screen-reader announcement", "The sources do not specify shortcut keys",
                       "NOT RUN / PASS / FAIL / BLOCKED"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text)
        self.assertIn("actual participant and moderator execution", self.text.lower())
        self.assertIn("not claimed", self.text.lower())


if __name__ == "__main__":
    unittest.main()
