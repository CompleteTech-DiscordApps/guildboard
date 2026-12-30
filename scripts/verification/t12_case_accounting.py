"""Account for case observations independently within each gate and environment."""

from collections.abc import Mapping

MAX_ROWS = 4096
MAX_OBSERVATIONS = 16384
GATES = {"GB-T13.G1", "GB-T13.G2", "GB-T13.G3"}
OUTCOMES = {"pass", "fail"}


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _case_key(row, gate, case):
    return row["id"], row["environment"], gate, case


def account_cases(report, observations, *, candidate_sha, run_id):
    """Return deterministic per-case accounting for one candidate and run.

    ``report`` is the audited T12 regression matrix report. Each observation is
    a mapping with candidateSha, runId, row, environment, gate, case, and
    outcome (``pass`` or ``fail``). Missing required keys remain pending.
    """
    _require(isinstance(report, Mapping) and isinstance(report.get("rows"), list),
             "invalid audited matrix report")
    _require(isinstance(candidate_sha, str) and candidate_sha, "invalid candidate SHA")
    _require(isinstance(run_id, str) and run_id, "invalid run ID")
    _require(isinstance(observations, list) and len(observations) <= MAX_OBSERVATIONS,
             "invalid or oversized observations")

    expected = set()
    row_keys = set()
    _require(len(report["rows"]) <= MAX_ROWS, "oversized matrix report")
    for row in report["rows"]:
        _require(isinstance(row, Mapping), "invalid matrix row")
        row_id, environment = row.get("id"), row.get("environment")
        _require(isinstance(row_id, str) and row_id and isinstance(environment, str) and environment,
                 "invalid matrix row identity")
        row_key = (row_id, environment)
        _require(row_key not in row_keys, "duplicate matrix row")
        row_keys.add(row_key)
        gates = row.get("gates")
        by_gate = row.get("casesByGate")
        _require(isinstance(gates, list) and isinstance(by_gate, Mapping), "invalid matrix gate cases")
        _require(set(by_gate) == set(gates) and len(gates) == len(set(gates)), "invalid matrix gates")
        for gate in gates:
            _require(gate in GATES, "unknown matrix gate")
            cases = by_gate[gate]
            _require(isinstance(cases, list) and all(isinstance(case, str) and case for case in cases),
                     "invalid matrix cases")
            _require(len(cases) == len(set(cases)), "duplicate matrix case")
            expected.update(_case_key(row, gate, case) for case in cases)

    seen = {}
    required_fields = {"candidateSha", "runId", "row", "environment", "gate", "case", "outcome"}
    for observation in observations:
        _require(isinstance(observation, Mapping) and set(observation) == required_fields,
                 "invalid observation fields")
        _require(observation["candidateSha"] == candidate_sha and observation["runId"] == run_id,
                 "observation run mismatch")
        key = (observation["row"], observation["environment"], observation["gate"], observation["case"])
        _require(all(isinstance(value, str) and value for value in key), "invalid observation key")
        _require(key in expected, "unknown observation key or cross-environment substitution")
        _require(key not in seen, "duplicate observation key")
        _require(observation["outcome"] in OUTCOMES, "invalid observation outcome")
        seen[key] = observation["outcome"]

    failed, pending, fully_observed = [], [], []
    for key in sorted(expected):
        item = {"row": key[0], "environment": key[1], "gate": key[2], "case": key[3]}
        outcome = seen.get(key)
        if outcome == "fail":
            failed.append(item)
        elif outcome == "pass":
            fully_observed.append(item)
        else:
            pending.append(item)
    return {"failed": failed, "pending": pending, "fullyObserved": fully_observed}
