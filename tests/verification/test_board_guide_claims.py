"""Trace the provisional board guide claims to their verification handoff.

This is a documentary consistency check, not evidence of product execution.
The T6 suite separately preserves the historical revision caveat for the two
changed claims; no current review is inferred from their register revisions.
"""

import copy
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE_PATH = "docs/board-user-guide.md"
REGISTER_PATH = "docs/evidence/GB-T13-02-02-T1-guide-claims.json"
ANCHOR = re.compile(r'<a\s+id="([a-z0-9-]+)"\s*></a>')
LINK = re.compile(r'\[[^\]]+\]\(#([a-z0-9-]+)\)')


def table_after(text, heading):
    """Read a three-column Markdown table following a unique heading."""
    assert text.count(heading) == 1, f"missing or duplicate heading: {heading}"
    body = text.split(heading, 1)[1]
    lines = body.splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith("| ")), None)
    assert start is not None, f"missing table: {heading}"
    table = []
    for line in lines[start:]:
        if not line.startswith("| "):
            break
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        assert len(cells) == 3, f"expected three cells: {line}"
        table.append(cells)
    assert len(table) >= 3 and all(re.fullmatch(r":?-{3,}:?", c) for c in table[1]), f"invalid table: {heading}"
    return table[0], table[2:]


def verify_claim_handoff(guide, register):
    anchors = ANCHOR.findall(guide)
    assert len(anchors) == len(set(anchors)), "duplicate explicit anchor"
    assert "board-runtime-evidence" in anchors and "manual-verification" in anchors
    first = anchors.index("board-runtime-evidence")
    last = anchors.index("manual-verification")
    workflows = anchors[first + 1:last]
    assert first < last and len(workflows) == 8, "expected eight workflow anchors"

    records = register["guides"]
    ids = [record["claimId"] for record in records]
    assert len(ids) == len(set(ids)), "duplicate claimId"
    by_id = {record["claimId"]: record for record in records}
    header, rows = table_after(guide, "## Claim status and handoff")
    assert header == ["Claim anchor", "Status", "Next validating owner and scope"]
    claims = {}
    for link, status, owner in rows:
        matches = LINK.findall(link)
        assert len(matches) == 1 and re.fullmatch(r'\[[^\]]+\]\(#[a-z0-9-]+\)', link), f"invalid claim link: {link}"
        claim = matches[0]
        assert claim in anchors, f"missing explicit anchor: {claim}"
        assert claim not in claims, f"duplicate claim row: {claim}"
        assert owner, f"missing owner: {claim}"
        claims[claim] = status
    assert set(claims) == set(ids), "orphan claim row or register record"
    assert set(claims) == set(anchors), "unregistered explicit anchor"
    for claim, status in claims.items():
        record = by_id[claim]
        assert record["path"] == GUIDE_PATH, f"guide path mismatch: {claim}"
        assert record["claimStatus"] == status, f"status mismatch: {claim}"
        if claim in workflows:
            section = guide.split(f'<a id="{claim}"></a>', 1)[1].split('<a id=', 1)[0]
            assert re.search(r'\*\*' + re.escape(status) + r'\s*·', section, re.I), f"section status mismatch: {claim}"

    header, rows = table_after(guide, "## Verification handoff to GB-T13.02.02.V1")
    assert header == ["Claim", "Observe on the candidate", "Denial, interruption or abuse check"]
    covered = []
    for links, positive, negative in rows:
        targets = LINK.findall(links)
        assert targets, "handoff row without claim links"
        assert all(target in workflows for target in targets), "handoff link outside workflow sections"
        assert re.search(r'\b(?:confirm|verif\w*|observ\w*|exercis\w*|use|check|compare)\b', positive, re.I), "missing observable positive check"
        assert re.search(r'\b(?:deny|denial|unauthorized|invalid|wrong|interrupt\w*|revok\w*|disconnect\w*|stale|lost|conflict\w*|fail\w*)\b', negative, re.I), "missing denial or interruption check"
        covered.extend(targets)
    assert len(covered) == len(set(covered)), "duplicate handoff link"
    assert set(covered) == set(workflows), "missing workflow handoff link"


class BoardGuideClaimsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = (ROOT / GUIDE_PATH).read_text(encoding="utf-8")
        cls.register = json.loads((ROOT / REGISTER_PATH).read_text(encoding="utf-8"))

    def test_current_guide_and_register(self):
        verify_claim_handoff(self.guide, self.register)

    def test_missing_second_link_in_combined_row(self):
        guide = self.guide.replace(" and [board management](#manage-boards)", " and board management", 1)
        self.assertNotEqual(guide, self.guide)
        with self.assertRaisesRegex(AssertionError, "missing workflow handoff link"):
            verify_claim_handoff(guide, self.register)

    def test_duplicate_explicit_anchor(self):
        guide = self.guide + '\n<a id="map-roles"></a>\n'
        with self.assertRaisesRegex(AssertionError, "duplicate explicit anchor"):
            verify_claim_handoff(guide, self.register)

    def test_orphan_register_record(self):
        register = copy.deepcopy(self.register)
        record = copy.deepcopy(register["guides"][0])
        record["claimId"] = "orphan"
        register["guides"].append(record)
        with self.assertRaisesRegex(AssertionError, "orphan claim"):
            verify_claim_handoff(self.guide, register)

    def test_mismatched_status(self):
        register = copy.deepcopy(self.register)
        register["guides"][0]["claimStatus"] = "planned"
        with self.assertRaisesRegex(AssertionError, "status mismatch"):
            verify_claim_handoff(self.guide, register)

    def test_handoff_requires_both_observations(self):
        guide = self.guide.replace("Administrator configures a valid mapping and verifies separate accounts. An authorized actor creates, selects and manages the intended board. Confirm archive and permitted recovery.", "Scenario pending.", 1)
        with self.assertRaisesRegex(AssertionError, "missing observable positive"):
            verify_claim_handoff(guide, self.register)
        guide = self.guide.replace("Invalid mapping or unavailable membership evidence fails closed. Wrong guild, unauthorized mapping and cross-board or cross-tenant access reveal no protected data and cause no accepted change. Interrupt a lifecycle action and inspect authoritative state before retrying.", "Scenario pending.", 1)
        with self.assertRaisesRegex(AssertionError, "missing denial or interruption"):
            verify_claim_handoff(guide, self.register)

    def test_mismatched_path(self):
        register = copy.deepcopy(self.register)
        register["guides"][0]["path"] = "docs/other.md"
        with self.assertRaisesRegex(AssertionError, "guide path mismatch"):
            verify_claim_handoff(self.guide, register)


if __name__ == "__main__":
    unittest.main()
