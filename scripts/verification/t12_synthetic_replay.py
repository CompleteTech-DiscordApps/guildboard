"""Capture an offline fixture replay for GB-T12.04.01.T1 (#413)."""

import argparse
import hashlib
import json
import os
import platform
import sys
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import NoReturn


@dataclass(frozen=True)
class ReplayConfig:
    operation_limit: int = 3
    fixture_available: bool = True
    interrupt_after_accessibility: bool = False


def _replay_accessibility() -> list[dict[str, str]]:
    next_focus = {
        ("start", "Tab"): "open-dialog",
        ("open-dialog", "Enter"): "close-dialog",
        ("close-dialog", "Escape"): "open-dialog",
    }
    fake_announcements = {
        "open-dialog": "Open dialog button",
        "close-dialog": "Close dialog button",
    }
    focus = "start"
    observations = []
    for key in ("Tab", "Enter", "Escape"):
        focus = next_focus[focus, key]
        observations.append(
            {"key": key, "focus": focus, "announcement": fake_announcements[focus]}
        )
    return observations


def _replay_load(operation_limit: int) -> dict:
    resource_limit_units = 6
    samples = []
    accepted_operations = 0
    stop_reason = "fixture_exhausted"
    for resource_units in (2, 4, 7, 1):
        if accepted_operations >= operation_limit:
            stop_reason = "operation_limit"
        elif resource_units > resource_limit_units:
            stop_reason = "resource_limit"
        else:
            samples.append({"resource_units": resource_units, "outcome": "accepted"})
            accepted_operations += 1
            continue
        samples.append({"resource_units": resource_units, "outcome": "stopped"})
        break
    return {
        "operation_limit": operation_limit,
        "resource_limit_units": resource_limit_units,
        "samples": samples,
        "accepted_operations": accepted_operations,
        "stop_reason": stop_reason,
    }


def _replay_vps() -> list[dict[str, int | str]]:
    observations = [
        {"event": "https-response", "status": 200},
        {"event": "wss-upgrade", "status": 101},
    ]
    idle_limit_ticks = 60
    for ticks in (59, 61):
        observations.append(
            {
                "event": "wss-idle",
                "elapsed_ticks": ticks,
                "state": "closed" if ticks >= idle_limit_ticks else "connected",
            }
        )
    observations.append({"event": "wss-reconnect", "status": 101})
    return observations


def _environment() -> dict[str, str]:
    if hasattr(os, "uname"):
        system = os.uname()
        system_name, machine = system.sysname, system.machine
    else:
        system_name, machine = sys.platform, "unknown"
    return {
        "python": platform.python_version(),
        "system": system_name,
        "machine": machine,
    }


def _canonical_json(value: dict) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def capture(config: ReplayConfig = ReplayConfig()) -> dict:
    """Run the in-process fixture and retain its observed execution state."""
    observations = {}
    execution_state = "completed"
    diagnostic = None
    if type(config.operation_limit) is not int or not 1 <= config.operation_limit <= 16:
        execution_state, diagnostic = "invalid_configuration", "operation_limit"
    elif type(config.fixture_available) is not bool:
        execution_state, diagnostic = "invalid_configuration", "fixture_available"
    elif type(config.interrupt_after_accessibility) is not bool:
        execution_state, diagnostic = "invalid_configuration", "interrupt_after_accessibility"
    elif not config.fixture_available:
        execution_state, diagnostic = "prerequisite_unavailable", "synthetic_fixture"
    else:
        observations["accessibility"] = _replay_accessibility()
        if config.interrupt_after_accessibility:
            execution_state, diagnostic = "interrupted", "synthetic_interruption"
        else:
            observations["load"] = _replay_load(config.operation_limit)
            observations["vps"] = _replay_vps()
    return {
        "version": 1,
        "issue": 413,
        "evidenceClass": "fixture",
        "externalAcceptance": dict.fromkeys(("accessibility", "load", "vps"), "pending"),
        "executionState": execution_state,
        "diagnostic": diagnostic,
        "environment": _environment(),
        "executedAt": datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "limitations": (
            "Focus and announcements are scripted. Resource units and idle ticks "
            "are fixture values. Actual accessibility, load, and GoDaddy VPS "
            "acceptance remain pending."
        ),
        "observations": observations,
        "observationsSha256": hashlib.sha256(
            _canonical_json(observations).encode("ascii")
        ).hexdigest(),
    }


class _ScenarioParser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        super().error("invalid command arguments")


def main(argv: list[str] | None = None) -> int:
    scenarios = {
        "nominal": ReplayConfig(),
        "invalid-configuration": ReplayConfig(operation_limit=0),
        "prerequisite-unavailable": ReplayConfig(fixture_available=False),
        "interrupted": ReplayConfig(interrupt_after_accessibility=True),
    }
    parser = _ScenarioParser(
        prog="t12_synthetic_replay.py",
        description=__doc__,
        allow_abbrev=False,
    )
    parser.add_argument("--scenario", choices=scenarios, default="nominal")
    args = parser.parse_args(argv)
    result = capture(scenarios[args.scenario])
    print(_canonical_json(result))
    return {
        "completed": 0,
        "invalid_configuration": 2,
        "prerequisite_unavailable": 3,
        "interrupted": 130,
    }[result["executionState"]]


if __name__ == "__main__":
    raise SystemExit(main())
