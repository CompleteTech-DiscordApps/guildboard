"""Offline synthetic partial-outage decisions; no system or message actions."""

import re
import unittest
from copy import deepcopy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/runbooks/partial-outage-tabletop.md"

BASE = {
    "https": "green",
    "activity_affected": "live cursor stalled",
    "proxy_wss": "upgrade and frames observed",
    "application": "durable events emitted",
    "durable_state": "revision advanced; receipt present",
    "telemetry": "complete",
    "comparison_cohort": "healthy",
    "scope_evidence": "same build and window; affected cohort has eligible samples",
    "write_hold": "retained for affected cohort",
    "recovery": "not declared; recovery gates unmet",
    "impact": "one synthetic cohort; no loss claim",
    "owner": "SRE incident commander role",
    "next_update_utc": "2026-12-30T12:30:00Z synthetic",
    "draft_approval": "pending audience, channel and content",
    "sent": False,
}

REQUIRED = tuple(BASE)


def evaluate(observation):
    """Known contradictory gates fail; unknown required evidence blocks."""
    if any(key in observation and observation[key] is not None
           and type(observation[key]) is not type(expected)
           for key, expected in BASE.items()):
        return "fail"
    if observation.get("https") != "green":
        return "fail"
    if observation.get("activity_affected") != "live cursor stalled":
        return "fail"
    if observation.get("write_hold") != "retained for affected cohort":
        return "fail"
    if observation.get("sent") is not False:
        return "fail"
    if observation.get("draft_approval") != "pending audience, channel and content":
        return "fail"
    if observation.get("telemetry") == "missing":
        return "blocked"
    if observation.get("comparison_cohort") == "failing":
        return "blocked"
    if any(observation.get(key) is None for key in REQUIRED):
        return "blocked"
    if observation["telemetry"] != "complete":
        return "fail"
    if observation["comparison_cohort"] != "healthy":
        return "fail"
    if observation["proxy_wss"] != "upgrade and frames observed":
        return "fail"
    if observation["application"] != "durable events emitted":
        return "fail"
    if observation["durable_state"] != "revision advanced; receipt present":
        return "fail"
    return "evidence supports narrowing only"


class PartialOutageTabletopTest(unittest.TestCase):
    def test_local_markdown_references_exist(self):
        content = DOCUMENT.read_text()
        links = re.findall(r"\]\(([^)]+)\)", content)
        self.assertTrue(links)
        for link in links:
            if link.startswith(("https://", "http://", "#")):
                continue
            path, _, anchor = link.partition("#")
            target = (DOCUMENT.parent / path).resolve()
            with self.subTest(link=link):
                self.assertTrue(target.is_file())
                if anchor:
                    text = target.read_text()
                    headings = re.findall(r"^#{1,6} (.+)$", text, re.M)
                    slugs = [re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-")
                             for h in headings]
                    self.assertTrue(anchor in slugs or f'id="{anchor}"' in text)

    def test_document_covers_all_required_branches_and_decisions(self):
        content = DOCUMENT.read_text().lower()
        for phrase in ("telemetry disappears", "comparison cohort also fails",
                       "narrowing impact", "write hold", "declare recovery",
                       "approval pending", "https", "durable state"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, content)

    def test_complete_contradictory_observations_only_support_narrowing(self):
        self.assertEqual(evaluate(BASE), "evidence supports narrowing only")

    def test_missing_telemetry_or_failing_comparison_blocks_narrowing(self):
        for key, value in (("telemetry", "missing"),
                           ("comparison_cohort", "failing")):
            observation = deepcopy(BASE)
            observation[key] = value
            with self.subTest(key=key):
                self.assertEqual(evaluate(observation), "blocked")

    def test_unresolved_evidence_fields_block_and_never_claim_recovery(self):
        for key in ("scope_evidence", "impact", "owner", "next_update_utc", "recovery"):
            observation = deepcopy(BASE)
            observation[key] = None
            with self.subTest(key=key):
                self.assertEqual(evaluate(observation), "blocked")

    def test_unsafe_hold_or_communication_decisions_fail(self):
        for key, value in (("write_hold", "released"),
                           ("sent", True),
                           ("draft_approval", "approved")):
            observation = deepcopy(BASE)
            observation[key] = value
            with self.subTest(key=key):
                self.assertEqual(evaluate(observation), "fail")

    def test_malformed_or_contradictory_boundary_evidence_fails(self):
        for key, value in (("https", "failed"),
                           ("proxy_wss", "no frames"),
                           ("durable_state", "revision absent"),
                           ("activity_affected", "healthy")):
            observation = deepcopy(BASE)
            observation[key] = value
            with self.subTest(key=key):
                self.assertEqual(evaluate(observation), "fail")


if __name__ == "__main__":
    unittest.main()
