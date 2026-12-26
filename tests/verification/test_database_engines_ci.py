"""Offline policy and zero-skip gate tests for the database-engines CI workflow.

Stdlib only; contacts no Docker daemon or SQL engine; runs under python3 -I.
"""
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import socket as socklib
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/database-engines.yml"
RUNNER_PATH = ROOT / "scripts/verification/run_t5_engine_tests.py"
SCHEMA_PATH = ROOT / "database/verify_initial_schema.py"


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


RUNNER = _load("run_t5_engine_tests", RUNNER_PATH)
SCHEMA = _load("verify_initial_schema", SCHEMA_PATH)

MYSQL_DIGEST_IMAGE = "mysql@sha256:6ea90827b1100f8f2ae306a539f86d2c264a26ed435a2a9f75551dd5c3aeb242"
MARIADB_DIGEST_IMAGE = "mariadb@sha256:1292844148b311e4ed4300022a996d39083f415a963e970cf47cad1b3b18e3a6"


class DatabaseEnginesWorkflowPolicyTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_triggers_cover_database_t5_tests_and_workflow_on_pr_and_main_push(self):
        self.assertRegex(self.text, r"(?m)^on:\s*$")
        self.assertRegex(self.text, r"(?m)^  pull_request:\s*$")
        self.assertRegex(self.text, r"(?m)^  push:\s*\n    branches:\s*\[main\]\s*$")
        for required_path in (
            "'database/**'",
            "'tests/verification/test_t5_*'",
            "'.github/workflows/database-engines.yml'",
        ):
            self.assertGreaterEqual(
                self.text.count(f"- {required_path}"),
                2,
                f"expected {required_path} under both pull_request and push paths",
            )

    def test_permissions_timeout_no_secrets_and_no_mysql_pwd(self):
        self.assertRegex(self.text, r"(?m)^permissions:\s*\n  contents:\s*read\s*$")
        self.assertNotIn("write", self.text)
        timeout_match = re.search(r"(?m)^\s+timeout-minutes:\s*(\d+)\s*$", self.text)
        self.assertIsNotNone(timeout_match)
        self.assertTrue(1 <= int(timeout_match.group(1)) <= 30)
        self.assertNotIn("secrets.", self.text)
        self.assertNotRegex(self.text, r"MYSQL_PWD\s*=")
        self.assertIn("unset MYSQL_PWD", self.text)
        self.assertIn("persist-credentials: false", self.text)

    def test_actions_pinned_by_commit_sha_and_images_pinned_by_digest(self):
        uses_lines = re.findall(r"(?m)^\s*-\s*uses:\s*(\S+)", self.text)
        self.assertGreaterEqual(len(uses_lines), 2)
        for target in uses_lines:
            self.assertRegex(target, r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}$")
        self.assertIn(f"image: {MYSQL_DIGEST_IMAGE}", self.text)
        self.assertIn(f"image: {MARIADB_DIGEST_IMAGE}", self.text)
        self.assertIn(f"version: '{SCHEMA.MYSQL}'", self.text)
        self.assertIn(f"version: '{SCHEMA.MARIADB}'", self.text)
        self.assertIn("scripts/verification/run_t5_engine_tests.py", self.text)

    def test_workflow_exports_the_pinned_mysql_binary_for_direct_execution(self):
        preparation = self.text.split("      - name: Prepare SQL client binary\n", 1)[1]
        preparation = preparation.split("\n      - name:", 1)[0]
        script = textwrap.dedent(preparation.split("        run: |\n", 1)[1])
        with tempfile.TemporaryDirectory() as temp:
            temp_dir = Path(temp)
            docker = temp_dir / "docker"
            docker.write_text(
                '#!/bin/bash\n'
                'set -eu\n'
                'case "$1" in\n'
                '  create) test "$*" = "create --pull=never --network=none $ENGINE_IMAGE"; echo fixture ;;\n'
                '  cp) test "$2" = "-L"; test "$3" = "fixture:/usr/bin/mysql"; cp /bin/true "$4" ;;\n'
                '  rm) test "$*" = "rm -f fixture"; touch "$RUNNER_TEMP/removed" ;;\n'
                '  *) exit 1 ;;\n'
                'esac\n',
                encoding="ascii",
            )
            docker.chmod(0o700)
            github_env = temp_dir / "github-env"
            proc = subprocess.run(
                ["bash", "-c", script],
                env={
                    "PATH": f"{temp}:/usr/bin:/bin",
                    "RUNNER_TEMP": temp,
                    "ENGINE": "mysql",
                    "ENGINE_IMAGE": MYSQL_DIGEST_IMAGE,
                    "GITHUB_ENV": str(github_env),
                },
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            client = temp_dir / "gb-sql-client" / "mysql"
            self.assertEqual(github_env.read_text(encoding="utf-8"), f"GB_CLIENT_BIN={client}\n")
            self.assertEqual(client.read_bytes(), Path("/bin/true").read_bytes())
            self.assertEqual(stat.S_IMODE(client.stat().st_mode), 0o700)
            self.assertTrue((temp_dir / "removed").is_file())


class ZeroSkipGateTests(unittest.TestCase):
    def test_real_t5_suites_fail_when_engine_env_is_absent_and_tests_skip(self):
        clean_env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("GB_SCHEMA_CLIENT", "GB_SCHEMA_SOCKET", "GB_SCHEMA_USER", "MYSQL_PWD")
        }
        proc = subprocess.run(
            [sys.executable, "-B", str(RUNNER_PATH), "--use-existing-fixture"],
            cwd=str(ROOT),
            env=clean_env,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("skipped", proc.stderr)
        self.assertIn("test_t5_initial_schema.py", proc.stderr)

    def test_execute_zero_skip_suite_outcomes(self):
        cases = (
            (
                "passing",
                "import unittest\nclass T(unittest.TestCase):\n def test_ok(self): self.assertEqual(1, 1)\n",
                True,
            ),
            (
                "class_skip",
                "import unittest\n@unittest.skip('no engine')\nclass T(unittest.TestCase):\n def test_s(self): pass\n",
                False,
            ),
            (
                "subtest_skip",
                "import unittest\nclass T(unittest.TestCase):\n def test_sub(self):\n"
                "  with self.subTest(i=1): self.skipTest('sub skip')\n",
                False,
            ),
            (
                "failure",
                "import unittest\nclass T(unittest.TestCase):\n def test_fail(self): self.fail('boom')\n",
                False,
            ),
            (
                "empty",
                "# no TestCase subclasses here\n",
                False,
            ),
        )
        for label, source, expected_ok in cases:
            with self.subTest(case=label), tempfile.TemporaryDirectory() as tmp:
                suite_dir = Path(tmp)
                (suite_dir / f"test_{label}.py").write_text(source, encoding="utf-8")
                buf = io.StringIO()
                ok, _ = RUNNER.execute_zero_skip_suite(suite_dir, f"test_{label}.py", stream=buf)
                self.assertIs(ok, expected_ok, buf.getvalue())


class ContainerFixtureLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve(strict=True)
        self.mysql_client = self.root / "mysql"
        shutil.copyfile("/bin/true", self.mysql_client)
        self.mysql_client.chmod(0o700)
        self.mariadb_client = self.root / "mariadb"
        shutil.copyfile("/bin/true", self.mariadb_client)
        self.mariadb_client.chmod(0o700)
        self.suite_dir = self.root / "suites"
        self.suite_dir.mkdir()
        (self.suite_dir / "test_synthetic.py").write_text(
            "import os, stat, unittest\n"
            "from pathlib import Path\n"
            "class SyntheticEngineCheck(unittest.TestCase):\n"
            "    def test_fixture_contract(self):\n"
            "        self.assertNotIn('MYSQL_PWD', os.environ)\n"
            "        client = Path(os.environ['GB_SCHEMA_CLIENT'])\n"
            "        sock = Path(os.environ['GB_SCHEMA_SOCKET'])\n"
            "        user = os.environ['GB_SCHEMA_USER']\n"
            "        self.assertTrue(client.is_absolute() and client.is_file())\n"
            "        self.assertTrue(sock.is_absolute() and sock.is_socket())\n"
            "        self.assertEqual(sock.resolve(strict=True), sock)\n"
            "        self.assertEqual(stat.S_IMODE(sock.parent.stat().st_mode), 0o700)\n"
            "        self.assertEqual(stat.S_IMODE((sock.parent / 'data').stat().st_mode), 0o700)\n"
            "        self.assertRegex(user, r'^gbfix_[0-9a-f]{16}$')\n",
            encoding="utf-8",
        )

    def test_rejects_mysql_pwd_unpinned_images_and_bad_clients_without_docker(self):
        with patch.dict(os.environ, {"MYSQL_PWD": "forbidden"}), patch.object(subprocess, "run") as run_mock:
            self.assertEqual(RUNNER.main(["--use-existing-fixture"]), 1)
            self.assertEqual(
                RUNNER.main(["--engine", "mysql", "--image", MYSQL_DIGEST_IMAGE, "--scratch", str(self.root)]),
                1,
            )
            run_mock.assert_not_called()

        bad_images = (
            ("mysql", "mysql:8.4.11"),
            ("mysql", "mysql@sha256:" + "A" * 64),
            ("mysql", "mysql@sha256:" + "a" * 63),
            ("mysql", MARIADB_DIGEST_IMAGE),
            ("mariadb", "mariadb:11.4.13"),
        )
        for engine, bad_image in bad_images:
            with self.subTest(engine=engine, image=bad_image), patch.object(subprocess, "run") as run_mock:
                with self.assertRaises(RUNNER.RunnerError):
                    RUNNER.run_container_fixture(engine, bad_image, self.root)
                run_mock.assert_not_called()

        with patch.object(subprocess, "run") as run_mock:
            with self.assertRaises(RUNNER.RunnerError):
                RUNNER.run_container_fixture("mariadb", MARIADB_DIGEST_IMAGE, self.root, explicit_client=self.mysql_client)
            run_mock.assert_not_called()

    def test_rejects_client_launchers_before_starting_the_fixture(self):
        for engine, image, client in (
            ("mysql", MYSQL_DIGEST_IMAGE, self.mysql_client),
            ("mariadb", MARIADB_DIGEST_IMAGE, self.mariadb_client),
        ):
            with self.subTest(engine=engine):
                client.write_text("#!/bin/sh\nexit 0\n", encoding="ascii")
                with patch.object(subprocess, "run", wraps=subprocess.run) as run_mock:
                    with self.assertRaisesRegex(RUNNER.RunnerError, "native Linux executable"):
                        RUNNER.run_container_fixture(engine, image, self.root, explicit_client=client)
                    run_mock.assert_not_called()

    def test_simulated_mysql_and_mariadb_lifecycle_enforces_isolation_and_cleans_up(self):
        real_run = subprocess.run
        for engine, image, client, version in (
            ("mysql", MYSQL_DIGEST_IMAGE, self.mysql_client, SCHEMA.MYSQL),
            ("mariadb", MARIADB_DIGEST_IMAGE, self.mariadb_client, SCHEMA.MARIADB),
        ):
            with self.subTest(engine=engine):
                docker_calls = []
                bound_sockets = []
                state = {"cid": "c" * 64, "label": None, "datadir": None, "socket": None, "removed": False}

                def fake_run(argv, *args, **kwargs):
                    cmd = list(argv)
                    if cmd[0] == sys.executable:
                        return real_run(cmd, *args, **kwargs)
                    if cmd[0] == str(client):
                        if "--version" in cmd:
                            return subprocess.CompletedProcess(cmd, 0, f"{engine} client\n", "")
                        if "--user=root" in cmd:
                            return subprocess.CompletedProcess(cmd, 1, "", "ERROR 3118: Account is locked\n")
                        return subprocess.CompletedProcess(
                            cmd, 0, f"{version}\t1\t{state['datadir']}\n", ""
                        )
                    self.assertEqual(cmd[0], "docker")
                    docker_calls.append(cmd)
                    sub = cmd[1]
                    if sub == "image" and cmd[2] == "inspect":
                        digest = image.split("@", 1)[1]
                        payload = [{"Id": "sha256:" + "d" * 64, "RepoDigests": [f"{engine}@{digest}"]}]
                        return subprocess.CompletedProcess(cmd, 0, json.dumps(payload), "")
                    if sub == "run" and "--entrypoint" in cmd and cmd[cmd.index("--entrypoint") + 1] == "cat":
                        return subprocess.CompletedProcess(cmd, 0, "root:x:0:0:root:/root:/bin/sh\n", "")
                    if sub == "run" and "--rm" in cmd:
                        self.assertIn("--network=none", cmd)
                        self.assertIn("--pull=never", cmd)
                        self.assertIn("--no-defaults", cmd)
                        for token in cmd:
                            if token.startswith("--datadir="):
                                datadir = Path(token.split("=", 1)[1])
                                # Simulate mysqld widening datadir mode to 0750 during init.
                                os.chmod(datadir, 0o750)
                        return subprocess.CompletedProcess(cmd, 0, "", "")
                    if sub == "run" and "--detach" in cmd:
                        self.assertIn("--network=none", cmd)
                        self.assertIn("--pull=never", cmd)
                        self.assertIn("--no-defaults", cmd)
                        self.assertIn("--skip-networking=1", cmd)
                        if engine == "mariadb":
                            self.assertIn("--skip-log-bin", cmd)
                        else:
                            self.assertIn("--mysqlx=0", cmd)
                        label_val = cmd[cmd.index("--label") + 1]
                        state["label"] = label_val.split("=", 1)[1]
                        for token in cmd:
                            if token.startswith("--datadir="):
                                state["datadir"] = token.split("=", 1)[1]
                            elif token.startswith("--socket="):
                                state["socket"] = token.split("=", 1)[1]
                            elif token.startswith("--init-file="):
                                init_text = Path(token.split("=", 1)[1]).read_text(encoding="ascii")
                                self.assertIn("ACCOUNT LOCK;", init_text)
                                self.assertIn("CREATE USER 'gbfix_", init_text)
                        srv = socklib.socket(socklib.AF_UNIX, socklib.SOCK_STREAM)
                        srv.bind(state["socket"])
                        bound_sockets.append(srv)
                        return subprocess.CompletedProcess(cmd, 0, state["cid"] + "\n", "")
                    if sub == "inspect":
                        return subprocess.CompletedProcess(cmd, 0, "true\n", "")
                    if sub == "ps":
                        out = "" if state["removed"] else state["cid"] + "\n"
                        return subprocess.CompletedProcess(cmd, 0, out, "")
                    if sub == "container" and cmd[2] == "inspect":
                        payload = [{"Config": {"Labels": {RUNNER.LABEL_KEY: state["label"]}}}]
                        return subprocess.CompletedProcess(cmd, 0, json.dumps(payload), "")
                    if sub == "rm":
                        state["removed"] = True
                        for srv in bound_sockets:
                            srv.close()
                        bound_sockets.clear()
                        return subprocess.CompletedProcess(cmd, 0, state["cid"] + "\n", "")
                    if sub == "logs":
                        return subprocess.CompletedProcess(cmd, 0, "", "")
                    raise AssertionError(f"unexpected docker command: {cmd}")

                clean_env = {k: v for k, v in os.environ.items() if k != "MYSQL_PWD"}
                with patch.dict(os.environ, clean_env, clear=True), patch.object(
                    subprocess, "run", side_effect=fake_run
                ):
                    RUNNER.run_container_fixture(
                        engine=engine,
                        image=image,
                        scratch=self.root,
                        explicit_client=client,
                        suite_dir=self.suite_dir,
                        patterns=("test_synthetic.py",),
                    )
                self.assertTrue(state["removed"])
                self.assertEqual(list(self.root.glob("gbt5-*")), [])

    def test_unlocked_root_or_label_mismatch_fails_closed(self):
        state = {"cid": "e" * 64, "label": None, "datadir": None, "socket": None}
        bound_sockets = []

        def fake_run(argv, *args, **kwargs):
            cmd = list(argv)
            if cmd[0] == str(self.mysql_client):
                if "--version" in cmd:
                    return subprocess.CompletedProcess(cmd, 0, "mysql client\n", "")
                # Simulate root@localhost erroneously remaining unlocked (returncode 0).
                return subprocess.CompletedProcess(cmd, 0, f"{SCHEMA.MYSQL}\t1\t{state['datadir']}\n", "")
            sub = cmd[1]
            if sub == "image":
                digest = MYSQL_DIGEST_IMAGE.split("@", 1)[1]
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([{"Id": "sha256:" + "f" * 64, "RepoDigests": [f"mysql@{digest}"]}]), ""
                )
            if sub == "run" and "--entrypoint" in cmd and cmd[cmd.index("--entrypoint") + 1] == "cat":
                return subprocess.CompletedProcess(cmd, 0, "root:x:0:0:root:/root:/bin/sh\n", "")
            if sub == "run" and "--rm" in cmd:
                return subprocess.CompletedProcess(cmd, 0, "", "")
            if sub == "run" and "--detach" in cmd:
                state["label"] = cmd[cmd.index("--label") + 1].split("=", 1)[1]
                for token in cmd:
                    if token.startswith("--datadir="):
                        state["datadir"] = token.split("=", 1)[1]
                    elif token.startswith("--socket="):
                        state["socket"] = token.split("=", 1)[1]
                srv = socklib.socket(socklib.AF_UNIX, socklib.SOCK_STREAM)
                srv.bind(state["socket"])
                bound_sockets.append(srv)
                return subprocess.CompletedProcess(cmd, 0, state["cid"] + "\n", "")
            if sub == "inspect":
                return subprocess.CompletedProcess(cmd, 0, "true\n", "")
            if sub == "logs":
                return subprocess.CompletedProcess(cmd, 0, "synthetic log\n", "")
            if sub == "ps":
                return subprocess.CompletedProcess(cmd, 0, state["cid"] + "\n", "")
            if sub == "container":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([{"Config": {"Labels": {RUNNER.LABEL_KEY: state["label"]}}}]), ""
                )
            if sub == "rm":
                for srv in bound_sockets:
                    srv.close()
                bound_sockets.clear()
                return subprocess.CompletedProcess(cmd, 0, state["cid"] + "\n", "")
            raise AssertionError(f"unexpected command: {cmd}")

        clean_env = {k: v for k, v in os.environ.items() if k != "MYSQL_PWD"}
        with patch.dict(os.environ, clean_env, clear=True), patch.object(
            subprocess, "run", side_effect=fake_run
        ):
            with self.assertRaisesRegex(RUNNER.RunnerError, "root@localhost remained usable"):
                RUNNER.run_container_fixture(
                    engine="mysql",
                    image=MYSQL_DIGEST_IMAGE,
                    scratch=self.root,
                    explicit_client=self.mysql_client,
                    suite_dir=self.suite_dir,
                    patterns=("test_synthetic.py",),
                )
        self.assertEqual(list(self.root.glob("gbt5-*")), [])


if __name__ == "__main__":
    unittest.main()
