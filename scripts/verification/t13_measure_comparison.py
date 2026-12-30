"""Compare two approved-example aggregate windows without setting priorities."""

from datetime import date
from fractions import Fraction
import json
import re
import sys


ROOT_FIELDS = {"baseline", "comparison"}
COMMON_FIELDS = {
    "ref", "measure", "unit", "surface", "cohort", "coverage",
    "retry_accounting", "start", "end", "status",
}
OBSERVED_FIELDS = COMMON_FIELDS | {"failures", "denominator"}
NONOBSERVED_STATUSES = {"missing", "suppressed"}
REFERENCE = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_./-]{0,127}\Z")
LABEL = re.compile(r"[^\x00-\x1f\x7f]{1,128}\Z")
MAX_INPUT = 16384


def _invalid():
    # Never include supplied values in diagnostics; inputs may contain private data.
    raise ValueError("invalid aggregate comparison input")


def _fraction_text(value):
    return str(value.numerator) if value.denominator == 1 else f"{value.numerator}/{value.denominator}"


def _date(value):
    if not isinstance(value, str):
        _invalid()
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        _invalid()
    if parsed.isoformat() != value:
        _invalid()
    return parsed


def _validate_window(value):
    if not isinstance(value, dict):
        _invalid()
    status = value.get("status")
    expected = OBSERVED_FIELDS if status == "observed" else COMMON_FIELDS
    if status not in {"observed", *NONOBSERVED_STATUSES} or value.keys() != expected:
        _invalid()
    for field in COMMON_FIELDS - {"start", "end", "status", "ref"}:
        item = value[field]
        if not isinstance(item, str) or not LABEL.fullmatch(item):
            _invalid()
    if not isinstance(value["ref"], str) or not REFERENCE.fullmatch(value["ref"]):
        _invalid()
    if any(part in {"", ".", ".."} for part in value["ref"].split("/")):
        _invalid()
    start, end = _date(value["start"]), _date(value["end"])
    if start > end:
        _invalid()
    if status == "observed":
        failures, denominator = value["failures"], value["denominator"]
        if (isinstance(failures, bool) or not isinstance(failures, int) or failures < 0
                or isinstance(denominator, bool) or not isinstance(denominator, int)
                or denominator < 0 or failures > denominator):
            _invalid()
    return start, end


def compare(data):
    """Return a safe outcome and, when comparable, exact rates and their difference."""
    if not isinstance(data, dict) or data.keys() != ROOT_FIELDS:
        _invalid()
    baseline, comparison = data["baseline"], data["comparison"]
    baseline_dates = _validate_window(baseline)
    comparison_dates = _validate_window(comparison)
    if baseline["ref"] == comparison["ref"]:
        return {"outcome": "incomparable"}
    if baseline["status"] == "suppressed" or comparison["status"] == "suppressed":
        return {"outcome": "suppressed"}
    if baseline["status"] == "missing" or comparison["status"] == "missing":
        return {"outcome": "missing_observation"}
    comparable_fields = COMMON_FIELDS - {"ref", "start", "end", "status"}
    if any(baseline[field] != comparison[field] for field in comparable_fields):
        return {"outcome": "incomparable"}
    if (baseline_dates[0] <= comparison_dates[1]
            and comparison_dates[0] <= baseline_dates[1]):
        return {"outcome": "incomparable"}
    if baseline["denominator"] == 0 or comparison["denominator"] == 0:
        return {"outcome": "zero_denominator"}
    baseline_rate = Fraction(baseline["failures"], baseline["denominator"])
    comparison_rate = Fraction(comparison["failures"], comparison["denominator"])
    return {
        "outcome": "comparable",
        "baseline_rate": _fraction_text(baseline_rate),
        "comparison_rate": _fraction_text(comparison_rate),
        "difference": _fraction_text(comparison_rate - baseline_rate),
    }


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            _invalid()
        result[key] = value
    return result


def main():
    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    try:
        if len(raw) > MAX_INPUT:
            _invalid()
        request = json.loads(raw.decode("utf-8"), object_pairs_hook=_object)
        result = compare(request)
    except (UnicodeError, json.JSONDecodeError, ValueError, RecursionError):
        sys.stderr.write("invalid aggregate comparison input\n")
        return 2
    sys.stdout.write(json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
