import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKSHEET = ROOT / "docs/verification/t7-request-queue-walkthrough.md"
ROLES = {"requester", "moderator_a", "moderator_b"}


def observations():
    text = WORKSHEET.read_text(encoding="utf-8")
    section = text.split("## Synthetic observation matrix", 1)
    match = re.search(r"```json\s*(.*?)\s*```", section[1], re.DOTALL) if len(section) == 2 else None
    if match is None:
        raise AssertionError("worksheet needs one parseable synthetic observation matrix")
    return text, json.loads(match.group(1))


class RequestQueueWalkthroughTests(unittest.TestCase):
    def setUp(self):
        self.text, self.data = observations()
        self.timelines = {row["id"]: row for row in self.data["timelines"]}

    def test_guide_and_evidence_limits_are_linked(self):
        self.assertIn("[moderation guide's drawing request section](../board-user-guide.md#drawing-requests)", self.text)
        for required in ("synthetic", "not proven", "keyboard", "screen reader", "server"):
            self.assertIn(required, self.text.lower())
        self.assertIn("Outcome: NOT RUN / PASS / FAIL / BLOCKED", self.text)

    def test_matrix_has_the_three_roles_in_each_timeline(self):
        self.assertEqual(
            {"pending", "concurrent_resolution", "withdrawal", "expired_grant",
             "permission_loss", "similar_labels"},
            set(self.timelines),
        )
        for timeline in self.timelines.values():
            with self.subTest(timeline=timeline["id"]):
                self.assertEqual(ROLES, set(timeline["roles"]))
                for role, view in timeline["roles"].items():
                    self.assertIn(view["board_id"], timeline["boards"])
                    self.assertIsInstance(view["request_status"], str)
                    self.assertIsInstance(view["can_edit"], bool)
                    self.assertIsInstance(view["focus_return"], str)
                    self.assertIsInstance(view["announcement"], str)

    def test_pending_request_never_grants_optimistic_edit_access(self):
        pending = self.timelines["pending"]["roles"]
        self.assertEqual("pending", pending["requester"]["request_status"])
        self.assertFalse(pending["requester"]["can_edit"])
        self.assertEqual("pending", pending["moderator_a"]["request_status"])
        self.assertEqual("pending", pending["moderator_b"]["request_status"])
        self.assertFalse(pending["moderator_a"]["can_edit"])
        self.assertFalse(pending["moderator_b"]["can_edit"])

    def test_concurrent_resolution_is_bound_to_one_request_and_one_outcome(self):
        timeline = self.timelines["concurrent_resolution"]
        self.assertEqual("approved", timeline["roles"]["requester"]["request_status"])
        self.assertTrue(timeline["roles"]["requester"]["can_edit"])
        self.assertEqual("resolved", timeline["roles"]["moderator_a"]["request_status"])
        self.assertEqual("resolved", timeline["roles"]["moderator_b"]["request_status"])
        self.assertFalse(timeline["roles"]["moderator_a"]["can_edit"])
        self.assertFalse(timeline["roles"]["moderator_b"]["can_edit"])
        self.assertEqual(timeline["request_id"], timeline["selected_request_id"])
        self.assertEqual(1, timeline["grant_count"])
        self.assertEqual("stale", timeline["roles"]["moderator_a"]["decision_result"])
        self.assertIn("refresh", timeline["roles"]["moderator_a"]["announcement"].lower())

    def test_withdrawal_before_review_creates_no_grant(self):
        timeline = self.timelines["withdrawal"]
        self.assertEqual("withdrawn", timeline["roles"]["requester"]["request_status"])
        self.assertFalse(timeline["roles"]["requester"]["can_edit"])
        self.assertEqual("not in pending queue", timeline["roles"]["moderator_a"]["request_status"])
        self.assertEqual("not in pending queue", timeline["roles"]["moderator_b"]["request_status"])
        self.assertEqual(0, timeline["grant_count"])

    def test_expired_grant_removes_edit_capability_for_requester(self):
        timeline = self.timelines["expired_grant"]
        self.assertEqual("grant expired", timeline["roles"]["requester"]["request_status"])
        self.assertFalse(timeline["roles"]["requester"]["can_edit"])
        self.assertIn("server time", timeline["basis"])
        self.assertIn("expired", timeline["roles"]["requester"]["announcement"].lower())

    def test_permission_loss_with_focused_item_withdraws_protected_view_and_recovers_focus(self):
        timeline = self.timelines["permission_loss"]
        lost = timeline["roles"]["moderator_a"]
        self.assertFalse(lost["can_edit"])
        self.assertFalse(lost["can_see_request"])
        self.assertEqual("queue status", lost["focus_return"])
        self.assertEqual("unavailable", lost["request_status"])
        self.assertTrue(timeline["roles"]["moderator_b"]["can_see_request"])
        self.assertEqual(timeline["request_id"], timeline["roles"]["moderator_b"]["request_id"])

    def test_similar_labels_do_not_cross_board_or_request_scope(self):
        timeline = self.timelines["similar_labels"]
        self.assertEqual(2, len(timeline["boards"]))
        self.assertEqual(timeline["requester_request_id"], timeline["roles"]["requester"]["request_id"])
        self.assertEqual(timeline["other_request_id"], timeline["roles"]["moderator_b"]["request_id"])
        self.assertNotEqual(timeline["requester_board_id"], timeline["other_board_id"])
        self.assertNotEqual(timeline["requester_request_id"], timeline["other_request_id"])
        self.assertFalse(timeline["roles"]["moderator_a"]["can_see_other_board_request"])
        self.assertFalse(timeline["roles"]["moderator_b"]["can_see_requester_request"])

    def test_each_role_observation_names_a_focus_destination_and_announcement(self):
        for timeline in self.timelines.values():
            for role, view in timeline["roles"].items():
                with self.subTest(timeline=timeline["id"], role=role):
                    self.assertNotEqual("", view["focus_return"].strip())
                    self.assertNotEqual("", view["announcement"].strip())


if __name__ == "__main__":
    unittest.main()
