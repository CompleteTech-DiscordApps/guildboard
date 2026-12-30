"""Offline crosswalk for checked-in T11 and T12 workload candidates.

This compares definitions only. It never evaluates observations or selects a
shared threshold, capacity limit, or pass/fail verdict.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]

SOURCES = {
    "t11": "docs/specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation",
    "t12": "docs/specifications/GB-T12-S1-verification-evidence-contract.md#environment-and-load-matrix",
    "matrix": "planning/MVP-ACCEPTANCE.md",
    "t12_matrix": "docs/research/t12-validation-matrix.json",
    "fixture": "docs/research/t11-asset-capacity-fixture.md",
}

# Values are transcribed from the cited candidate text. None is an approved
# shared profile. Unknown means the cited text does not settle that field.
CANDIDATES: list[dict[str, Any]] = [
    {
        "id": "t11-durable-receipt-availability",
        "profile": "T11 pilot capacity candidate",
        "workload": "100 operations/s synthetic baseline; 100 sockets, 20 writers (research candidate)",
        "metric": "durable receipt availability",
        "endpoint": "authorized ingress -> durable receipt available",
        "statistic": "p95/p99",
        "values": [100, 250],
        "unit": "ms",
        "window": "complete aligned 5-minute in-profile windows; two consecutive breaches",
        "cohort": "declared cohort/profile; exact cohort values unspecified",
        "minimum_samples": "approved minimum; numeric value unspecified",
        "source": SOURCES["t11"],
    },
    {
        "id": "t11-sender-receipt-latency",
        "profile": "T11 edit journey candidate",
        "workload": "100 operations/s synthetic baseline (research candidate)",
        "metric": "sender receipt latency",
        "endpoint": "first in-profile submission -> durable receipt received by sender",
        "statistic": "deadline",
        "values": [1000],
        "unit": "ms",
        "window": "rolling 30-day journey objective; candidate good by 1 second",
        "cohort": "solo/collaborative; peer requirement applies to collaborative",
        "minimum_samples": "approved minimum volume; numeric value unspecified",
        "source": SOURCES["t11"],
    },
    {
        "id": "t11-peer-echo",
        "profile": "T11 collaborative edit candidate",
        "workload": "100 operations/s synthetic baseline (research candidate)",
        "metric": "peer echo",
        "endpoint": "first submission -> correlated trusted peer observation, timed on sender monotonic clock",
        "statistic": "p95/p99",
        "values": [250, 500],
        "unit": "ms",
        "window": "complete aligned 5-minute in-profile windows; two consecutive breaches",
        "cohort": "collaborative; fixed eligible peer, solo is inapplicable",
        "minimum_samples": "approved minimum; numeric value unspecified",
        "source": SOURCES["t11"],
    },
    {
        "id": "t11-resident-memory",
        "profile": "T11 headroom candidate",
        "workload": "100 operations/s synthetic baseline (research candidate)",
        "metric": "resident memory",
        "endpoint": "resident memory used / allocatable memory",
        "statistic": "headroom threshold",
        "values": [70],
        "unit": "percent",
        "window": "complete aligned 5-minute in-profile windows; two consecutive breaches",
        "cohort": "declared deployment/profile; workload cohort unspecified",
        "minimum_samples": "not applicable to gauge; cadence unspecified",
        "source": SOURCES["t11"],
    },
    {
        "id": "t12-durable-ack",
        "profile": "T12 proposed small/baseline/stress workload",
        "workload": "small 4 ops/s for 300s; baseline 96 ops/s for 900s; stress 800 ops/s for 60s",
        "metric": "durable ACK",
        "endpoint": "sender ACK endpoint semantics not specified in candidate paragraph",
        "statistic": "p95/p99",
        "values": [250, 750],
        "unit": "ms",
        "window": "60-second warmup; at least 900 seconds steady; three baseline repetitions",
        "cohort": "profile-specific; exact metric cohort mapping unspecified",
        "minimum_samples": "at least 10,000 measured new commands per run",
        "source": SOURCES["t12"],
    },
    {
        "id": "t12-peer-visibility",
        "profile": "T12 proposed small/baseline/stress workload",
        "workload": "small 4 ops/s for 300s; baseline 96 ops/s for 900s; stress 800 ops/s for 60s",
        "metric": "peer visibility",
        "endpoint": "source send -> accepted peer projection; instrumented shared clock uncertainty; report clock error separately; do not subtract proxy/network time",
        "statistic": "p95/p99",
        "values": [500, 1000],
        "unit": "ms",
        "window": "60-second warmup; at least 900 seconds steady; three baseline repetitions",
        "cohort": "peer-visible collaborative profile; exact cohort mapping unspecified",
        "minimum_samples": "at least 10,000 measured new commands per run",
        "source": SOURCES["t12_matrix"],
    },
    {
        "id": "t12-available-memory",
        "profile": "T12 proposed resource budget",
        "workload": "small 4 ops/s for 300s; baseline 96 ops/s for 900s; stress 800 ops/s for 60s",
        "metric": "available memory",
        "endpoint": "available memory remaining / total memory denominator unspecified",
        "statistic": "minimum resource budget",
        "values": [20],
        "unit": "percent",
        "window": "per performance run; sampling cadence unspecified",
        "cohort": "profile-specific; exact resource cohort unspecified",
        "minimum_samples": "not applicable to gauge; cadence unspecified",
        "source": SOURCES["t12"],
    },
    {
        "id": "fixture-private-asset-duration",
        "profile": "T11 checked-in local private-asset fixture",
        "workload": "64 KiB/512 KiB/2 MiB objects; concurrency 1/4; six cells",
        "metric": "publication call duration",
        "endpoint": "worker call -> private asset publication function completion",
        "statistic": "individual durations and phase aggregate",
        "values": [],
        "unit": "ms",
        "window": "six fixed size/concurrency cells; create and exact-retry phases",
        "cohort": "synthetic generated objects across three synthetic boards",
        "minimum_samples": "12 calls per cell/phase",
        "source": SOURCES["fixture"],
    },
]


def _is_unresolved(value: Any) -> bool:
    if value is None:
        return True
    if not isinstance(value, str):
        return False
    normalized = value.strip().lower()
    return not normalized or normalized == "unknown" or any(
        marker in normalized for marker in ("unspecified", "not specified")
    )


def compare(left: dict[str, Any], right: dict[str, Any]) -> dict[str, Any]:
    """Compare two definitions without equating similar names or endpoints."""
    fields = ("metric", "endpoint", "unit", "window", "cohort", "minimum_samples")
    differences = [
        {"field": field, "left": left.get(field), "right": right.get(field)}
        for field in fields
        if left.get(field) != right.get(field)
    ]
    missing = [
        field for field in fields
        if _is_unresolved(left.get(field)) or _is_unresolved(right.get(field))
    ]
    return {
        "left": left.get("id", "synthetic-left"),
        "right": right.get("id", "synthetic-right"),
        "status": "comparable" if not differences and not missing else "unmatched",
        "differences": differences,
        "missing_fields": missing,
        "thresholds_compared": False,
        "capacity_verdict": None,
    }


def crosswalk(candidates: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Return source-linked candidate definitions and explicit unmatched inputs."""
    rows = CANDIDATES if candidates is None else candidates
    unmatched = []
    for row in rows:
        for field in ("endpoint", "window", "cohort", "unit", "minimum_samples"):
            if _is_unresolved(row.get(field)):
                unmatched.append({"candidate": row["id"], "field": field,
                                  "reason": "source does not fully specify this input"})
    return {
        "stable_id": "GB-T11.02.02.T1",
        "evidence_level": "offline definition crosswalk; no runtime measurements",
        "sources": SOURCES,
        "matrix_trace": [{"source": SOURCES["matrix"], "stable_id": "GB-T12.MVP1",
                          "use": "matrix states integrated acceptance rows remain unverified; no capacity metrics are supplied"}],
        "candidates": rows,
        "unmatched_inputs": unmatched,
        "comparisons": [
            compare(rows[0], rows[4]),
            compare(rows[2], rows[5]),
            compare(rows[3], rows[6]),
        ],
        "capacity_verdict": None,
        "shared_threshold_selected": False,
    }


def main() -> None:
    print(json.dumps(crosswalk(), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
