"""Check the guide's claims against the named offline cases, without running Markdown."""

from pathlib import Path
import re
import runpy
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-bot-intake-evidence.md"
INTAKE = "apps/bot/test/intake.test.mjs"
PRESENTATION = "research-fixtures/t8-command-presentation/test_concealed_replies.py"
LIFECYCLE = "../research/guildboard-command-registration-lifecycle.md"

# The first delivery and the retry are two observations in one test.
NODE_CASES = {
    "ping": "verified raw PING and extensible fields",
    "request": "reject signature, headers, method, size and timestamps",
    "envelope": "reject malformed JSON, duplicate escaped members, invalid UTF-8 and wrong envelope",
    "command": "all commands and redeliveries fail closed without any write or dispatch",
    "failure": "stream and clock failures are safe",
    "duplicates": "concurrent duplicate commands cannot be admitted",
}
REPLY_CASE = "test_missing_foreign_and_unreadable_have_identical_serialized_presentation"

# One independent expectation per example, including the source reference.
EXPECTED = (
    ("[Verified PING][ping]", '200 with `{"type":1}`', "Synthetic PONG only"),
    ("[Changed body][request]", "401", "Signature check rejected the change"),
    ("[Wrong application][envelope]", "400", "Envelope rejected"),
    ("[First `/lock`][command]", "503", "No command admission"),
    ("[Redelivery][command]", "503 again", "Same request refused twice"),
    ("[Concurrent duplicates][duplicates]", "20 of 20 returned 503", "Zero admissions in this run"),
    ("[Broken stream or clock][failure]", "503", "Intake failed closed"),
    ("[Concealed replies][reply]", "Identical type 4 JSON", "Rendered only"),
    ("[`SYN-D-AFTER`][lifecycle]", "Same `ID-D-BOARD`", "Hypothetical guild readback"),
    ("[`SYN-G-AFTER`][lifecycle]", "Same `ID-G-BOARD`, handler 2", "Hypothetical global readback"),
)


class BotIntakeEvidenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def assert_claim_table(self, guide):
        heading = "## Example claim table\n"
        self.assertEqual(guide.count(heading), 1)
        section = guide.split(heading)[1].split("\n## ", 1)[0]
        rows = []
        for line in section.strip().splitlines():
            self.assertTrue(line.startswith("|") and line.endswith("|"), line)
            rows.append(tuple(cell.strip() for cell in line[1:-1].split("|")))
        self.assertEqual(rows[:2], [
            ("Case", "Result or example", "Supported claim"),
            ("---", "---", "---"),
        ])
        self.assertCountEqual(rows[2:], EXPECTED)

    def assert_reference(self, ref, target):
        prefix = f"[{ref}]: "
        matches = [line for line in self.guide.splitlines() if line.startswith(prefix)]
        self.assertEqual(matches, [prefix + target])

    def test_claims_match_named_cases(self):
        self.assert_claim_table(self.guide)

    def test_intake_references_name_real_tests(self):
        source = (ROOT / INTAKE).read_text(encoding="utf-8")
        names = re.findall(r'^test\("([^"]+)"', source, re.MULTILINE)
        for ref, name in NODE_CASES.items():
            with self.subTest(ref=ref):
                self.assertEqual(names.count(name), 1)
                self.assert_reference(ref, f'../../{INTAKE} "{name}"')

    def test_presentation_case_renders_one_inert_reply(self):
        self.assert_reference("reply", f'../../{PRESENTATION} "{REPLY_CASE}"')
        fixture = runpy.run_path(str(ROOT / PRESENTATION))
        fixture["ConcealedReplyTest"](REPLY_CASE).debug()
        replies = []
        for outcome in ("missing", "foreign", "unreadable"):
            reply = fixture["format_concealed_reply"](outcome, "/lock", outcome)
            self.assertEqual(reply["type"], 4)
            self.assertEqual(reply["data"]["flags"], 64)
            self.assertEqual(reply["data"]["allowed_mentions"], {"parse": []})
            replies.append(fixture["serialize_reply"](reply))
        self.assertEqual(len(set(replies)), 1)

    def test_readbacks_are_hypothetical_in_the_source(self):
        self.assert_reference("lifecycle", f"{LIFECYCLE}#synthetic-retained-evidence-set")
        lifecycle = (GUIDE.parent / LIFECYCLE).read_text(encoding="utf-8")
        self.assertIn("## Synthetic retained evidence set", lifecycle)
        for scope, label in (("development-guild", "SYN-D-AFTER"), ("global", "SYN-G-AFTER")):
            with self.subTest(scope=scope):
                self.assertIn(f"| `{label}` | Hypothetical {scope} readback", lifecycle)
        board = next(line for line in lifecycle.splitlines() if line.startswith("| `/board` |"))
        self.assertIn("`ID-D-BOARD`", board)
        self.assertIn("`ID-G-BOARD`", board)
        self.assertEqual(board.count("→ same ID"), 2)
        self.assertIn("`DISCORD_LAUNCH_ACTIVITY` (handler `2`) → unchanged", lifecycle)

    def test_reject_promoted_claims_and_wrong_results(self):
        for original, replacement in (
            ("Synthetic PONG only", "Commands ready"),
            ("Hypothetical guild readback", "Real guild registration verified"),
            ("Hypothetical global readback", "Real global readback"),
            ("Rendered only", "Delivered to Discord"),
            ("No command admission", "Command executed"),
            ("Same request refused twice", "Durable replay protection"),
            ("20 of 20 returned 503", "19 returned 503 and one succeeded"),
            ("[Redelivery][command]", "[Redelivery][ping]"),
        ):
            with self.subTest(replacement=replacement):
                self.assertEqual(self.guide.count(original), 1)
                changed = self.guide.replace(original, replacement)
                with self.assertRaises(AssertionError):
                    self.assert_claim_table(changed)

    def test_reject_missing_and_duplicate_cases(self):
        row = next(line for line in self.guide.splitlines() if line.startswith("| [Redelivery]"))
        for copies in (0, 2):
            with self.subTest(copies=copies), self.assertRaises(AssertionError):
                self.assert_claim_table(self.guide.replace(row, "\n".join([row] * copies)))


if __name__ == "__main__":
    unittest.main()
