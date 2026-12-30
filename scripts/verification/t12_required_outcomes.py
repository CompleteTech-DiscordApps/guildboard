"""Evaluate an explicitly supplied set of T12 row receipts offline.

Each row is qualified independently through :mod:`t12_row_audit` using one
shared caller supplied evaluation time. This helper reports evidence outcomes;
it does not select supported clients or approve a release gate.
"""

from dataclasses import dataclass
from enum import Enum

from scripts.verification.t12_row_audit import Outcome as RowOutcome
from scripts.verification.t12_row_audit import qualifies


class SetOutcome(Enum):
    PASS = "pass"
    FAIL = "fail"
    BLOCKED = "blocked"


@dataclass(frozen=True)
class RowEvaluation:
    """One required row's qualification and a non-sensitive diagnostic code."""

    key: tuple
    outcome: str
    diagnostic: str | None = None
    candidate: str | None = None
    scope: str | None = None
    receipt_sha256: str | None = None


@dataclass(frozen=True)
class Evaluation:
    """The aggregate outcome and all required row outcomes in stable order."""

    outcome: str
    rows: tuple[RowEvaluation, ...]
    diagnostic: str | None = None


_DIAGNOSTICS = {
    "INVALID_EXPECTATIONS",
    "DUPLICATE_REQUIRED_KEY",
    "DUPLICATE_EXPECTATION",
    "MISSING_EXPECTATION",
    "EXTRA_EXPECTATION",
    "MISSING_ROW_INPUT",
    "INVALID_ROW_INPUT",
    "ROW_KEY_MISMATCH",
    "INVALID_RECEIPT",
    "DEPENDENCY_UNAVAILABLE",
    "INVALID_QUALIFICATION",
    "INELIGIBLE_ROW",
    "MISMATCHED_CANDIDATE_OR_SCOPE",
}


def _diagnostic(value):
    """Map validation errors to a closed diagnostic vocabulary."""
    if value == "DEPENDENCY_UNAVAILABLE":
        return "DEPENDENCY_UNAVAILABLE"
    if value == "INVALID_RECORD":
        return "INVALID_RECEIPT"
    return "INVALID_QUALIFICATION"


def _stable_key(key):
    """Sort valid tuple keys independently of caller order."""
    if type(key) is tuple and all(type(part) is str for part in key):
        return (0, key)
    return (1, type(key).__name__, repr(key))


def evaluate_required(required_keys, expectations, row_inputs, trusted_time):
    """Qualify every explicitly required row and aggregate its outcomes.

    ``expectations`` is either a mapping from each required tuple key to its
    exact receipt bytes or an ordered iterable of ``(key, receipt_bytes)``
    pairs. The pair form preserves duplicate keys so they can be rejected.
    ``row_inputs`` maps the same key to ``(key, registry, artifact,
    observation, inventory, authorities)``; ``trusted_time`` is passed to each
    independent ``qualifies`` call. Extra expectation or input entries are not
    considered evidence and block the set. Duplicate required keys are
    ambiguous and block it without qualifying any row.
    """
    if type(required_keys) not in (list, tuple, set, frozenset):
        return Evaluation(SetOutcome.BLOCKED.value, (), "INVALID_EXPECTATIONS")
    keys = list(required_keys)
    if any(type(key) is not tuple or any(type(part) is not str for part in key) for key in keys):
        return Evaluation(SetOutcome.BLOCKED.value, (), "INVALID_EXPECTATIONS")
    try:
        unique_keys = set(keys)
    except TypeError:
        return Evaluation(SetOutcome.BLOCKED.value, (), "INVALID_EXPECTATIONS")
    if len(unique_keys) != len(keys):
        rows = tuple(RowEvaluation(key, "ineligible", "DUPLICATE_REQUIRED_KEY")
                     for key in sorted(unique_keys, key=_stable_key))
        return Evaluation(SetOutcome.BLOCKED.value, rows, "DUPLICATE_REQUIRED_KEY")
    keys.sort(key=_stable_key)
    if type(row_inputs) is not dict:
        return Evaluation(SetOutcome.BLOCKED.value, tuple(
            RowEvaluation(key, "ineligible", "INVALID_EXPECTATIONS") for key in keys
        ), "INVALID_EXPECTATIONS")

    if type(expectations) is dict:
        expectation_items = list(expectations.items())
    elif type(expectations) in (list, tuple):
        expectation_items = expectations
    else:
        return Evaluation(SetOutcome.BLOCKED.value, tuple(
            RowEvaluation(key, "ineligible", "INVALID_EXPECTATIONS") for key in keys
        ), "INVALID_EXPECTATIONS")
    expected, duplicate_expectations = {}, set()
    for item in expectation_items:
        if type(item) not in (tuple, list) or len(item) != 2:
            return Evaluation(SetOutcome.BLOCKED.value, tuple(
                RowEvaluation(key, "ineligible", "INVALID_EXPECTATIONS") for key in keys
            ), "INVALID_EXPECTATIONS")
        expected_key, data = item
        if type(expected_key) is not tuple or any(type(part) is not str for part in expected_key):
            return Evaluation(SetOutcome.BLOCKED.value, tuple(
                RowEvaluation(key, "ineligible", "INVALID_EXPECTATIONS") for key in keys
            ), "INVALID_EXPECTATIONS")
        if expected_key in expected:
            duplicate_expectations.add(expected_key)
        else:
            expected[expected_key] = data

    required = set(keys)
    extras = (set(expected) | set(row_inputs) | duplicate_expectations) - required
    rows = []
    for key in keys:
        if key in duplicate_expectations:
            rows.append(RowEvaluation(key, "ineligible", "DUPLICATE_EXPECTATION"))
            continue
        if key not in expected:
            rows.append(RowEvaluation(key, "ineligible", "MISSING_EXPECTATION"))
            continue
        if key not in row_inputs:
            rows.append(RowEvaluation(key, "ineligible", "MISSING_ROW_INPUT"))
            continue
        data = expected[key]
        inputs = row_inputs[key]
        if type(data) is not bytes or type(inputs) not in (tuple, list) or len(inputs) != 6:
            rows.append(RowEvaluation(key, "ineligible", "INVALID_ROW_INPUT"))
            continue
        input_key, registry, artifact, observation, inventory, authorities = inputs
        if input_key != key:
            rows.append(RowEvaluation(key, "ineligible", "ROW_KEY_MISMATCH"))
            continue
        try:
            qualified = qualifies(data, input_key, registry, artifact, observation,
                                  inventory, trusted_time, authorities)
        except ValueError as error:
            diagnostic = _diagnostic(str(error))
            rows.append(RowEvaluation(key, "ineligible", diagnostic))
            continue
        except (KeyError, TypeError, AttributeError):
            rows.append(RowEvaluation(key, "ineligible", "INVALID_QUALIFICATION"))
            continue
        outcome = {
            RowOutcome.VERIFIED_PASS: "pass",
            RowOutcome.VERIFIED_FAIL: "fail",
            RowOutcome.INELIGIBLE: "ineligible",
        }[qualified.outcome]
        rows.append(RowEvaluation(key, outcome,
                                  None if outcome != "ineligible" else "INELIGIBLE_ROW",
                                  qualified.candidate, qualified.scope,
                                  qualified.receipt_sha256))

    if extras:
        # Keep the evaluated rows visible; unrelated material cannot satisfy a
        # missing requirement and makes the supplied expectation set ambiguous.
        rows = [row if row.outcome == "fail" else
                RowEvaluation(row.key, row.outcome, row.diagnostic or "EXTRA_EXPECTATION",
                              row.candidate, row.scope, row.receipt_sha256) for row in rows]

    failed = any(row.outcome == "fail" for row in rows)
    if failed:
        aggregate = SetOutcome.FAIL.value
    elif (not keys or extras or duplicate_expectations or len(rows) != len(keys)
          or any(row.outcome != "pass" for row in rows)):
        aggregate = SetOutcome.BLOCKED.value
    else:
        identities = {(row.candidate, row.scope) for row in rows}
        if len(identities) != 1:
            rows = [RowEvaluation(row.key, row.outcome,
                                  row.diagnostic or "MISMATCHED_CANDIDATE_OR_SCOPE",
                                  row.candidate, row.scope, row.receipt_sha256) for row in rows]
            aggregate = SetOutcome.BLOCKED.value
        else:
            aggregate = SetOutcome.PASS.value
    diagnostic = "EXTRA_EXPECTATION" if extras else "DUPLICATE_EXPECTATION" if duplicate_expectations else None
    return Evaluation(aggregate, tuple(rows), diagnostic)
