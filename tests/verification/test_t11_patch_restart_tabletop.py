"""Paper-only patch and TLS decisions; no host or network actions."""

import re
import unittest
from copy import deepcopy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/runbooks/patch-restart-tabletop.md"

# The records model observations, not completed operations.
PRE = {"approval": True, "compatibility": True, "console": True,
       "recovery_point": True, "rollback_or_repair": True}
POST = {"drained": True, "mounts": True, "sql": True, "readiness": True,
        "receipts": True, "alerts": True}
TLS = {"config_valid": True, "reload": True, "external_tls": True,
       "mapped_wss_reconnect": True}


def decision(pre, post, tls):
    """Missing or failed prerequisite holds the corresponding simulated gate."""
    if not all(pre.get(k) is True for k in PRE):
        return "hold restart"
    if not all(post.get(k) is True for k in POST):
        return "hold traffic"
    if not all(tls.get(k) is True for k in TLS):
        return "hold cutover"
    return "eligible for decision to reopen"


class PatchRestartTabletopTest(unittest.TestCase):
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
                    slugs = [re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-") for h in headings]
                    self.assertTrue(anchor in slugs or f'id="{anchor}"' in text)

    def test_all_observations_allow_only_a_decision(self):
        self.assertEqual(decision(PRE, POST, TLS), "eligible for decision to reopen")

    def test_recovery_prerequisites_are_independent(self):
        for key in PRE:
            for missing in (None, False):
                pre = deepcopy(PRE)
                if missing is None:
                    del pre[key]
                else:
                    pre[key] = missing
                with self.subTest(key=key, missing=missing):
                    self.assertEqual(decision(pre, POST, TLS), "hold restart")

    def test_restart_checks_and_drain_cannot_be_skipped(self):
        for key in POST:
            for value in (None, False):
                post = deepcopy(POST)
                if value is None:
                    del post[key]
                else:
                    post[key] = value
                with self.subTest(key=key, value=value):
                    self.assertEqual(decision(PRE, post, TLS), "hold traffic")

    def test_failed_reload_and_https_without_wss_hold_cutover(self):
        for key in TLS:
            for value in (None, False):
                tls = deepcopy(TLS)
                if value is None:
                    del tls[key]
                else:
                    tls[key] = value
                with self.subTest(key=key, value=value):
                    self.assertEqual(decision(PRE, POST, tls), "hold cutover")

    def test_premature_reopening_is_a_failure(self):
        cases = [(dict(PRE, console=False), POST, TLS),
                 (dict(PRE, rollback_or_repair=False), POST, TLS),
                 (PRE, dict(POST, receipts=False), TLS),
                 (PRE, POST, dict(TLS, reload=False)),
                 (PRE, POST, dict(TLS, mapped_wss_reconnect=False))]
        for pre, post, tls in cases:
            with self.subTest(pre=pre, post=post, tls=tls):
                self.assertNotEqual(decision(pre, post, tls), "eligible for decision to reopen")


if __name__ == "__main__":
    unittest.main()
