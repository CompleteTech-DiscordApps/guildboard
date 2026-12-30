"""Offline structural and synthetic command-result checks for empty-edge CI."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/empty-edge.yml"
GUIDE = ROOT / "docs/verification/empty-edge-lane.md"


class EmptyEdgeLaneTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def test_pull_request_and_main_push_route_all_relevant_paths(self):
        text = self.workflow
        self.assertIn("  pull_request:\n", text)
        self.assertRegex(text, r"(?s)  push:\n    branches: \[main\]")
        for path in (
            ".github/workflows/empty-edge.yml",
            "docs/verification/empty-edge-lane.md",
            "infra/godaddy/nginx/README.md",
            "infra/godaddy/nginx/empty-edge.conf.template",
            "tests/infra/test_nginx_empty_edge.py",
            "tests/verification/test_empty_edge_lane.py",
        ):
            self.assertEqual(text.count(f"      - '{path}'"), 2, path)

    def test_workflow_is_read_only_pinned_and_finite(self):
        self.assertIn("permissions:\n  contents: read", self.workflow)
        self.assertRegex(self.workflow, r"uses: actions/checkout@[0-9a-f]{40} # v")
        self.assertRegex(self.workflow, r"uses: actions/setup-python@[0-9a-f]{40} # v")
        self.assertRegex(self.workflow, r"timeout-minutes: [1-9][0-9]*")
        self.assertIn("persist-credentials: false", self.workflow)

    def test_runner_checks_prerequisites_and_only_runs_loopback_fixture(self):
        self.assertIn("for tool in nginx openssl; do", self.workflow)
        self.assertIn("Required runner prerequisite is missing", self.workflow)
        self.assertIn(
            "python -m unittest discover -s tests/infra -p test_nginx_empty_edge.py -v",
            self.workflow,
        )
        self.assertIn("Ran [1-9][0-9]* tests?", self.workflow)
        self.assertIn("temporary directory", self.guide)
        self.assertIn("loopback", self.guide.lower())
        for forbidden in ("apt-get", "deploy", "certbot", "/etc/nginx"):
            self.assertNotIn(forbidden, self.workflow.lower())

    def test_synthetic_prerequisite_discovery_and_test_failures_fail_closed(self):
        def lane_result(prerequisites, test_status, summary):
            if not all(prerequisites.get(name, False) for name in ("nginx", "openssl")):
                return 1
            if test_status:
                return test_status
            match = re.search(r"^Ran ([0-9]+) tests?", summary, re.MULTILINE)
            return 0 if match and int(match.group(1)) > 0 else 1

        present = {"nginx": True, "openssl": True}
        self.assertEqual(lane_result(present, 0, "Ran 6 tests in 1.0s"), 0)
        self.assertNotEqual(lane_result({"nginx": False, "openssl": True}, 0, "Ran 6 tests"), 0)
        self.assertNotEqual(lane_result({"nginx": True, "openssl": False}, 0, "Ran 6 tests"), 0)
        self.assertEqual(lane_result(present, 1, "Ran 6 tests"), 1)
        self.assertNotEqual(lane_result(present, 0, "Ran 0 tests"), 0)
        self.assertNotEqual(lane_result(present, 0, "no summary"), 0)


if __name__ == "__main__":
    unittest.main()
