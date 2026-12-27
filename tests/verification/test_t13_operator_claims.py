"""Offline consistency checks for the operator guide's claim handoff."""

from collections import Counter
from copy import deepcopy
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE_PATH = "docs/godaddy-operations-guide.md"
REGISTER_PATH = "docs/evidence/GB-T13-02-01-T1-guide-claims.json"
GUIDE_REVISION = "1fbc8ae8fe9f0c8a2fdb6c347a781c402d824c76"
SCHEMA_CLAIM = "initial-schema-local"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate(guide, register, files):
    section = guide.split("## Claim status and evidence handoff\n", 1)[1].split("\n## ", 1)[0]
    lines = [line for line in section.splitlines() if line.startswith("| [")]
    rows = {}
    for line in lines:
        match = re.fullmatch(r"\| \[([a-z0-9-]+)\]\(#([a-z0-9-]+)\) \| `(\w+)`:.*? \| (.*?) \|", line)
        require(match is not None, "malformed claim row")
        label, target, status, followup = match.groups()
        require(label == target and label not in rows, "duplicate or mismatched claim row")
        rows[label] = (status, followup)
    require(bool(rows), "missing claim table")
    entries = register["guides"]
    ids = [entry["claimId"] for entry in entries]
    require(len(ids) == len(set(ids)), "duplicate register claim")
    require(set(rows) == set(ids), "claim row/register mismatch")
    anchors = Counter(re.findall(r'<a\s+id="([a-z0-9-]+)"\s*></a>', guide))
    for entry in entries:
        claim = entry["claimId"]
        status, followup = rows[claim]
        require(anchors[claim] == 1, "explicit anchor count: " + claim)
        require(entry["path"] == GUIDE_PATH, "guide path: " + claim)
        require(entry["audience"] == "operator", "operator audience: " + claim)
        require(entry["revision"] == GUIDE_REVISION, "guide revision: " + claim)
        require(entry["claimStatus"] == status, "status mismatch: " + claim)
        if status == "unresolved":
            require(entry.get("followUpIssue") == "GB-T13.02.01.V1" and
                    "GB-T13.02.01.V1" in followup and "#432" in followup,
                    "unresolved follow-up: " + claim)
        if claim != SCHEMA_CLAIM:
            require(status != "supported", "unsupported hosting promotion: " + claim)
    evidence = register["evidence"]
    evidence_ids = [item["id"] for item in evidence]
    require(len(evidence_ids) == len(set(evidence_ids)), "duplicate evidence")
    schema = next(entry for entry in entries if entry["claimId"] == SCHEMA_CLAIM)
    require(schema["claimStatus"] == "supported", "schema status")
    require(schema["evidenceIds"] == ["initial-schema-independent-local"], "schema evidence reference")
    matches = [item for item in evidence if item["id"] == schema["evidenceIds"][0]]
    require(len(matches) == 1, "missing schema evidence")
    record = matches[0]
    require(record["ref"] in files, "missing evidence file")
    report = files[record["ref"]]
    require(record["ref"] == "docs/evidence/GB-T5-02-01-V1-schema.md", "schema evidence path")
    require(record["issue"] == "GB-T5.02.01.V1" and record["level"] == "integration" and
            record["result"] == "pass", "schema evidence scope")
    source = re.search(r"- Commit `([0-9a-f]{40})`", report)
    date = re.search(r"On (\d{4}-\d{2}-\d{2}) UTC", report)
    engines = re.search(r"MySQL Community ([\w.]+) and MariaDB ([\w.-]*[\w])", report)
    require(source and record["revision"] == source.group(1), "experiment revision")
    require(record["revision"] != GUIDE_REVISION, "distinct revisions")
    require(date and record["date"] == date.group(1), "experiment date")
    require(engines and all(version in record["environment"] for version in engines.groups()), "database versions")
    schema_text = guide.split('<a id="initial-schema-local"></a>', 1)[1].split('\n<a id=', 1)[0]
    require(record["revision"] in schema_text and record["date"] in schema_text and
            all(version in schema_text for version in engines.groups()), "guide schema evidence")
    require("evidence/GB-T5-02-01-V1-schema.md" in schema_text, "guide schema link")


class OperatorClaimsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = (ROOT / GUIDE_PATH).read_text()
        cls.register = json.loads((ROOT / REGISTER_PATH).read_text())
        ref = cls.register["evidence"][0]["ref"]
        cls.files = {ref: (ROOT / ref).read_text()}

    def check(self, guide=None, register=None, files=None):
        validate(self.guide if guide is None else guide,
                 deepcopy(self.register) if register is None else register,
                 self.files if files is None else files)

    def test_checked_in_handoff(self):
        self.check()

    def test_orphan_row_and_register_entry(self):
        row = "| [orphan](#orphan) | `planned`: extra | owner |\n"
        with self.assertRaisesRegex(ValueError, "claim row/register mismatch"):
            self.check(guide=self.guide.replace("| [preflight-planned]", row + "| [preflight-planned]", 1))
        register = deepcopy(self.register)
        register["guides"].pop()
        with self.assertRaisesRegex(ValueError, "claim row/register mismatch"):
            self.check(register=register)

    def test_duplicate_anchor(self):
        with self.assertRaisesRegex(ValueError, "explicit anchor count: preflight-planned"):
            self.check(guide=self.guide + '\n<a id="preflight-planned"></a>\n')

    def test_wrong_revisions(self):
        register = deepcopy(self.register)
        register["guides"][0]["revision"] = register["evidence"][0]["revision"]
        with self.assertRaisesRegex(ValueError, "guide revision"):
            self.check(register=register)
        register = deepcopy(self.register)
        register["evidence"][0]["revision"] = GUIDE_REVISION
        with self.assertRaisesRegex(ValueError, "experiment revision"):
            self.check(register=register)

    def test_missing_evidence(self):
        with self.assertRaisesRegex(ValueError, "missing evidence file"):
            self.check(files={})
        register = deepcopy(self.register)
        register["evidence"] = []
        with self.assertRaisesRegex(ValueError, "missing schema evidence"):
            self.check(register=register)

    def test_planned_promotion_even_if_table_and_register_agree(self):
        register = deepcopy(self.register)
        next(entry for entry in register["guides"] if entry["claimId"] == "preflight-planned")["claimStatus"] = "supported"
        guide = self.guide.replace("`planned`: prerequisite", "`supported`: prerequisite", 1)
        with self.assertRaisesRegex(ValueError, "unsupported hosting promotion: preflight-planned"):
            self.check(guide=guide, register=register)

    def test_other_mismatches(self):
        for field, value, error in [("path", "docs/other.md", "guide path"),
                                    ("audience", "developer", "operator audience"),
                                    ("claimStatus", "planned", "status mismatch"),
                                    ("followUpIssue", "GB-T13.G2", "unresolved follow-up")]:
            with self.subTest(field=field):
                register = deepcopy(self.register)
                register["guides"][0][field] = value
                with self.assertRaisesRegex(ValueError, error):
                    self.check(register=register)
        for field, value, error in [("date", "2020-01-01", "experiment date"),
                                    ("environment", "MySQL Community 0 and MariaDB 0", "database versions")]:
            with self.subTest(field=field):
                register = deepcopy(self.register)
                register["evidence"][0][field] = value
                with self.assertRaisesRegex(ValueError, error):
                    self.check(register=register)


if __name__ == "__main__":
    unittest.main()
