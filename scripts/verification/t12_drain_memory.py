"""Compare offline T12 baseline and post-drain RSS readings."""

import argparse
import json
import sys
from typing import NoReturn


MAX_INPUT_BYTES = 1_048_576
MAX_COMPARISONS = 10_000


class InputError(ValueError):
    """The supplied offline reading document is invalid."""


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InputError("duplicate JSON key")
        result[key] = value
    return result


def _integer(value) -> bool:
    return type(value) is int


def _valid_measurement(value) -> bool:
    return (
        isinstance(value, dict)
        and isinstance(value.get("runId"), str)
        and bool(value["runId"])
        and _integer(value.get("producerPid"))
        and value["producerPid"] > 0
        and isinstance(value.get("incarnationId"), str)
        and bool(value["incarnationId"])
        and _integer(value.get("rssBytes"))
        and value["rssBytes"] >= 0
    )


def _drain_proven(value) -> bool:
    return (
        isinstance(value, dict)
        and value.get("status") == "drained"
        and _integer(value.get("outstandingWork"))
        and value["outstandingWork"] == 0
        and isinstance(value.get("evidence"), str)
        and bool(value["evidence"].strip())
    )


def _explanation(value, growth: int) -> tuple[int | None, str | None]:
    if value is None:
        return 0, None
    if (
        not isinstance(value, dict)
        or not _integer(value.get("bytes"))
        or value["bytes"] < 0
        or not isinstance(value.get("evidence"), str)
        or not value["evidence"].strip()
        or value["bytes"] > max(0, growth)
    ):
        return None, "unsupported_explanation"
    return value["bytes"], None


def compare(item: dict) -> dict:
    """Return one comparison, retaining incomplete and mismatched inputs."""
    result = {
        "comparisonId": item.get("comparisonId") if isinstance(item, dict) else None,
        "status": "incomplete",
        "reason": None,
        "baselineRssBytes": None,
        "drainedRssBytes": None,
        "rawGrowthBytes": None,
        "explainedGrowthBytes": None,
        "unexplainedGrowthBytes": None,
        "ceilingPercent": 10,
        "ceilingMet": None,
    }
    if not isinstance(item, dict):
        result["reason"] = "invalid_comparison"
        return result

    baseline, drained = item.get("baseline"), item.get("drained")
    if baseline is None or drained is None:
        result["reason"] = "missing_reading"
        return result
    if not _valid_measurement(baseline) or not _valid_measurement(drained):
        result["reason"] = "invalid_reading"
        return result
    if (baseline["runId"], baseline["producerPid"], baseline["incarnationId"]) != (
        drained["runId"], drained["producerPid"], drained["incarnationId"]
    ):
        result["reason"] = "process_or_run_mismatch"
        return result
    if not _drain_proven(item.get("drainEvidence")):
        result["reason"] = "drain_unproven"
        return result

    growth = drained["rssBytes"] - baseline["rssBytes"]
    explained, explanation_error = _explanation(item.get("explanation"), growth)
    result.update(
        baselineRssBytes=baseline["rssBytes"],
        drainedRssBytes=drained["rssBytes"],
        rawGrowthBytes=growth,
    )
    if explanation_error:
        result["reason"] = explanation_error
        return result

    unexplained = growth - explained
    result.update(
        status="complete",
        explainedGrowthBytes=explained,
        unexplainedGrowthBytes=unexplained,
        # Cross multiplication keeps the threshold exact for arbitrarily large
        # integer readings; no floating-point percentage is rounded.
        ceilingMet=unexplained * 100 <= baseline["rssBytes"] * 10,
    )
    return result


def analyze(document) -> dict:
    if (
        not isinstance(document, dict)
        or document.get("version") != 1
        or not _integer(document.get("version"))
        or not isinstance(document.get("comparisons"), list)
        or len(document["comparisons"]) > MAX_COMPARISONS
    ):
        raise InputError("invalid document")
    return {
        "version": 1,
        "evidenceClass": "fixture",
        "ceilingPercent": 10,
        "comparisons": [compare(item) for item in document["comparisons"]],
    }


def _canonical_json(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        super().error("invalid command arguments")


def main(argv: list[str] | None = None) -> int:
    parser = _Parser(prog="t12_drain_memory.py", allow_abbrev=False)
    parser.add_argument("input", help="JSON readings file, or - for standard input")
    args = parser.parse_args(argv)
    try:
        if args.input == "-":
            raw = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
        else:
            with open(args.input, "rb") as source:
                raw = source.read(MAX_INPUT_BYTES + 1)
        if len(raw) > MAX_INPUT_BYTES:
            raise InputError("input too large")
        document = json.loads(raw.decode("utf-8"), object_pairs_hook=_object)
        result = analyze(document)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, InputError):
        print('{"error":"invalid_readings"}', file=sys.stderr)
        return 2
    print(_canonical_json(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
