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
LABELED_LINK = re.compile(r'\[([^\]]+)\]\(#([a-z0-9-]+)\)')

# These are documentary expectations, not proof that a candidate behaves so.
WORKFLOW_HEADINGS = {
    'map-roles': '## Guild administrators',
    'manage-boards': '### Manage boards',
    'drawing-requests': '## Moderators',
    'lock-and-modes': '### Lockdown, board modes and presentation',
    'join-and-draw': '## Board participants',
    'save-and-history': '### Save status and history',
    'accessible-options': '### Accessible alternatives',
    'permission-recovery': '## Recovering access',
}
HANDOFF_HEADING = "## Verification handoff to GB-T13.02.02.V1"
HANDOFF_LABELS = {
    'Role mapping': 'map-roles', 'board management': 'manage-boards',
    'Requests and grants': 'drawing-requests', 'Lockdown and modes': 'lock-and-modes',
    'Drawing': 'join-and-draw', 'save/history': 'save-and-history',
    'Accessible alternatives': 'accessible-options', 'recovery': 'permission-recovery',
}
HANDOFF_GROUPS = {
    ('map-roles', 'manage-boards'), ('drawing-requests',), ('lock-and-modes',),
    ('join-and-draw', 'save-and-history'), ('accessible-options', 'permission-recovery'),
}
# Each cell must retain scenario-specific actions and observations. This is a
# deliberately bounded text check; substantive adequacy still needs human review.
SCENARIOS = {
    'map-roles': ((r'configures? a valid mapping', r'verif\w* separate accounts', r'creates?, selects? and manages?', r'archive and permitted recovery'),
                  (r'(?:invalid mapping|unavailable membership)', r'fails closed', r'(?:cross-board|cross-tenant)', r'no protected data', r'no accepted change')),
    'drawing-requests': ((r'request', r'approval or denial', r'expiry and revocation', r'participant feedback'),
                         (r'(?:self-approval|wrong board|expired authority)', r'(?:cannot|can no longer) commit after revocation', r'(?:retry|retries) does not grant twice')),
    'lock-and-modes': ((r'roles across modes', r'lock/unlock', r'presenter designation', r'follow/unfollow and reconnect'),
                       (r'write with lockdown', r'preserves accepted prior edits', r'fences later writes')),
    'join-and-draw': ((r'drawing', r'pending-to-saved feedback', r'history', r'undo', r'checkpoint restore', r'accepted state and receipts'),
                      (r'viewer writes', r'without a committed side effect', r'disconnect', r'no false save or duplicate edit')),
    'accessible-options': ((r'keyboard', r'screen reader', r'permission/save feedback', r'focus'),
                           (r'revoked access and reconnect', r'inaccessible tasks', r'without expanding access or exposing content')),
}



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
    # The captured anchor IDs alternate with the text up to the next anchor.
    intro, *parts = ANCHOR.split(guide)
    anchors = parts[::2]
    sections = dict(zip(anchors, parts[1::2]))
    assert len(anchors) == len(set(anchors)), "duplicate explicit anchor"
    assert "board-runtime-evidence" in anchors and "manual-verification" in anchors
    first = anchors.index("board-runtime-evidence")
    last = anchors.index("manual-verification")
    assert first == 0 and re.fullmatch(r"# [^\n]+\n\s*", intro), "misplaced board-runtime-evidence"
    workflows = anchors[first + 1:last]
    assert first < last and len(workflows) == 8, "expected eight workflow anchors"
    assert set(workflows) == set(WORKFLOW_HEADINGS), "unexpected workflow anchors"

    records = register["guides"]
    ids = [record["claimId"] for record in records]
    assert len(ids) == len(set(ids)), "duplicate claimId"
    by_id = {record["claimId"]: record for record in records}
    header, rows = table_after(guide, "## Claim status and handoff")
    assert header == ["Claim anchor", "Status", "Next validating owner and scope"]
    claims = {}
    for link, status, owner in rows:
        match = LABELED_LINK.fullmatch(link)
        assert match, f"invalid claim link: {link}"
        label, claim = match.groups()
        assert label == claim, f"claim label destination mismatch: {link}"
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
            assert re.search(r'\*\*' + re.escape(status) + r'\s*·', sections[claim], re.I), f"section status mismatch: {claim}"

    headings = {**WORKFLOW_HEADINGS, "manual-verification": HANDOFF_HEADING}
    for claim, heading in headings.items():
        assert sections[claim].lstrip().startswith(heading + '\n'), f"section heading mismatch: {claim}"

    header, rows = table_after(guide, HANDOFF_HEADING)
    assert header == ["Claim", "Observe on the candidate", "Denial, interruption or abuse check"]
    covered = []
    for links, positive, negative in rows:
        labeled = LABELED_LINK.findall(links)
        assert labeled, "handoff row without claim links"
        assert links == " and ".join(f"[{label}](#{target})" for label, target in labeled), "invalid handoff links"
        for label, target in labeled:
            assert label in HANDOFF_LABELS and HANDOFF_LABELS[label] == target, f"handoff label destination mismatch: {label}"
        covered.extend(target for _, target in labeled)
    assert len(covered) == len(set(covered)), "duplicate handoff link"
    assert set(covered) == set(workflows), "missing workflow handoff link"
    for links, positive, negative in rows:
        targets = [target for _, target in LABELED_LINK.findall(links)]
        # Combined rows have one shared scenario contract, keyed by their first link.
        assert tuple(targets) in HANDOFF_GROUPS, "unexpected handoff row"
        for cell, patterns, message in (
            (positive, SCENARIOS[targets[0]][0], "missing observable positive check"),
            (negative, SCENARIOS[targets[0]][1], "missing denial or interruption check"),
        ):
            assert all(re.search(pattern, cell, re.I) for pattern in patterns), message



class BoardGuideClaimsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = (ROOT / GUIDE_PATH).read_text(encoding="utf-8")
        cls.register = json.loads((ROOT / REGISTER_PATH).read_text(encoding="utf-8"))

    def test_current_guide_and_register(self):
        verify_claim_handoff(self.guide, self.register)

    def test_manual_verification_anchor_below_scenarios(self):
        anchor = '<a id="manual-verification"></a>\n'
        guide = self.guide.replace(anchor, "", 1).replace("[guide]:", anchor + "[guide]:", 1)
        with self.assertRaisesRegex(AssertionError, "section heading mismatch: manual-verification"):
            verify_claim_handoff(guide, self.register)

    def test_runtime_anchor_below_intro(self):
        anchor = '<a id="board-runtime-evidence"></a>\n'
        heading = "## Claim status and handoff"
        guide = self.guide.replace(anchor, "", 1).replace(heading, anchor + heading, 1)
        with self.assertRaisesRegex(AssertionError, "misplaced board-runtime-evidence"):
            verify_claim_handoff(guide, self.register)

    def test_missing_second_link_in_combined_row(self):
        guide = self.guide.replace(" and [board management](#manage-boards)", " and board management", 1)
        self.assertNotEqual(guide, self.guide)
        with self.assertRaisesRegex(AssertionError, "invalid handoff links"):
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

    def test_keyword_placeholders_are_not_scenarios(self):
        _, rows = table_after(self.guide, HANDOFF_HEADING)
        for cells in rows:
            row = "| " + " | ".join(cells) + " |"
            for index, placeholder, error in (
                (1, "Verification pending.", "missing observable positive"),
                (2, "Denial check pending.", "missing denial or interruption"),
            ):
                changed = cells.copy()
                changed[index] = placeholder
                replacement = "| " + " | ".join(changed) + " |"
                with self.subTest(claim=cells[0], placeholder=placeholder), self.assertRaisesRegex(AssertionError, error):
                    verify_claim_handoff(self.guide.replace(row, replacement), self.register)

    def test_swapped_claim_status_destinations(self):
        guide = self.guide.replace("[map-roles](#map-roles)", "[map-roles](#manage-boards)", 1)
        guide = guide.replace("[manage-boards](#manage-boards)", "[manage-boards](#map-roles)", 1)
        with self.assertRaisesRegex(AssertionError, "claim label destination mismatch"):
            verify_claim_handoff(guide, self.register)

    def test_swapped_same_status_section_anchors(self):
        guide = self.guide.replace('<a id="map-roles"></a>', '<a id="temporary"></a>', 1)
        guide = guide.replace('<a id="manage-boards"></a>', '<a id="map-roles"></a>', 1)
        guide = guide.replace('<a id="temporary"></a>', '<a id="manage-boards"></a>', 1)
        with self.assertRaisesRegex(AssertionError, "section heading mismatch"):
            verify_claim_handoff(guide, self.register)

    def test_swapped_handoff_destinations(self):
        guide = self.guide.replace("[Requests and grants](#drawing-requests)", "[Requests and grants](#lock-and-modes)")
        guide = guide.replace("[Lockdown and modes](#lock-and-modes)", "[Lockdown and modes](#drawing-requests)")
        with self.assertRaisesRegex(AssertionError, "handoff label destination mismatch"):
            verify_claim_handoff(guide, self.register)

    def test_moved_combined_claim_does_not_share_unrelated_scenario(self):
        guide = self.guide.replace(" and [board management](#manage-boards)", "", 1)
        guide = guide.replace("[Requests and grants](#drawing-requests)",
                              "[Requests and grants](#drawing-requests) and [board management](#manage-boards)", 1)
        with self.assertRaisesRegex(AssertionError, "unexpected handoff row"):
            verify_claim_handoff(guide, self.register)

    def test_mismatched_path(self):
        register = copy.deepcopy(self.register)
        register["guides"][0]["path"] = "docs/other.md"
        with self.assertRaisesRegex(AssertionError, "guide path mismatch"):
            verify_claim_handoff(self.guide, register)


if __name__ == "__main__":
    unittest.main()
