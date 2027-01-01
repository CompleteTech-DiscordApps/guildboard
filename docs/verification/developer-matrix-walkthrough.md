# Follow one obligation through T12 case accounting

This synthetic example follows `activity-startup` in the `discord-startup`
row for `discord-web-chromium`. The audited matrix requires that exact
row/environment/case key under both `GB-T13.G1` and `GB-T13.G3`. A pass for
one gate does not observe the other gate's key.

Run from the repository root. The command audits the checked-in regression
matrix, finds both current keys, accounts two synthetic runs separately, and
prints their comparison. It uses only Python's standard library and checked-in
helpers; it needs no service, credentials, network, or installation.

```sh
python3 -I -B - <<'PY'
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
from scripts.verification import t12_case_accounting, t12_regression_matrix, t12_run_comparison

report = t12_regression_matrix.audit(
    t12_regression_matrix.ROOT,
    t12_regression_matrix.load(t12_regression_matrix.ROOT, t12_regression_matrix.MATRIX),
)
row, environment, case = "discord-startup", "discord-web-chromium", "activity-startup"


def key_for(gate):
    matches = [
        {"row": item["id"], "environment": item["environment"], "gate": gate, "case": case}
        for item in report["rows"]
        if item["id"] == row and item["environment"] == environment
        and gate in item["gates"] and case in item["casesByGate"][gate]
    ]
    if len(matches) != 1:
        raise SystemExit(f"expected one audited key for {row}/{environment}/{gate}/{case}")
    return matches[0]


g1_key = key_for("GB-T13.G1")
g3_key = key_for("GB-T13.G3")
candidate = "a" * 40


def observation(key, run_id, outcome):
    return {"candidateSha": candidate, "runId": run_id, **key, "outcome": outcome}


first_id, second_id = "synthetic-startup-1", "synthetic-startup-2"
first = [observation(g3_key, first_id, "pass")]
second = [observation(g1_key, second_id, "fail"), observation(g3_key, second_id, "pass")]
first_accounting = t12_case_accounting.account_cases(
    report, first, candidate_sha=candidate, run_id=first_id,
)
second_accounting = t12_case_accounting.account_cases(
    report, second, candidate_sha=candidate, run_id=second_id,
)
comparison = t12_run_comparison.compare_runs(
    report, first, second,
    first_candidate_sha=candidate, first_run_id=first_id,
    second_candidate_sha=candidate, second_run_id=second_id,
)


def status(accounting, key):
    signature = (key["row"], key["environment"], key["gate"], key["case"])
    for field, label in (("pending", "missing"), ("failed", "failed"), ("fullyObserved", "passed")):
        if any((item["row"], item["environment"], item["gate"], item["case"]) == signature
               for item in accounting[field]):
            return label
    raise SystemExit("audited key was not accounted")


print(json.dumps({
    "evidence": "synthetic",
    "keys": [g1_key, g3_key],
    "firstRun": {"G1": status(first_accounting, g1_key), "G3": status(first_accounting, g3_key)},
    "secondRun": {"G1": status(second_accounting, g1_key), "G3": status(second_accounting, g3_key)},
    "G1Transition": next(
        transition["from"] + " -> " + transition["to"]
        for transition in comparison["transitions"]
        if transition["from"] == "missing" and transition["to"] == "failed"
        and g1_key in transition["keys"]
    ),
}, indent=2))
PY
```

The relevant extract is:

```text
keys: (discord-startup, discord-web-chromium, GB-T13.G1, activity-startup)
      (discord-startup, discord-web-chromium, GB-T13.G3, activity-startup)
first run:  G1 missing; G3 passed
second run: G1 failed;  G3 passed
G1 transition: missing -> failed
```

`account_cases` accounts each complete key as passed, failed, or pending.
`compare_runs` independently validates both run identities and compares the
same row/environment/gate/case keys. The second run's G3 pass stays attached to
G3; it cannot fill the first run's missing G1 observation. The G1 failure is a
new recorded failure, while G3 remains passed in both runs. These are invented
fixture outcomes and confer no Discord or release-gate evidence.

Replay and check that the cited keys still resolve against the current audited
report:

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_developer_matrix_walkthrough.py -v
```

The test executes the marked command and checks the resolved stable keys and
the `missing -> failed` transition. Matrix status remains pending or blocked;
real Discord client observations and qualifying receipts remain for the
authorized environment and Quality Engineering owners.
