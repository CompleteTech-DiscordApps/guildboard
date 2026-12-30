"""Validate decoded GB-T13 guide and evidence handoff entries offline.

The validator checks structure and reference resolution only. A passing evidence
row is not a human assessment that the evidence proves the linked claim.
"""

from scripts.release import stage_candidate


GUIDE_FIELDS = {
    "issue", "path", "claimId", "ownerRole", "audience", "revision",
    "claimStatus", "evidenceIds",
}
OPTIONAL_GUIDE_FIELDS = {"followUpIssue"}
AUDIENCES = {"contributor", "administrator", "moderator", "end-user", "operator"}
CLAIM_STATUSES = {"planned", "unresolved", "supported"}
INVENTORY_FIELDS = {"revision", "anchors"}
MAX_ENTRIES = 128
MAX_TEXT = 256
ISSUE = r"GB-T[0-9]+(?:\.[A-Z0-9]+)*"
IDENTIFIER = r"[a-z][a-z0-9-]*"


def _ok(condition, category):
    if not condition:
        raise ValueError(category)


def _text(value, *, nonempty=True):
    return (isinstance(value, str) and (not nonempty or bool(value))
            and len(value) <= MAX_TEXT and value.isprintable())


def _entries(value, category):
    _ok(type(value) is list and len(value) <= MAX_ENTRIES, category)


def _validate_inventory(inventory):
    _ok(type(inventory) is dict and len(inventory) <= MAX_ENTRIES, "anchor-inventory")
    checked = {}
    for path, row in inventory.items():
        _ok(stage_candidate.path_ok(path), "anchor-path")
        _ok(type(row) is dict and row.keys() == INVENTORY_FIELDS, "anchor-entry")
        _ok(stage_candidate.revision_ok(row["revision"]), "anchor-revision")
        anchors = row["anchors"]
        _ok(type(anchors) is list and all(
            isinstance(anchor, str) and len(anchor) <= MAX_TEXT
            and stage_candidate.match(anchor, IDENTIFIER) for anchor in anchors
        ), "anchors")
        _ok(len(anchors) == len(set(anchors)), "duplicate-anchor")
        checked[path] = (row["revision"], set(anchors))
    return checked


def validate_handoff(guides, evidence, anchor_inventory):
    """Return structural errors and support flags for decoded handoff entries.

    ``anchor_inventory`` maps each safe guide path to exactly ``revision`` and
    ``anchors``. The entry revision must match that reviewed inventory. Results
    have stable, human-readable categories and never fetch evidence references.
    """
    _entries(guides, "guides")
    _entries(evidence, "evidence")
    inventory = _validate_inventory(anchor_inventory)

    evidence_by_id = {}
    for row in evidence:
        _ok(type(row) is dict and row.keys() == stage_candidate.EVIDENCE_FIELDS, "evidence-fields")
        evidence_id = row["id"]
        _ok(stage_candidate.match(evidence_id, r"[a-z][a-z0-9-]{0,255}"), "evidence-id")
        _ok(evidence_id not in evidence_by_id, "duplicate-evidence-id")
        _ok(stage_candidate.match(row["issue"], ISSUE) and len(row["issue"]) <= MAX_TEXT, "evidence-issue")
        _ok(stage_candidate.revision_ok(row["revision"]), "evidence-revision")
        _ok(_text(row["environment"])
            and isinstance(row["level"], str) and row["level"] in stage_candidate.LEVELS
            and isinstance(row["result"], str) and row["result"] in {"pass", "fail", "blocked"},
            "evidence-result")
        _ok(stage_candidate.ref_ok(row["ref"]), "evidence-ref")
        stage_candidate.parse_date(row["date"], "evidence-date")
        evidence_by_id[evidence_id] = row

    seen_claims = set()
    flags = []
    errors = []
    for row in guides:
        _ok(type(row) is dict and GUIDE_FIELDS <= row.keys()
            and row.keys() <= GUIDE_FIELDS | OPTIONAL_GUIDE_FIELDS, "guide-fields")
        _ok(stage_candidate.match(row["issue"], ISSUE) and len(row["issue"]) <= MAX_TEXT, "guide-issue")
        path = row["path"]
        _ok(stage_candidate.path_ok(path), "guide-path")
        claim_id = row["claimId"]
        _ok(stage_candidate.match(claim_id, IDENTIFIER) and len(claim_id) <= MAX_TEXT, "claim-id")
        _ok(_text(row["ownerRole"]), "owner-role")
        _ok(isinstance(row["audience"], str) and row["audience"] in AUDIENCES, "audience")
        _ok(stage_candidate.revision_ok(row["revision"]), "guide-revision")
        status = row["claimStatus"]
        _ok(isinstance(status, str) and status in CLAIM_STATUSES, "claim-status")
        ids = row["evidenceIds"]
        _ok(type(ids) is list and len(ids) <= MAX_ENTRIES
            and all(stage_candidate.match(item, r"[a-z][a-z0-9-]{0,255}") for item in ids),
            "evidence-ids")
        _ok(len(ids) == len(set(ids)), "duplicate-evidence-reference")
        if status == "unresolved":
            _ok("followUpIssue" in row and stage_candidate.match(row["followUpIssue"], ISSUE)
                and len(row["followUpIssue"]) <= MAX_TEXT, "follow-up-issue")
        else:
            _ok("followUpIssue" not in row, "unexpected-follow-up-issue")

        _ok(path in inventory, "unreviewed-guide-path")
        reviewed_revision, anchors = inventory[path]
        _ok(row["revision"] == reviewed_revision, "stale-guide-revision")
        _ok(claim_id in anchors, "missing-guide-anchor")
        identity = (path, claim_id)
        _ok(identity not in seen_claims, "duplicate-claim")
        seen_claims.add(identity)

        linked = []
        for evidence_id in ids:
            _ok(evidence_id in evidence_by_id, "unresolved-evidence-id")
            linked.append(evidence_by_id[evidence_id])
        if status == "supported" and not any(item["result"] == "pass" for item in linked):
            flags.append(f"supported-without-passing-evidence:{path}#{claim_id}")

    return {"errors": errors, "flags": flags, "evidence_quality": "pending-human-assessment"}
