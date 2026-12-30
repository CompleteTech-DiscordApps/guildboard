"""Compare synthetic T12 launch observations without merging conditions."""

from collections.abc import Iterable, Mapping
import re


_TOKEN = re.compile(r"[A-Za-z0-9._-]{1,96}\Z", re.ASCII)
_CACHES = frozenset(("cold", "warm"))
_OVERRIDES = frozenset(("absent", "present"))
_OUTCOMES = frozenset(("observed", "cancelled", "failed", "missing"))
_EVIDENCE = frozenset(("actual_client", "mock_sdk", "exploratory_preview"))
_OBSERVATION_FIELDS = frozenset(
    ("run_id", "client_build", "environment", "candidate", "cache", "url_override", "outcome", "evidence", "ref")
)


def _token(value: object) -> bool:
    return isinstance(value, str) and _TOKEN.fullmatch(value) is not None


def _label(value: object, allowed: frozenset[str]) -> bool:
    return isinstance(value, str) and value in allowed


def compare(
    observations: Iterable[Mapping[str, object]],
    requested_conditions: Iterable[Mapping[str, object]],
) -> dict[str, object]:
    """Return an exact-build grid with separate cache, override and outcome rows.

    Every record is synthetic input. Only opaque ``ref`` values are returned;
    URLs and other unrecognized fields are never copied into the result.
    """
    requested: list[tuple[str, str]] = []
    seen_conditions: set[tuple[str, str]] = set()
    for condition in requested_conditions:
        if not isinstance(condition, Mapping) or set(condition) != {"cache", "url_override"}:
            raise ValueError("condition")
        cache, override = condition.get("cache"), condition.get("url_override")
        if not _label(cache, _CACHES) or not _label(override, _OVERRIDES):
            raise ValueError("condition")
        key = (cache, override)
        if key not in seen_conditions:
            requested.append(key)
            seen_conditions.add(key)

    rows = list(observations)
    by_run: dict[str, list[Mapping[str, object]]] = {}
    for row in rows:
        if isinstance(row, Mapping) and _token(row.get("run_id")):
            by_run.setdefault(row["run_id"], []).append(row)

    conflicts: set[str] = set()
    for entries in by_run.values():
        signatures = {repr(sorted(entry.items(), key=lambda item: repr(item[0]))) for entry in entries}
        if len(signatures) > 1:
            conflicts.update(entry["ref"] for entry in entries if _token(entry.get("ref")))

    groups: dict[tuple[str, str, str], dict[tuple[str, str], dict[str, list[str]]]] = {}
    unsupported: list[str] = []
    seen_runs: set[str] = set()
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        ref = row.get("ref")
        if not _token(ref):
            continue
        run_id = row.get("run_id")
        if _token(run_id) and run_id in seen_runs:
            continue
        if _token(run_id):
            seen_runs.add(run_id)
        if ref in conflicts:
            continue
        if set(row) - _OBSERVATION_FIELDS or set(row) != _OBSERVATION_FIELDS:
            unsupported.append(ref)
            continue
        build, environment, candidate = row.get("client_build"), row.get("environment"), row.get("candidate")
        cache, override, outcome, evidence = (
            row.get("cache"), row.get("url_override"), row.get("outcome"), row.get("evidence")
        )
        if (
            not all(_token(value) for value in (run_id, build, environment, candidate))
            or not _label(cache, _CACHES)
            or not _label(override, _OVERRIDES)
            or not _label(outcome, _OUTCOMES)
            or not _label(evidence, _EVIDENCE)
        ):
            unsupported.append(ref)
            continue
        group_key = (build, environment, candidate)
        group = groups.setdefault(group_key, {})
        cell_key = (cache, override)
        if cell_key not in seen_conditions:
            unsupported.append(ref)
            continue
        cell = group.setdefault(cell_key, {"observed": [], "cancelled": [], "failed": [], "missing": [], "mock_sdk": [], "exploratory_preview": []})
        if outcome == "observed" and evidence == "actual_client":
            cell["observed"].append(ref)
        elif outcome == "observed":
            cell[evidence].append(ref)
        else:
            cell[outcome].append(ref)

    result_groups: list[dict[str, object]] = []
    for (build, environment, candidate), group in sorted(groups.items()):
        cells = []
        for cache, override in requested:
            entries = group.get((cache, override), {})
            cell = {
                "cache": cache,
                "url_override": override,
                "actual_client_refs": sorted(entries.get("observed", [])),
                "mock_sdk_refs": sorted(entries.get("mock_sdk", [])),
                "exploratory_preview_refs": sorted(entries.get("exploratory_preview", [])),
                "cancelled_refs": sorted(entries.get("cancelled", [])),
                "failed_refs": sorted(entries.get("failed", [])),
                "missing_refs": sorted(entries.get("missing", [])),
            }
            cell["state"] = "observed" if cell["actual_client_refs"] else (
                "mock_only" if cell["mock_sdk_refs"] else (
                    "exploratory_only" if cell["exploratory_preview_refs"] else (
                        "cancelled" if cell["cancelled_refs"] else (
                            "failed" if cell["failed_refs"] else (
                                "missing" if cell["missing_refs"] else "not_observed"
                            )
                        )
                    )
                )
            )
            cells.append(cell)
        result_groups.append({"client_build": build, "environment": environment, "candidate": candidate, "conditions": cells})

    return {
        "groups": result_groups,
        "contradictory_run_refs": sorted(conflicts),
        "unsupported_refs": sorted(set(unsupported)),
        "evidence_level": "synthetic_observation_comparison",
    }
