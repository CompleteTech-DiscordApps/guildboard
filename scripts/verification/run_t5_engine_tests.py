#!/usr/bin/env python3
"""Run the T5 SQL engine verification suites with a strict zero-skip gate.

In container mode (--engine and --image), initializes an isolated disposable
MySQL 8.4.11 or MariaDB 11.4.13-MariaDB-ubu2404 daemon inside a digest-pinned
container with --network=none, skip_networking=1, effective-UID mode-0700
socket and data directories, and a throwaway passwordless localhost fixture
account (with root@localhost locked), then executes test_t5_initial_schema.py
and test_t5_operation_transaction.py with GB_SCHEMA_CLIENT, GB_SCHEMA_SOCKET
and GB_SCHEMA_USER. Any failed, errored or skipped test fails the run.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_TOOL = ROOT / "database/verify_initial_schema.py"
VERIFICATION_DIR = ROOT / "tests/verification"
ENGINE_SUITES = ("test_t5_initial_schema.py", "test_t5_operation_transaction.py")
NODE_ENGINE_SUITE = ROOT / "database/dist/test/engine/migration_engine.js"
FIXTURE_ENV = ("GB_SCHEMA_CLIENT", "GB_SCHEMA_SOCKET", "GB_SCHEMA_USER")
LABEL_KEY = "tech.complete.guildboard.t5.ci"
MAX_UNIX_SOCKET_BYTES = 104
_DOCKER_COMMAND_ERRORS = (OSError, subprocess.SubprocessError, UnicodeError)


def _load_schema_module():
    spec = importlib.util.spec_from_file_location("gb_verify_initial_schema", SCHEMA_TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SCHEMA = _load_schema_module()
EXPECTED_VERSIONS = {
    "mysql": SCHEMA.MYSQL,
    "mariadb": SCHEMA.MARIADB,
}
EXPECTED_CLIENTS = {
    "mysql": "mysql",
    "mariadb": "mariadb",
}


class RunnerError(RuntimeError):
    """Fail-closed runner or preflight error."""


def validate_pinned_image(engine: str, image: str) -> str:
    if engine not in EXPECTED_VERSIONS:
        raise RunnerError(f"unsupported engine: {engine!r}")
    if not isinstance(image, str) or not re.fullmatch(
        rf"{engine}(?::[0-9A-Za-z._-]+)?@sha256:[0-9a-f]{{64}}", image
    ):
        raise RunnerError(
            f"image for {engine} must be pinned by lowercase sha256 digest ({engine}@sha256:<64 hex>)"
        )
    return image.split("@", 1)[1]


def validate_client_binary(engine: str, client: Path) -> Path:
    expected_name = EXPECTED_CLIENTS[engine]
    if (
        not isinstance(client, Path)
        or not client.is_absolute()
        or client.name != expected_name
        or not client.is_file()
        or not os.access(client, os.X_OK)
    ):
        raise RunnerError(f"client must be an executable absolute path named {expected_name!r}")
    # The interrupted ALTER test sends SIGKILL to the process it starts.
    # Reject script launchers, which can leave the SQL client running.
    with client.open("rb") as executable:
        if executable.read(4) != b"\x7fELF":
            raise RunnerError(f"{expected_name} client must be a native Linux executable")
    probe_args = [str(client), "--no-defaults"]
    if expected_name == "mysql":
        probe_args.append("--no-login-paths")
    probe_args.append("--version")
    probe = subprocess.run(probe_args, env={}, capture_output=True, text=True, timeout=10)
    if probe.returncode != 0:
        raise RunnerError(f"{expected_name} client failed --version preflight")
    return client


def execute_zero_skip_suite(start_dir: Path, pattern: str, stream=None) -> tuple[bool, unittest.TestResult]:
    out = sys.stderr if stream is None else stream
    loader = unittest.TestLoader()
    suite = loader.discover(start_dir=str(start_dir), pattern=pattern)
    runner = unittest.TextTestRunner(stream=out, verbosity=2)
    result = runner.run(suite)
    loader_errors = getattr(loader, "errors", [])
    print(
        f"suite={pattern} ran={result.testsRun} skipped={len(result.skipped)} "
        f"failures={len(result.failures)} errors={len(result.errors)}",
        file=out,
        flush=True,
    )
    if loader_errors:
        print(f"FAIL: {pattern} had loader errors", file=out, flush=True)
        return False, result
    if result.testsRun == 0:
        print(f"FAIL: {pattern} discovered zero tests", file=out, flush=True)
        return False, result
    if result.skipped:
        skipped_ids = ", ".join(test.id() for test, _ in result.skipped)
        print(
            f"FAIL: {pattern} skipped {len(result.skipped)} test(s) ({skipped_ids}); "
            "skipped engine tests do not prove engine execution",
            file=out,
            flush=True,
        )
        return False, result
    if result.expectedFailures:
        print(f"FAIL: {pattern} recorded expectedFailure outcomes", file=out, flush=True)
        return False, result
    if not result.wasSuccessful():
        print(f"FAIL: {pattern} did not pass", file=out, flush=True)
        return False, result
    return True, result


def run_suites_in_subprocesses(
    start_dir: Path, patterns: tuple[str, ...], env: dict[str, str]
) -> None:
    if "MYSQL_PWD" in env:
        raise RunnerError("MYSQL_PWD must not be set")
    script = Path(__file__).resolve()
    for pattern in patterns:
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                str(script),
                "--run-suite-only",
                "--suite-dir",
                str(start_dir),
                "--pattern",
                pattern,
            ],
            cwd=str(ROOT),
            env=env,
            timeout=300,
        )
        if proc.returncode != 0:
            raise RunnerError(f"verification suite {pattern} failed or skipped tests (exit {proc.returncode})")


def _docker(*args: str, timeout: int = 120, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["docker", *args],
        text=True,
        encoding="utf-8",
        capture_output=True,
        timeout=timeout,
        check=check,
    )


def _ensure_pinned_image(engine: str, image: str, expected_digest: str) -> None:
    inspected = _docker("image", "inspect", image, check=False)
    if inspected.returncode != 0:
        _docker("pull", "--quiet", image, timeout=300)
        inspected = _docker("image", "inspect", image)
    records = json.loads(inspected.stdout)
    if not records or not isinstance(records, list):
        raise RunnerError("docker image inspect returned no records")
    digests = records[0].get("RepoDigests") or []
    suffix = f"{engine}@{expected_digest}"
    if not any(entry == suffix or entry.endswith("/" + suffix) for entry in digests):
        raise RunnerError(f"local image digest mismatch for {image}: {digests!r}")


def _prepare_passwd_file(image: str, label: str, work_dir: Path, uid: int, gid: int) -> Path:
    raw = _docker(
        "run", "--rm", "--label", label, "--pull=never", "--network=none", "--entrypoint", "cat",
        image, "/etc/passwd",
        timeout=30,
    ).stdout
    has_uid = False
    for line in raw.splitlines():
        fields = line.split(":")
        if len(fields) >= 4 and fields[2] == str(uid):
            has_uid = True
            break
    if not has_uid:
        if raw and not raw.endswith("\n"):
            raw += "\n"
        raw += f"gbfixture:x:{uid}:{gid}:Guildboard SQL fixture:{work_dir}:/bin/false\n"
    passwd_path = work_dir / "passwd"
    passwd_path.write_text(raw, encoding="utf-8")
    os.chmod(passwd_path, 0o644)
    return passwd_path


def _resolve_or_extract_client(
    engine: str, image: str, label: str, work_dir: Path, explicit: Path | None
) -> Path:
    if explicit is not None:
        return validate_client_binary(engine, explicit)
    expected_name = EXPECTED_CLIENTS[engine]
    client_dir = work_dir / "bin"
    target = client_dir / expected_name
    if engine == "mariadb":
        # Label before creation so fixture teardown can also clean up after a create timeout.
        created = _docker(
            "create", "--label", label, "--pull=never", "--network=none", image, timeout=30, check=False,
        )
        if created.returncode == 0:
            cid = created.stdout.strip()
            copied = _docker("cp", f"{cid}:/usr/bin/mariadb", str(target), timeout=30, check=False)
            if copied.returncode == 0 and target.is_file():
                os.chmod(target, 0o700)
                try:
                    return validate_client_binary(engine, target)
                except RunnerError:
                    target.unlink(missing_ok=True)
    found = shutil.which(expected_name)
    if not found:
        raise RunnerError(f"could not find required {expected_name!r} client binary")
    shutil.copyfile(Path(found).resolve(strict=True), target)
    os.chmod(target, 0o700)
    return validate_client_binary(engine, target)


def _client_argv(client: Path, socket_path: Path, user: str) -> list[str]:
    argv = [str(client), "--no-defaults"]
    if client.name == "mysql":
        argv.append("--no-login-paths")
    argv.extend([
        "--protocol=socket",
        f"--socket={socket_path}",
        f"--user={user}",
        "--connect-timeout=3",
        "--batch",
        "--skip-column-names",
        "--unbuffered",
        "--skip-reconnect",
        "--binary-mode",
    ])
    return argv


def _remove_owned_containers(token: str) -> list[str]:
    errors = []
    listed = _docker(
        "ps", "--all", "--no-trunc", "--filter", f"label={LABEL_KEY}={token}", "--format", "{{.ID}}",
        timeout=30, check=False,
    )
    if listed.returncode != 0:
        return [f"failed to list owned containers: {listed.stderr.strip()}"]
    for cid in [line.strip() for line in listed.stdout.splitlines() if line.strip()]:
        try:
            inspected = _docker("container", "inspect", cid, timeout=30, check=False)
        except _DOCKER_COMMAND_ERRORS as exc:
            errors.append(f"failed to inspect container {cid[:12]}: {exc}")
            continue
        if inspected.returncode != 0:
            errors.append(f"failed to inspect container {cid[:12]}")
            continue
        try:
            labels = json.loads(inspected.stdout)[0]["Config"]["Labels"] or {}
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            errors.append(f"malformed inspect output for {cid[:12]}: {exc}")
            continue
        if not isinstance(labels, dict) or labels.get(LABEL_KEY) != token:
            errors.append(f"refusing removal of container without matching ownership label: {cid[:12]}")
            continue
        try:
            removed = _docker("rm", "--force", "--volumes", cid, timeout=30, check=False)
        except _DOCKER_COMMAND_ERRORS as exc:
            errors.append(f"failed to remove container {cid[:12]}: {exc}")
            continue
        if removed.returncode != 0:
            errors.append(f"failed to remove container {cid[:12]}: {removed.stderr.strip()}")
    return errors


NODE_ENGINE_CASES = (
    "clean 0001 -> 0002 upgrade, startup admission, and 0002 schema constraints on live engine",
    "interrupted 0002 step retry, concurrent owner lock, and catalog drift fence on live engine",
    "nonempty v1 upgrade preserves receipts assets and outbox dispositions",
)


def run_node_zero_skip_suite(suite_path: Path, env: dict[str, str], node_bin: str = "node") -> None:
    if "MYSQL_PWD" in env:
        raise RunnerError("MYSQL_PWD must not be set")
    if not suite_path.is_file():
        raise RunnerError(f"missing compiled Node engine suite: {suite_path}")
    proc = subprocess.run(
        [
            node_bin,
            "--test",
            "--test-concurrency=1",
            "--test-reporter=tap",
            str(suite_path),
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
    )
    if proc.stdout:
        sys.stderr.write(proc.stdout)
    if proc.stderr:
        sys.stderr.write(proc.stderr)
    sys.stderr.flush()
    if proc.returncode != 0:
        raise RunnerError(f"Node engine suite {suite_path.name} failed (exit {proc.returncode})")
    # Node emits a passing file result even when it discovers no test cases.
    passed = []
    for line in proc.stdout.splitlines():
        result = re.fullmatch(r"\s*(not ok|ok) \d+ - (.+)", line)
        if not result:
            continue
        if result[1] != "ok" or re.search(r"#\s*(?:SKIP|TODO)\b", result[2], re.I):
            raise RunnerError("Node engine test failed, skipped or marked TODO")
        passed.append(result[2])
    if sorted(passed) != sorted(NODE_ENGINE_CASES):
        raise RunnerError("Node engine suite did not execute exactly the expected cases")
    for field, count in (("tests", len(passed)), ("pass", len(passed)), ("fail", 0),
                         ("cancelled", 0), ("skipped", 0), ("todo", 0)):
        if re.findall(rf"^# {field} (\d+)$", proc.stdout, re.M) != [str(count)]:
            raise RunnerError(f"Node engine suite has missing or unexpected {field} count")


def run_container_fixture(
    engine: str,
    image: str,
    scratch: Path,
    explicit_client: Path | None = None,
    suite_dir: Path = VERIFICATION_DIR,
    patterns: tuple[str, ...] = ENGINE_SUITES,
    node_suite: Path | None = None,
) -> None:
    if "MYSQL_PWD" in os.environ:
        raise RunnerError("MYSQL_PWD must not be set")
    expected_digest = validate_pinned_image(engine, image)
    if not scratch.is_dir():
        raise RunnerError("scratch directory does not exist")
    resolved_scratch = scratch.resolve(strict=True)
    if explicit_client is not None:
        validate_client_binary(engine, explicit_client)

    uid, gid = os.geteuid(), os.getegid()
    token = secrets.token_hex(8)
    label = f"{LABEL_KEY}={token}"
    container_name = f"guildboard-t5-{engine}-{token}"
    fixture_user = f"gbfix_{secrets.token_hex(8)}"

    base_dir = Path(tempfile.mkdtemp(prefix=f"gbt5-{engine}-", dir=resolved_scratch))
    container_id = None
    fixture_error = None
    try:
        os.chmod(base_dir, 0o700)
        fixture_root = base_dir / "f"
        fixture_data = fixture_root / "data"
        socket_path = fixture_root / "s.sock"
        work_dir = base_dir / "w"
        tmp_dir = work_dir / "tmp"
        files_dir = work_dir / "files"
        bin_dir = work_dir / "bin"
        for directory in (fixture_root, fixture_data, work_dir, tmp_dir, files_dir, bin_dir):
            directory.mkdir(mode=0o700)
            os.chmod(directory, 0o700)

        if len(str(socket_path).encode("utf-8")) >= MAX_UNIX_SOCKET_BYTES:
            raise RunnerError(f"Unix socket path exceeds {MAX_UNIX_SOCKET_BYTES} bytes: {socket_path}")
        if fixture_root.resolve(strict=True) != fixture_root or fixture_data.resolve(strict=True) != fixture_data:
            raise RunnerError("fixture paths are not canonical")

        _ensure_pinned_image(engine, image, expected_digest)
        passwd_file = _prepare_passwd_file(image, label, work_dir, uid, gid)
        client_path = _resolve_or_extract_client(engine, image, label, work_dir, explicit_client)

        init_sql = work_dir / "init.sql"
        init_sql.write_text(
            f"CREATE USER '{fixture_user}'@'localhost';\n"
            f"GRANT ALL PRIVILEGES ON *.* TO '{fixture_user}'@'localhost' WITH GRANT OPTION;\n"
            "ALTER USER 'root'@'localhost' ACCOUNT LOCK;\n",
            encoding="ascii",
        )
        os.chmod(init_sql, 0o600)

        common_flags = [
            "--pull=never",
            "--network=none",
            "--memory=1g",
            "--pids-limit=256",
            "--user",
            f"{uid}:{gid}",
            "--env",
            f"TMPDIR={tmp_dir}",
            "--env",
            "LC_ALL=C",
            "--mount",
            f"type=bind,src={passwd_file},dst=/etc/passwd,readonly",
            "--mount",
            f"type=bind,src={fixture_root},dst={fixture_root}",
            "--mount",
            f"type=bind,src={work_dir},dst={work_dir}",
        ]

        if engine == "mysql":
            init_cmd = [
                "run", "--rm", "--label", label, *common_flags,
                "--entrypoint", "mysqld", image,
                "--no-defaults",
                "--initialize-insecure",
                f"--datadir={fixture_data}",
                f"--tmpdir={tmp_dir}",
                f"--secure-file-priv={files_dir}",
            ]
            daemon_cmd = [
                "run", "--detach", "--name", container_name, "--label", label, *common_flags,
                "--entrypoint", "mysqld", image,
                "--no-defaults",
                f"--datadir={fixture_data}",
                f"--socket={socket_path}",
                f"--pid-file={work_dir / 'engine.pid'}",
                f"--tmpdir={tmp_dir}",
                f"--secure-file-priv={files_dir}",
                "--skip-networking=1",
                "--mysqlx=0",
                "--innodb-buffer-pool-size=64M",
                f"--init-file={init_sql}",
            ]
        else:
            init_cmd = [
                "run", "--rm", "--label", label, *common_flags,
                "--entrypoint", "mariadb-install-db", image,
                "--no-defaults",
                "--basedir=/usr",
                f"--datadir={fixture_data}",
                "--rpm",
                "--auth-root-authentication-method=normal",
                "--cross-bootstrap",
                "--skip-test-db",
                "--skip-log-bin",
            ]
            daemon_cmd = [
                "run", "--detach", "--name", container_name, "--label", label, *common_flags,
                "--entrypoint", "mariadbd", image,
                "--no-defaults",
                "--basedir=/usr",
                f"--datadir={fixture_data}",
                f"--socket={socket_path}",
                f"--pid-file={work_dir / 'engine.pid'}",
                f"--tmpdir={tmp_dir}",
                f"--secure-file-priv={files_dir}",
                "--skip-networking=1",
                "--skip-log-bin",
                "--innodb-buffer-pool-size=64M",
                f"--init-file={init_sql}",
            ]

        init_res = _docker(*init_cmd, timeout=120, check=False)
        if init_res.returncode != 0:
            raise RunnerError(
                f"{engine} datadir initialization failed (exit {init_res.returncode}):\n"
                f"{init_res.stdout[-2000:]}\n{init_res.stderr[-2000:]}"
            )
        os.chmod(fixture_root, 0o700)
        os.chmod(fixture_data, 0o700)

        started = _docker(*daemon_cmd, timeout=60, check=False)
        if started.returncode != 0:
            raise RunnerError(
                f"{engine} container failed to start (exit {started.returncode}): {started.stderr.strip()}"
            )
        started_id = started.stdout.strip()
        if not re.fullmatch(r"[0-9a-f]{64}", started_id):
            raise RunnerError(f"unexpected container ID from docker run: {started_id!r}")
        container_id = started_id

        cli = _client_argv(client_path, socket_path, fixture_user)
        deadline = time.monotonic() + 90
        preflight_row = None
        while time.monotonic() < deadline:
            running = _docker(
                "inspect", "-f", "{{.State.Running}}", container_id, timeout=15, check=False
            )
            if running.returncode != 0 or running.stdout.strip() != "true":
                raise RunnerError(f"{engine} daemon exited before readiness")
            if socket_path.is_socket():
                probe = subprocess.run(
                    [*cli, "-e", "SELECT VERSION(), @@global.skip_networking, @@global.datadir"],
                    env={},
                    capture_output=True,
                    text=True,
                    timeout=5,
                )
                if probe.returncode == 0 and probe.stdout.strip():
                    preflight_row = probe.stdout.strip()
                    break
            time.sleep(0.25)

        if preflight_row is None:
            raise RunnerError(f"{engine} daemon did not become ready within 90 seconds")

        os.chmod(fixture_root, 0o700)
        os.chmod(fixture_data, 0o700)

        parts = preflight_row.split("\t")
        if len(parts) != 3:
            raise RunnerError(f"unexpected SQL preflight output: {preflight_row!r}")
        actual_version, skip_net, actual_datadir = parts
        expected_version = EXPECTED_VERSIONS[engine]
        if actual_version != expected_version or actual_version not in SCHEMA.CATALOG:
            raise RunnerError(
                f"engine version {actual_version!r} does not match expected {expected_version!r}"
            )
        if skip_net != "1":
            raise RunnerError(f"expected @@global.skip_networking=1, got {skip_net!r}")
        if Path(actual_datadir).resolve(strict=True) != fixture_data:
            raise RunnerError("engine @@global.datadir does not match private fixture data directory")
        if stat.S_IMODE(fixture_root.stat().st_mode) != 0o700 or stat.S_IMODE(fixture_data.stat().st_mode) != 0o700:
            raise RunnerError("fixture directories lost mode 0700")

        root_cli = _client_argv(client_path, socket_path, "root")
        root_probe = subprocess.run(
            [*root_cli, "-e", "SELECT 1"],
            env={},
            capture_output=True,
            text=True,
            timeout=5,
        )
        if root_probe.returncode == 0:
            raise RunnerError("root@localhost remained usable; expected locked root account")

        suite_env = {k: v for k, v in os.environ.items() if k != "MYSQL_PWD"}
        suite_env.update(
            PYTHONDONTWRITEBYTECODE="1",
            GB_SCHEMA_CLIENT=str(client_path),
            GB_SCHEMA_SOCKET=str(socket_path),
            GB_SCHEMA_USER=fixture_user,
            GB_DISPOSABLE_ENGINE="1",
        )
        run_suites_in_subprocesses(suite_dir, patterns, suite_env)
        if node_suite is not None:
            run_node_zero_skip_suite(node_suite, suite_env)
    except BaseException as exc:
        fixture_error = exc
        raise
    finally:
        if fixture_error is not None and container_id is not None:
            try:
                logs = _docker("logs", "--tail", "80", container_id, timeout=15, check=False)
                if logs.returncode != 0:
                    fixture_error.add_note(f"failed to collect {engine} container logs (exit {logs.returncode})")
                if logs.stdout or logs.stderr:
                    fixture_error.add_note(
                        f"--- {engine} container logs (last 80 lines) ---\n{logs.stdout}{logs.stderr}"
                    )
            except Exception as exc:
                fixture_error.add_note(f"failed to collect {engine} container logs: {exc}")

        try:
            cleanup_errors = _remove_owned_containers(token)
        except Exception as exc:
            cleanup_errors = [f"failed to clean up owned containers: {exc}"]
        try:
            shutil.rmtree(base_dir)
        except Exception as exc:
            cleanup_errors.append(f"failed to remove temporary fixture directory: {exc}")
        if cleanup_errors:
            if fixture_error is None:
                raise RunnerError("; ".join(cleanup_errors))
            for error in cleanup_errors:
                fixture_error.add_note(error)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", choices=("mysql", "mariadb"))
    parser.add_argument("--image", help="digest-pinned engine container image (<engine>@sha256:<64 hex>)")
    parser.add_argument("--client", type=Path, help="optional absolute path to native mysql or mariadb client")
    parser.add_argument("--scratch", type=Path, default=Path(tempfile.gettempdir()))
    parser.add_argument(
        "--use-existing-fixture",
        action="store_true",
        help="run the T5 engine suites against an already configured GB_SCHEMA_* environment without skips",
    )
    parser.add_argument(
        "--run-node-engine-suite",
        action="store_true",
        help="also execute the compiled @guildboard/database Node engine suite with zero skips",
    )
    parser.add_argument("--run-suite-only", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--suite-dir", type=Path, default=VERIFICATION_DIR, help=argparse.SUPPRESS)
    parser.add_argument("--pattern", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    if args.run_suite_only:
        if not args.pattern:
            parser.error("--pattern is required with --run-suite-only")
        if "MYSQL_PWD" in os.environ:
            print("FAIL: MYSQL_PWD must not be set", file=sys.stderr)
            return 1
        ok, _ = execute_zero_skip_suite(args.suite_dir, args.pattern)
        return 0 if ok else 1

    try:
        if args.use_existing_fixture:
            if args.engine or args.image:
                parser.error("--use-existing-fixture cannot be combined with --engine or --image")
            if "MYSQL_PWD" in os.environ:
                raise RunnerError("MYSQL_PWD must not be set")
            env = dict(os.environ)
            env["PYTHONDONTWRITEBYTECODE"] = "1"
            run_suites_in_subprocesses(args.suite_dir, ENGINE_SUITES, env)
            if args.run_node_engine_suite:
                run_node_zero_skip_suite(NODE_ENGINE_SUITE, env)
            return 0

        if not args.engine or not args.image:
            parser.error("specify --engine and --image, or --use-existing-fixture")
        run_container_fixture(
            engine=args.engine,
            image=args.image,
            scratch=args.scratch,
            explicit_client=args.client,
            suite_dir=args.suite_dir,
            node_suite=NODE_ENGINE_SUITE if args.run_node_engine_suite else None,
        )
        return 0
    except RunnerError as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        for note in getattr(exc, "__notes__", ()):
            print(note, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
