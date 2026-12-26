"""Guard the ADR's transport handoffs until their runtime implementations exist."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ADR = ROOT / "docs/adr/0120-api-and-bot.md"
INDEX = ROOT / "docs/adr/README.md"


class Adr0120Handoffs(unittest.TestCase):
    def test_discord_input_is_extensible_but_owned_messages_are_closed(self):
        text = ADR.read_text(encoding="utf-8")
        ingress = text.split("5. Decode raw bytes", 1)[1].split("6. If `type", 1)[0]
        self.assertIn("reject duplicate JSON object member names", ingress)
        self.assertIn("strictly validate the Discord fields Guildboard uses", ingress)
        self.assertIn("Ignore additional Discord-owned fields at every nesting level", ingress)
        self.assertIn("reject malformed, duplicate or unsupported command options", ingress)
        self.assertIn("Every Guildboard-owned object schema sets `additionalProperties: false`", text)
        self.assertIn("closed Guildboard-produced", text)
        self.assertNotIn("closed interaction envelope schema", text)
        self.assertNotIn("Closed Discord HTTP interaction v1 ingress", text)

    def test_setup_permissions_are_independent_of_snowflake_width(self):
        lines = ADR.read_text(encoding="utf-8").splitlines()
        evidence = next(line for line in lines if line.startswith("| Discord Permissions (`D6`)"))
        self.assertIn("variable-length integers encoded as decimal strings", evidence)
        self.assertNotIn("64-bit", evidence)
        setup = next(line for line in lines if "signed `member.permissions`" in line)
        self.assertIn("`BigInt`", setup)
        self.assertIn("only the bits required by **ADR 0110**", setup)
        wire = next(line for line in lines if "Every Guildboard-owned object schema" in line)
        self.assertIn("unsigned 64-bit ASCII decimal strings", wire)
        self.assertIn("positive 64-bit ASCII decimal strings for Discord snowflakes", wire)

    def test_auth_first_message_is_in_every_handoff(self):
        text = ADR.read_text(encoding="utf-8")
        registry = next(line for line in text.splitlines() if "Every Guildboard-owned `/v1` parameter" in line)
        openapi = next(line for line in text.splitlines() if "x-guildboard-ws-messages" in line)
        contracts = next(line for line in text.splitlines() if "Strict closed JSON Schema objects" in line)
        for section in (registry, openapi, contracts):
            self.assertIn("`AuthV1`", section)
        self.assertIn("WebSocket first-message `AuthV1` token authenticator", text)
        self.assertIn("upgrade-authentication candidates", text)
        self.assertNotIn("WebSocket upgrade session authenticator", text)

    def test_adr_index_has_four_cells_per_decision(self):
        index = INDEX.read_text(encoding="utf-8")
        table = index.split("## ADR index", 1)[1].split("| --- | --- | --- | --- |", 1)[1]
        for row in table.strip().splitlines():
            with self.subTest(row=row):
                self.assertRegex(row, r"^\|(?:[^|]+\|){4}$")

    def test_adr_index_is_complete_and_ordered(self):
        index = INDEX.read_text(encoding="utf-8")
        # A merge can leave every row present but split the Markdown table.
        table = index.split("| Number | Title | Status | Issue |", 1)[1].strip().splitlines()
        entries = re.findall(r"^\| `(\d{4})` \| \[[^]]+\]\(([^)]+)\) \|", index, re.MULTILINE)
        expected_entries = sorted(
            (path.name.split("-", 1)[0], path.name)
            for path in INDEX.parent.glob("[0-9][0-9][0-9][0-9]-*.md")
        )
        rows = [line for line in index.splitlines() if line.startswith("| `") and "](" in line]
        self.assertEqual(table[1:1 + len(rows)], rows)
        self.assertEqual(entries, expected_entries)
        self.assertEqual(len(entries), len({number for number, _ in entries}))
        row = next(line for line in index.splitlines() if line.startswith("| `0120` |"))
        for item in ("0120-api-and-bot.md", "Accepted for this campaign once merged", "/issues/260", "/issues/261"):
            self.assertIn(item, row)

    def test_repository_rule_requires_auth_before_websocket_room_access(self):
        rules = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
        ws_rule = rules.split("## Collaboration, persistence and recovery review", 1)[1]
        ws_rule = " ".join(ws_rule.split("Server-sequence", 1)[0].split())
        for term in (
            "0120-api-and-bot.md", "Origin and subprotocol",
            "closed `AuthV1` first message", "4 KiB", "10 seconds",
            "session authentication and scoped board-read authorization",
            "before any room join, command dispatch or protected delivery", "every reconnect",
        ):
            self.assertIn(term, ws_rule)
        t8 = (ROOT / "docs/workstreams/T8.md").read_text(encoding="utf-8")
        self.assertIn("For runtime WebSocket authentication, follow ADR 0120", t8)
        self.assertIn("upgrade-authentication fixture", " ".join(t8.split()))
        decision = ADR.read_text(encoding="utf-8")
        self.assertIn("no room, command dispatch or protected data", decision)
        self.assertIn("On every reconnect, repeat the same authentication and scoped read checks", decision)


if __name__ == "__main__":
    unittest.main()
