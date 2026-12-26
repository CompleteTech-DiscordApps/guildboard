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

    def test_adr_index_is_complete_and_ordered(self):
        index = INDEX.read_text(encoding="utf-8")
        numbers = re.findall(r"^\| `(\d{4})` \|", index, re.MULTILINE)
        self.assertEqual(numbers, sorted(set(numbers)))
        row = next(line for line in index.splitlines() if line.startswith("| `0120` |"))
        for item in ("0120-api-and-bot.md", "Accepted for this campaign once merged", "/issues/260", "/issues/261"):
            self.assertIn(item, row)


if __name__ == "__main__":
    unittest.main()
