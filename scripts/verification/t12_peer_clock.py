"""Calculate synthetic peer-visible elapsed bounds from calibrated clocks.

Input JSON has exactly ``sources``, ``projections``, ``calibrations`` and
``threshold_ms``. Source rows use ``scope``, ``operation_id``, ``time_ms`` and
``clock_id``; projection rows add ``peer_id``. Calibration rows use ``scope``,
``clock_id``, ``offset_ms``, ``uncertainty_ms`` and inclusive validity bounds.
Each calibration maps timestamps into one shared time domain by adding its
offset. Uncertainty is an absolute bound. Transport time stays in the elapsed
measurement and live-clock accuracy is not claimed.
"""

import argparse
import json
import math
import sys


class InputError(ValueError):
    pass


def _object(value, keys, label):
    if type(value) is not dict or set(value) != set(keys):
        raise InputError(f"{label}: expected exactly {', '.join(sorted(keys))}")
    return value


def _token(value, label):
    if type(value) is not str or not value or len(value) > 256:
        raise InputError(f"{label}: expected a non-empty string of at most 256 characters")
    return value


def _number(value, label, *, nonnegative=False):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise InputError(f"{label}: expected a finite number")
    if nonnegative and value < 0:
        raise InputError(f"{label}: expected a non-negative number")
    return value


def _event(value, fields, label):
    event = _object(value, fields, label)
    _token(event["scope"], f"{label}.scope")
    _token(event["operation_id"], f"{label}.operation_id")
    _token(event["clock_id"], f"{label}.clock_id")
    _number(event["time_ms"], f"{label}.time_ms")
    return event


def _calibrations(values):
    found = {}
    for index, raw in enumerate(values):
        label = f"calibrations[{index}]"
        item = _object(raw, {"scope", "clock_id", "offset_ms", "uncertainty_ms",
                             "valid_from_ms", "valid_until_ms"}, label)
        key = (_token(item["scope"], f"{label}.scope"),
               _token(item["clock_id"], f"{label}.clock_id"))
        offset = _number(item["offset_ms"], f"{label}.offset_ms")
        uncertainty = _number(item["uncertainty_ms"], f"{label}.uncertainty_ms", nonnegative=True)
        start = _number(item["valid_from_ms"], f"{label}.valid_from_ms")
        end = _number(item["valid_until_ms"], f"{label}.valid_until_ms")
        if start > end:
            raise InputError(f"{label}: validity range is reversed")
        if key in found:
            found[key] = None
        else:
            found[key] = {"offset_ms": offset, "uncertainty_ms": uncertainty,
                          "valid_from_ms": start, "valid_until_ms": end}
    return found


def analyze(data):
    data = _object(data, {"sources", "projections", "calibrations", "threshold_ms"}, "input")
    if type(data["sources"]) is not list or type(data["projections"]) is not list or type(data["calibrations"]) is not list:
        raise InputError("sources, projections, and calibrations must be arrays")
    threshold = data["threshold_ms"]
    if threshold is not None:
        _number(threshold, "threshold_ms", nonnegative=True)

    sources = []
    for index, raw in enumerate(data["sources"]):
        item = _event(raw, {"scope", "operation_id", "time_ms", "clock_id"}, f"sources[{index}]")
        sources.append(item)
    projections = []
    for index, raw in enumerate(data["projections"]):
        item = _event(raw, {"scope", "operation_id", "peer_id", "time_ms", "clock_id"},
                      f"projections[{index}]")
        _token(item["peer_id"], f"projections[{index}].peer_id")
        projections.append(item)
    calibrations = _calibrations(data["calibrations"])

    sources_by_op = {}
    for source in sources:
        sources_by_op.setdefault((source["scope"], source["operation_id"]), []).append(source)
    projections_by_op = {}
    for projection in projections:
        projections_by_op.setdefault((projection["scope"], projection["operation_id"]), []).append(projection)

    samples = []
    unmatched_sources = []
    unmatched_projections = []
    for op_key, source_items in sources_by_op.items():
        candidates = projections_by_op.get(op_key, [])
        if not candidates:
            unmatched_sources.append({"scope": op_key[0], "operation_id": op_key[1],
                                      "reason": "no_projection"})
            continue
        peer_groups = {}
        for projection in candidates:
            peer_groups.setdefault(projection["peer_id"], []).append(projection)
        for peer_id, peer_items in peer_groups.items():
            for projection in peer_items:
                sample = {"scope": op_key[0], "operation_id": op_key[1], "peer_id": peer_id,
                          "elapsed_ms": None, "elapsed_bounds_ms": None,
                          "uncertainty_ms": None, "threshold_result": None,
                          "calibration_issues": []}
                if len(source_items) != 1:
                    sample["status"] = "ambiguous_source"
                elif len(peer_items) != 1:
                    sample["status"] = "ambiguous_projection"
                else:
                    source = source_items[0]
                    source_cal = calibrations.get((op_key[0], source["clock_id"]))
                    peer_cal = calibrations.get((op_key[0], projection["clock_id"]))
                    for clock_id, event, calibration in (
                        (source["clock_id"], source, source_cal),
                        (projection["clock_id"], projection, peer_cal),
                    ):
                        if calibration is None:
                            sample["calibration_issues"].append({"clock_id": clock_id,
                                                                 "reason": "missing_or_ambiguous"})
                        elif event["time_ms"] < calibration["valid_from_ms"]:
                            sample["calibration_issues"].append({"clock_id": clock_id,
                                                                 "reason": "not_yet_valid"})
                        elif event["time_ms"] > calibration["valid_until_ms"]:
                            sample["calibration_issues"].append({"clock_id": clock_id,
                                                                 "reason": "expired"})
                    if sample["calibration_issues"]:
                        reasons = {issue["reason"] for issue in sample["calibration_issues"]}
                        sample["status"] = ("calibration_missing" if "missing_or_ambiguous" in reasons
                                            else "calibration_expired" if "expired" in reasons
                                            else "calibration_not_yet_valid")
                    else:
                        source_time = source["time_ms"] + source_cal["offset_ms"]
                        peer_time = projection["time_ms"] + peer_cal["offset_ms"]
                        elapsed = peer_time - source_time
                        uncertainty = source_cal["uncertainty_ms"] + peer_cal["uncertainty_ms"]
                        lower, upper = elapsed - uncertainty, elapsed + uncertainty
                        sample["elapsed_ms"] = elapsed
                        sample["elapsed_bounds_ms"] = {"lower": lower, "upper": upper}
                        sample["uncertainty_ms"] = uncertainty
                        if upper < 0:
                            sample["status"] = "contradictory_order"
                        elif lower < 0:
                            sample["status"] = "ordering_uncertain"
                        else:
                            sample["status"] = "measured"
                        if threshold is not None:
                            if upper < threshold:
                                sample["threshold_result"] = "below"
                            elif lower >= threshold:
                                sample["threshold_result"] = "at_or_above"
                            else:
                                sample["threshold_result"] = "straddles"
                samples.append(sample)

    for projection in projections:
        op_key = (projection["scope"], projection["operation_id"])
        if not sources_by_op.get(op_key):
            unmatched_projections.append({"scope": op_key[0], "operation_id": op_key[1],
                                          "peer_id": projection["peer_id"],
                                          "reason": "no_source"})

    order = lambda row: (row["scope"], row["operation_id"], row.get("peer_id", ""), row.get("status", ""))
    return {"samples": sorted(samples, key=order),
            "unmatched_sources": sorted(unmatched_sources, key=order),
            "unmatched_projections": sorted(unmatched_projections, key=order),
            "threshold_ms": threshold,
            "time_domain": "calibrated shared domain; event timestamp plus clock offset"}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", help="JSON input path; reads stdin when omitted")
    args = parser.parse_args(argv)
    try:
        with open(args.input, encoding="utf-8") if args.input else sys.stdin as stream:
            data = json.load(stream)
        result = analyze(data)
    except (OSError, json.JSONDecodeError, InputError) as error:
        print(f"t12_peer_clock: {error}", file=sys.stderr)
        return 2
    json.dump(result, sys.stdout, indent=2, sort_keys=True, allow_nan=False)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
