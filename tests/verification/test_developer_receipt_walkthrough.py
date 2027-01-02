"""Check the receipt walkthrough against the checkout without executing Markdown."""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-receipt-walkthrough.md"
SETUP = [
    "git rev-parse HEAD",
    "node --version",
    "npm --version",
    "python3 --version",
    "export npm_config_offline=true",
    "npm ls --offline --depth=0 typescript @types/node @guildboard/collaboration",
    "npm run build --workspace @guildboard/contracts",
    "npm run build --workspace @guildboard/auth",
    "npm run build --workspace @guildboard/collaboration",
]
CHECK = "python3 -I -B -m unittest discover -s tests/verification -p test_developer_receipt_walkthrough.py -v"
LOST_RESULT = "a lost post-commit result retries from committed fixture state without another revision"

# The same public result can correspond to different published states.
# Keep complete rows, including the barrier and the units of each counter.
CASES = {
    "tests/engineering/commit-visibility.test.mjs": (
        [
            "publication exposes a detached whole group at the two explicit barriers",
            "rollback discards staged changes without affecting either scoped reader",
            "a lost reply leaves the complete committed group observable",
            "disposing a writer at the pre-publication barrier fences its late callback",
        ],
        [
            ("Checkpoint", "Subject reader", "Other board", "Writer"),
            ("beforePublish", "empty", "42", "pending"),
            ("beforeReply", '1 and ["initial"]', "42", "pending"),
            ("rollback", "same.nested = [1]", "empty", "2 discarded"),
            ("reply lost", "1 and 2", "unobserved", "rejected"),
            ("dispose before publication", "empty", "unobserved", "WRITER_DISPOSED"),
        ],
    ),
    "tests/collaboration/sequencer-uncertain-return.test.mjs": (
        ["retry distinguishes pre-publication rejection from post-publication uncertainty"],
        [
            ("Attempt", "Result", "Commit calls", "Release calls", "Board", "Receipts"),
            ("before-publish", "unavailable", "1", "0", "4", "0"),
            ("retry before-publish", "accepted 5", "1", "1", "5", "1"),
            ("after-publish", "unavailable", "1", "0", "5", "1"),
            ("retry after-publish", "accepted 5", "0", "1", "5", "1"),
            ("digest-changed", "idempotency_conflict", "0", "1", "5", "1"),
        ],
    ),
    "tests/collaboration/policy-fence.test.mjs": (
        [
            "lockdown and generation changes before write authorization deny without effects",
            "commit survives a lost release, retries keep identity, and read denial cannot erase it",
        ],
        [
            ("Checkpoint", "Result", "Commits", "Board", "Elements", "Receipts"),
            ("writeBarrier resumed", "denied", "0", "0", "0", "0"),
            ("releaseBarrier entered", "pending", "1", "1", "1", "1"),
            ("release with read", "accepted 1", "1", "1", "1", "1"),
            ("retry with read", "accepted 1", "1", "1", "1", "1"),
            ("retry without read", "denied", "1", "1", "1", "1"),
        ],
    ),
    "tests/collaboration/shutdown-receipt-retry.test.mjs": (
        [LOST_RESULT],
        [
            ("Checkpoint", "Result", "Board", "Receipts", "Commits this attempt"),
            ("releaseResult throws", "unavailable", "1", "1", "1"),
            ("replacement retry", "accepted 1", "1", "1", "0"),
        ],
    ),
    "tests/collaboration/history-oracle.test.mjs": (
        [
            "serial history oracle ${schedule.id}",
            "the oracle rejects a lost intermediate commit even when the final scene matches",
        ],
        [
            ("Trace", "Board revisions recorded", "Final board", "b revision", "b deleted", "b value"),
            ("update then delete", "3, 4", "4", "3", "true", '""'),
            ("update removed", "4", "4", "3", "true", '""'),
        ],
    ),
}


def commands(text):
    return [block.splitlines() for block in re.findall(r"^```sh\n(.*?)^```$", text, re.M | re.S)]


def table(section):
    rows = [
        tuple(cell.strip().replace("`", "") for cell in line.split("|")[1:-1])
        for line in section.splitlines() if line.startswith("|") and line.endswith("|")
    ]
    if len(rows) >= 2 and all(re.fullmatch(r":?-{3,}:?", cell) for cell in rows[1]):
        del rows[1]
    return rows


class ReceiptWalkthroughTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def check_setup(self, text):
        self.assertIn("Node 24", text)
        self.assertIn("npm ci --offline --ignore-scripts --no-audit --no-fund", text)
        lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))["packages"]
        for name, label in (("typescript", "TypeScript"), ("@types/node", "Node types")):
            self.assertIn(label + " " + lock["node_modules/" + name]["version"], text)
        blocks = commands(text)
        self.assertEqual(len(blocks), len(CASES) + 2)
        self.assertEqual(blocks[0], SETUP)
        self.assertEqual(blocks[-1], [CHECK])

    def check_links(self, text):
        targets = re.findall(r"\]\(([^)\n]*)\)", text)
        self.assertTrue(targets)
        for target in targets:
            path = (GUIDE.parent / target).resolve()
            self.assertTrue(path.is_relative_to(ROOT) and path.is_file(), target)

    def check_cases(self, text):
        sections = re.findall(r"^## [0-9]+\. [^\n]+\n(.*?)(?=^## |\Z)", text, re.M | re.S)
        self.assertEqual(len(sections), len(CASES))
        for section, (suite, (names, observations)) in zip(sections, CASES.items(), strict=True):
            command = "node --test --test-concurrency=1"
            if names == [LOST_RESULT]:
                command += f" --test-name-pattern='^{LOST_RESULT}$'"
            self.assertEqual(commands(section), [[f"{command} {suite}"]])
            links = re.findall(r"\[`([^`\n]+)`\]\(([^)\n]+\.test\.mjs)\)", section)
            self.assertEqual(links, [(name, "../../" + suite) for name in names], suite)

            source = (ROOT / suite).read_text(encoding="utf-8")
            registered = re.findall(r'^\s*test\((["`])(.+?)\1,', source, re.M)
            for name in names:
                quote = "`" if "${" in name else '"'
                self.assertEqual(registered.count((quote, name)), 1, name)
            self.assertEqual(table(section), observations, suite)

    def test_offline_prerequisites_and_commands(self):
        self.check_setup(self.guide)

    def test_local_links(self):
        self.check_links(self.guide)

    def test_cases_match_registrations_and_observations(self):
        self.check_cases(self.guide)

    def test_swapped_publication_observations_fail(self):
        before = "| unavailable | 1 | 0 | 4 | 0 |"
        after = "| unavailable | 1 | 0 | 5 | 1 |"
        self.assertEqual(self.guide.count(before), 1)
        self.assertEqual(self.guide.count(after), 1)
        first, rest = self.guide.split(before)
        swapped = first + after + rest.replace(after, before)
        with self.assertRaises(AssertionError):
            self.check_cases(swapped)

    def test_broken_link_fails(self):
        broken = self.guide.replace("commit-visibility.mjs", "missing-visibility.mjs", 1)
        with self.assertRaisesRegex(AssertionError, "missing-visibility"):
            self.check_links(broken)

    def test_real_test_linked_to_wrong_suite_fails(self):
        wrong = self.guide.replace("../../tests/collaboration/policy-fence.test.mjs",
                                   "../../tests/collaboration/history-oracle.test.mjs", 1)
        self.check_links(wrong)
        with self.assertRaises(AssertionError):
            self.check_cases(wrong)

    def test_valid_name_from_another_case_fails(self):
        names, _ = CASES["tests/engineering/commit-visibility.test.mjs"]
        with self.assertRaises(AssertionError):
            self.check_cases(self.guide.replace(names[0], names[1], 1))

    def test_missing_prerequisites_fail(self):
        for step in SETUP + ["Node 24", "npm ci --offline"]:
            with self.subTest(step=step), self.assertRaises(AssertionError):
                self.check_setup(self.guide.replace(step, "", 1))


if __name__ == "__main__":
    unittest.main()
