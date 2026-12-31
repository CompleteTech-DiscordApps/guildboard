"""Measure the exact serialized byte budget of synthetic T12 receipts.

The documented serialization is compact JSON with recursively sorted keys,
ASCII escaping, and no trailing newline. Field totals include each field name,
colon, and complete value; structural bytes cover object braces and commas.
No field values are included in the returned report.
"""

import json
import sys

if __package__:
    from scripts.verification import t12_receipt_codec
else:
    import t12_receipt_codec

MAX_RECEIPT_BYTES = 16_384
RECEIPT_FIELDS = (
    "version", "requirementId", "gateRow", "environmentId", "runId",
    "executionState", "cleanup", "artifactSha256",
)
EVIDENCE_FIELDS = (
    "version", "candidateSha", "nativeIssue", "scenarioIds", "method",
    "executedAt", "environment", "artifactVersions", "verifierRef", "scope",
    "evidenceClass", "result", "limitations", "artifactRef", "findingDispositions",
)


def serialize_receipt(record):
    """Return canonical fixture bytes without appending a newline."""
    return json.dumps(record, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True, allow_nan=False).encode("ascii")


def measure_receipt(record):
    """Return deterministic byte totals, without echoing receipt values."""
    encoded = serialize_receipt(record)
    evidence = record.get("evidence") if type(record) is dict else None
    if type(evidence) is not dict:
        raise ValueError("receipt evidence must be an object")

    fields = {}
    for section, values, names in (("receipt", record, RECEIPT_FIELDS),
                                   ("evidence", evidence, EVIDENCE_FIELDS)):
        for name in names:
            if name in values:
                singleton = serialize_receipt({name: values[name]})
                fields[f"{section}.{name}"] = len(singleton) - 2
            else:
                fields[f"{section}.{name}"] = 0
    total = len(encoded)
    structural = total - sum(fields.values())
    return {
        "serialization": "compact sorted-key JSON; ensure_ascii=true; UTF-8; no trailing newline",
        "limitBytes": MAX_RECEIPT_BYTES,
        "totalBytes": total,
        "fieldBytes": fields,
        "structuralBytes": structural,
        "remainingBytes": max(0, MAX_RECEIPT_BYTES - total),
        "overageBytes": max(0, total - MAX_RECEIPT_BYTES),
    }


def validate_and_measure(record):
    """Measure then independently apply the unchanged receipt decoder."""
    report = measure_receipt(record)
    try:
        t12_receipt_codec.validate_receipt(serialize_receipt(record))
    except ValueError as error:
        report["decoder"] = str(error)
    else:
        report["decoder"] = "accepted"
    return report


def synthetic_example():
    """Build a small deterministic receipt for the value-free CLI report."""
    return {
        "version": 1,
        "requirementId": "REQ-SYNTHETIC-1",
        "gateRow": "offline",
        "environmentId": "offline",
        "runId": "synthetic-run-1",
        "executionState": "completed",
        "cleanup": "untouched",
        "artifactSha256": "a" * 64,
        "evidence": {
            "version": 1,
            "candidateSha": "b" * 40,
            "nativeIssue": 389,
            "scenarioIds": ["E01"],
            "method": "synthetic",
            "executedAt": "2026-12-30T00:00:00Z",
            "environment": "offline",
            "artifactVersions": [{"artifactRef": "fixture", "version": "v1"}],
            "verifierRef": "synthetic-verifier",
            "scope": "offline-fixture",
            "evidenceClass": "fixture",
            "result": "pass",
            "limitations": "Synthetic sizing example only.",
            "artifactRef": "fixture",
            "findingDispositions": [],
        },
    }


def main():
    sys.stdout.write(json.dumps(validate_and_measure(synthetic_example()),
                                sort_keys=True, indent=2) + "\n")


if __name__ == "__main__":
    main()
