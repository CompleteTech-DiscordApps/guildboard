"""Offline trigger, command-order and failure checks for shared unit CI."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/contracts-unit.yml"
EXPECTED_PATHS = {
    "packages/contracts/src/**",
    "packages/contracts/test/**",
    "packages/contracts/tsconfig.json",
    "packages/auth/src/**",
    "packages/auth/test/**",
    "packages/auth/tsconfig.json",
    "package-lock.json",
    "tsconfig.base.json",
    "tests/verification/test_contracts_unit_lane.py",
    ".github/workflows/contracts-unit.yml",
}
WORKSPACES = {"@guildboard/contracts", "@guildboard/auth"}


def event_paths(text, event):
    match = re.search(
        rf"(?ms)^  {re.escape(event)}:\n(?P<body>.*?)(?=^  [a-z_]+:|^permissions:)",
        text,
    )
    if match is None:
        raise AssertionError(f"missing {event} filter")
    paths = re.search(r"(?ms)^    paths:\n(?P<paths>(?:      - .*\n)+)", match["body"])
    if paths is None:
        raise AssertionError(f"missing {event} paths")
    return set(re.findall(r"^      - ['\"]?([^'\"\n]+)['\"]?\s*$", paths["paths"], re.M))


def run_commands(text):
    commands = re.findall(r"(?m)^        run: (.+)$", text)
    return commands


def make_npm_shim(directory):
    """Create a tiny offline workspace-command stand-in for failure-path tests."""
    shim = directory / "npm"
    shim.write_text(
        "#!/usr/bin/env python3\n"
        "import json, pathlib, sys\n"
        "args = sys.argv[1:]\n"
        "if len(args) < 3 or args[0] not in {'run', 'test'} or '--workspace' not in args:\n"
        "    sys.exit(2)\n"
        "workspace = args[args.index('--workspace') + 1]\n"
        "root = pathlib.Path.cwd()\n"
        "matches = [p for p in (root / 'packages').iterdir() if p.is_dir() and\n"
        "           json.loads((p / 'package.json').read_text()).get('name') == workspace]\n"
        "if len(matches) != 1:\n"
        "    sys.exit(2)\n"
        "package = matches[0]\n"
        "manifest = json.loads((package / 'package.json').read_text())\n"
        "if args[0] == 'run':\n"
        "    if args[1] != 'build' or manifest.get('scripts', {}).get('build') is None:\n"
        "        sys.exit(2)\n"
        "    config = json.loads((package / 'tsconfig.json').read_text())\n"
        "    shared = (package / config['extends']).resolve()\n"
        "    if not shared.is_file():\n"
        "        print('shared compiler configuration missing', file=sys.stderr)\n"
        "        sys.exit(1)\n"
        "    (package / 'dist').mkdir(exist_ok=True)\n"
        "    sys.exit(0)\n"
        "script = manifest.get('scripts', {}).get('test')\n"
        "if script is None:\n"
        "    print('missing test script', file=sys.stderr)\n"
        "    sys.exit(1)\n"
        "sys.exit(int(manifest.get('fixture_test_exit', 0)))\n",
        encoding="utf-8",
    )
    shim.chmod(0o755)
    return shim


class ContractsUnitWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_pull_request_and_main_push_filters_cover_both_workspaces(self):
        self.assertEqual(event_paths(self.text, "pull_request"), EXPECTED_PATHS)
        self.assertEqual(event_paths(self.text, "push"), EXPECTED_PATHS)
        self.assertRegex(self.text, r"(?m)^    branches: \[main\]$")

    def test_workflow_uses_pinned_read_only_bounded_node_24_steps(self):
        self.assertRegex(self.text, r"(?m)^permissions:\n  contents: read$")
        self.assertIn("persist-credentials: false", self.text)
        self.assertRegex(self.text, r"(?m)^    timeout-minutes: (?:[1-9]|10)$")
        self.assertIn("node-version: '24'", self.text)
        self.assertIn("npm ci --ignore-scripts", self.text)
        refs = re.findall(r"(?m)^      - uses: (\S+)", self.text)
        self.assertEqual(len(refs), 2)
        for ref in refs:
            self.assertRegex(ref, r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}")

    def test_each_matrix_command_runs_after_shared_declarations_and_propagates_failure(self):
        commands = run_commands(self.text)
        self.assertEqual(
            commands,
            [
                "npm run build --workspace @guildboard/contracts",
                "npm test --workspace ${{ matrix.workspace }}",
            ],
        )
        self.assertLess(
            self.text.index("npm ci --ignore-scripts"),
            self.text.index("npm run build --workspace @guildboard/contracts"),
        )
        self.assertIn("fail-fast: false", self.text)
        self.assertIn("@guildboard/contracts", self.text)
        self.assertIn("@guildboard/auth", self.text)

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            make_npm_shim(bin_dir)
            packages = root / "packages"
            shared = root / "tsconfig.base.json"
            shared.write_text("{}", encoding="utf-8")
            for name in WORKSPACES:
                package = packages / name.split("/")[-1]
                package.mkdir(parents=True)
                (package / "package.json").write_text(
                    json.dumps({"name": name, "scripts": {"build": "tsc", "test": "node test"}}),
                    encoding="utf-8",
                )
                (package / "tsconfig.json").write_text(
                    json.dumps({"extends": "../../tsconfig.base.json"}), encoding="utf-8"
                )

            env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}"}
            build = subprocess.run(
                ["npm", "run", "build", "--workspace", "@guildboard/contracts"],
                cwd=root,
                env=env,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(build.returncode, 0, build.stdout + build.stderr)

            auth_manifest = packages / "auth/package.json"
            auth_manifest.write_text(
                json.dumps({"name": "@guildboard/auth", "scripts": {"build": "tsc"}}),
                encoding="utf-8",
            )
            missing_test = subprocess.run(
                ["npm", "test", "--workspace", "@guildboard/auth"],
                cwd=root,
                env=env,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertNotEqual(missing_test.returncode, 0)
            self.assertIn("missing test script", missing_test.stderr)

            (root / "tsconfig.base.json").unlink()
            changed_compiler = subprocess.run(
                ["npm", "run", "build", "--workspace", "@guildboard/contracts"],
                cwd=root,
                env=env,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertNotEqual(changed_compiler.returncode, 0)
            self.assertIn("shared compiler configuration missing", changed_compiler.stderr)


if __name__ == "__main__":
    unittest.main()
