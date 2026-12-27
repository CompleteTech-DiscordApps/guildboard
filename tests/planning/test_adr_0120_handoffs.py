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
        text = ADR.read_text(encoding="utf-8")
        lines = text.splitlines()
        evidence = next(line for line in lines if line.startswith("| Discord Permissions (`D6`)"))
        self.assertIn("variable-length integers encoded as decimal strings", evidence)
        self.assertNotIn("64-bit", evidence)
        setup = next(line for line in lines if line.startswith('  - Set `default_member_permissions: "0"`'))
        self.assertIn("`BigInt`", setup)
        self.assertIn("only the bits required by **ADR 0110**", setup)
        self.assertIn("server-side **ADR 0100** role definitions", setup)
        self.assertNotIn("signed `member.permissions`", text)
        self.assertNotIn("with one exception: for `/setup`", text)
        wire = next(line for line in lines if "Every Guildboard-owned object schema" in line)
        self.assertIn("unsigned 64-bit ASCII decimal strings", wire)
        self.assertIn("positive 64-bit ASCII decimal strings for Discord snowflakes", wire)

    def test_setup_uses_server_side_adr_0100_evidence_not_interaction_payload(self):
        text = ADR.read_text(encoding="utf-8")
        perms = text.split("- **Smallest possible installation permissions**:", 1)[1].split(
            "- **Command registration and rollback**:", 1
        )[0]
        for term in (
            "`member.permissions`",
            "`app_permissions`",
            "`data.resolved.roles`",
            "untrusted invocation hints with zero Guildboard authority",
            "no exception for `/setup`",
            "For `/setup` eligibility and target-role checks at admission and commit",
            "fresh, strict, compatible server-side **ADR 0100** guild evidence",
            "member roles, role definitions, guild owner, and durable removal/conflict fences",
            "within the `60 s` ceiling",
        ):
            self.assertIn(term, perms)
        service = text.split("- **One shared command service", 1)[1].split(
            "- **Guild-only HTTP mutations**:", 1
        )[0]
        self.assertIn("never trusting stale roles, permissions, or resolved role data", service)
        handoff = text.split("4. **`ADR 0110`", 1)[1].split("5. **`packages/collaboration`", 1)[0]
        self.assertIn("never from interaction `member.permissions` or `data.resolved.roles`", handoff)
        acceptance = text.split("Runtime acceptance also requires these focused cases:", 1)[1]
        self.assertIn("revoke that role or permission seconds later", acceptance)
        self.assertIn("delayed within the `300 s` window", acceptance)
        self.assertIn("deferred `/setup` job", acceptance)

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

    def test_resume_errors_cannot_settle_commands(self):
        text = ADR.read_text(encoding="utf-8")
        for marker in ("Every Guildboard-owned `/v1` parameter", "x-guildboard-ws-messages",
                       "Strict closed JSON Schema objects"):
            line = next(line for line in text.splitlines() if marker in line)
            self.assertIn("`ReconnectResumeV1`", line)
            self.assertIn("`ResumeErrorV1`", line)
        mapping = text.split("**Safe error mapping**", 1)[1].split("**Nginx API ingress**", 1)[0]
        for term in ("HTTP API errors and WebSocket command rejections only",
                     "`ResumeErrorV1` echoing the unique validated resume `requestId`",
                     "missing, invalid or repeated", "Silently drop", "close without a reply",
                     "never settle a command"):
            self.assertIn(term, mapping)
        self.assertNotIn("WebSocket error dispatch emit only", mapping)
        self.assertRegex(text, r"command pending.*bad resume cursor.*ResumeErrorV1.*command remains pending")

    def test_board_concealment_follows_authentication(self):
        realtime = (INDEX.parent / "0200-realtime-protocol-and-contracts.md").read_text(encoding="utf-8")
        case = realtime.split("`TC-T4-07`", 1)[1].split("\n", 1)[0]
        self.assertNotIn("upgrade denial", case)
        self.assertRegex(case, r"Reject.*invalid Origin or subprotocol.*before upgrade")
        self.assertRegex(case, r"foreign and nonexistent boards.*identical `101` upgrades.*valid `AuthV1`.*close.*`1008`.*no room join")

    def test_realtime_handoff_requires_auth_before_resume(self):
        realtime = (INDEX.parent / "0200-realtime-protocol-and-contracts.md").read_text(encoding="utf-8")
        binding = realtime.split("**Session and room binding**", 1)[1].split("**Pre-parse", 1)[0]
        for term in ("0120-api-and-bot.md", "Origin", "every reconnect", "10 seconds",
                     "4 KiB", "fragments", "1008", "1009", "scoped read authority"):
            self.assertIn(term, binding)
        self.assertLess(binding.index("`AuthV1`"), binding.index("binds the socket"))
        self.assertNotIn("upgrade-time", realtime)
        self.assertNotIn("At upgrade, the server resolves", realtime)
        resume = next(line for line in realtime.splitlines() if line.startswith("| Client -> Server | `ReconnectResumeV1`"))
        self.assertIn("after `AuthV1`", resume)
        self.assertIn("only after binding", resume)
        workstream = (ROOT / "docs/workstreams/T4.md").read_text(encoding="utf-8")
        self.assertIn("`AuthV1` first message", workstream)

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
