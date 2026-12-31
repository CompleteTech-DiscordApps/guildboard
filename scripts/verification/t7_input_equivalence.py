"""Compare paired synthetic T7 keyboard and pointer observations."""

from collections import defaultdict
from collections.abc import Mapping


MAX_OBSERVATIONS = 512
_FIELDS = frozenset(
    {
        "pair",
        "modality",
        "fixture_revision",
        "environment",
        "starting_state",
        "accepted_revision",
        "actions_available",
        "dialog_state",
        "focus_style",
        "blockers",
    }
)
_SEMANTIC_FIELDS = (
    "accepted_revision",
    "actions_available",
    "dialog_state",
)
_MODALITIES = ("keyboard", "pointer")


def _label(value):
    return type(value) is str and 1 <= len(value) <= 128


def _revision(value):
    return (
        type(value) is str
        and bool(value)
        and len(value) <= 20
        and all("0" <= character <= "9" for character in value)
        and (value == "0" or value[0] != "0")
        and int(value) <= 18_446_744_073_709_551_615
    )


def _labels(value, *, maximum):
    return (
        isinstance(value, (list, tuple))
        and len(value) <= maximum
        and all(_label(item) for item in value)
        and len(set(value)) == len(value)
    )


def _validate_observation(row):
    if not isinstance(row, Mapping) or set(row) != _FIELDS:
        raise ValueError("invalid observation")
    if (
        not _label(row["pair"])
        or row["modality"] not in _MODALITIES
        or not _label(row["fixture_revision"])
        or not _label(row["environment"])
        or not _label(row["starting_state"])
        or not _revision(row["accepted_revision"])
        or not _labels(row["actions_available"], maximum=64)
        or not _label(row["dialog_state"])
        or not _label(row["focus_style"])
        or not _labels(row["blockers"], maximum=64)
    ):
        raise ValueError("invalid observation")


def _empty_result():
    return {
        "pair": None,
        "environment": None,
        "starting_state": None,
        "status": "missing_both",
        "counts": {"keyboard": 0, "pointer": 0},
        "fixture_revisions": {"keyboard": [], "pointer": []},
        "differences": [],
        "semantic_outcomes": {},
        "focus_styles": {},
        "blockers": {"keyboard": [], "pointer": []},
    }


def _compare_group(pair, environment, starting_state, rows):
    by_modality = {
        modality: [row for row in rows if row["modality"] == modality]
        for modality in _MODALITIES
    }
    counts = {modality: len(by_modality[modality]) for modality in _MODALITIES}
    revisions = {
        modality: sorted({row["fixture_revision"] for row in by_modality[modality]})
        for modality in _MODALITIES
    }
    blockers = {
        modality: sorted(
            {blocker for row in by_modality[modality] for blocker in row["blockers"]}
        )
        for modality in _MODALITIES
    }
    result = {
        "pair": pair,
        "environment": environment,
        "starting_state": starting_state,
        "status": None,
        "counts": counts,
        "fixture_revisions": revisions,
        "differences": [],
        "semantic_outcomes": {},
        "focus_styles": {},
        "blockers": blockers,
    }

    if any(count > 1 for count in counts.values()):
        result["status"] = "ambiguous"
        return result
    if not counts["keyboard"] and not counts["pointer"]:
        result["status"] = "missing_both"
        return result
    if not counts["keyboard"]:
        result["status"] = "missing_keyboard"
        return result
    if not counts["pointer"]:
        result["status"] = "missing_pointer"
        return result
    if revisions["keyboard"] != revisions["pointer"]:
        result["status"] = "fixture_revision_mismatch"
        return result

    keyboard, pointer = by_modality["keyboard"][0], by_modality["pointer"][0]
    outcomes = {
        modality: {
            field: sorted(row[field]) if field == "actions_available" else row[field]
            for field in _SEMANTIC_FIELDS
        }
        for modality, row in (("keyboard", keyboard), ("pointer", pointer))
    }
    differences = [
        field
        for field in _SEMANTIC_FIELDS
        if outcomes["keyboard"][field] != outcomes["pointer"][field]
    ]
    result["semantic_outcomes"] = outcomes
    result["focus_styles"] = {
        "keyboard": keyboard["focus_style"],
        "pointer": pointer["focus_style"],
    }
    result["differences"] = differences
    result["status"] = "different" if differences else "equivalent"
    return result


def compare_t7_input_observations_v1(observations):
    """Compare bounded manual observations without treating focus as an outcome.

    Rows pair by task-pair label, environment and starting state. Fixture
    revisions are checked after pairing so a mismatched revision remains visible
    instead of being misreported as two unrelated missing observations. The
    function accepts no free-form draft field and never returns input rows.
    """
    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_OBSERVATIONS:
        raise ValueError("invalid observations")
    groups = defaultdict(list)
    for row in observations:
        _validate_observation(row)
        key = (row["pair"], row["environment"], row["starting_state"])
        groups[key].append(row)
    if not groups:
        return [_empty_result()]
    return [
        _compare_group(pair, environment, starting_state, groups[(pair, environment, starting_state)])
        for pair, environment, starting_state in sorted(groups)
    ]
