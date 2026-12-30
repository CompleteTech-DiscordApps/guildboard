"""Bounded offline detection of inconsistent T12 receipt run-token reuse.

This index reports duplicate and conflicting bindings. It does not qualify
rows, calculate rerun impact, or approve a gate.
"""

import hashlib
from dataclasses import dataclass

from scripts.verification.t12_receipt_codec import validate_receipt

MAX_RECEIPTS = 4096
MAX_TOTAL_BYTES = 64 * 1024 * 1024
MAX_ARTIFACT_BYTES = 16 * 1024 * 1024
MAX_TOTAL_ARTIFACT_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True)
class ReuseIndex:
    runs: tuple
    rows_to_investigate: tuple
    malformed_count: int
    diagnostics: tuple


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _row(record):
    return (record["requirementId"], record["gateRow"])


def _binding(record, artifact_digest):
    evidence = record["evidence"]
    return (
        evidence["candidateSha"],
        record["environmentId"],
        evidence["result"],
        record["cleanup"],
        artifact_digest,
    )


def build_index(receipts, artifact_bytes=None):
    """Index raw receipts by runId, preserving every distinct binding.

    ``artifact_bytes`` optionally maps artifactRef tokens to exact bytes. If a
    reference is absent, the receipt's contract-bound artifact digest is used
    as the content identity. Malformed inputs receive only generic diagnostics.
    """
    if type(receipts) not in (list, tuple):
        raise TypeError("receipts must be a list or tuple")
    if len(receipts) > MAX_RECEIPTS:
        raise ValueError("TOO_MANY_RECEIPTS")
    if artifact_bytes is None:
        artifact_bytes = {}
    if type(artifact_bytes) is not dict:
        raise TypeError("artifact_bytes must be a dict")

    total = 0
    groups = {}
    diagnostics = []
    malformed_count = 0
    artifact_digests = {}
    artifact_total = 0

    for raw in receipts:
        if type(raw) is not bytes:
            malformed_count += 1
            diagnostics.append("INVALID_RECORD")
            continue
        total += len(raw)
        if len(raw) > 16_384 or total > MAX_TOTAL_BYTES:
            malformed_count += 1
            diagnostics.append("INVALID_RECORD")
            continue
        try:
            record = validate_receipt(raw)
        except (TypeError, ValueError, RecursionError):
            malformed_count += 1
            diagnostics.append("INVALID_RECORD")
            continue

        reference = record["evidence"]["artifactRef"]
        if reference in artifact_bytes:
            if reference in artifact_digests:
                artifact_digest = artifact_digests[reference]
            else:
                content = artifact_bytes[reference]
                if (type(content) is not bytes or len(content) > MAX_ARTIFACT_BYTES
                        or artifact_total + len(content) > MAX_TOTAL_ARTIFACT_BYTES):
                    malformed_count += 1
                    diagnostics.append("INVALID_ARTIFACT")
                    continue
                artifact_total += len(content)
                artifact_digest = _digest(content)
                artifact_digests[reference] = artifact_digest
            if artifact_digest != record["artifactSha256"]:
                malformed_count += 1
                diagnostics.append("INVALID_ARTIFACT")
                continue
        else:
            artifact_digest = record["artifactSha256"]

        run_id = record["runId"]
        serial_digest = _digest(raw)
        variants = groups.setdefault(run_id, {})
        binding = _binding(record, artifact_digest)
        variant = variants.setdefault(serial_digest, {
            "serializationSha256": serial_digest,
            "binding": binding,
            "candidateSha": record["evidence"]["candidateSha"],
            "environmentId": record["environmentId"],
            "result": record["evidence"]["result"],
            "cleanup": record["cleanup"],
            "artifactSha256": artifact_digest,
            "rows": set(),
            "count": 0,
            "executionStates": set(),
        })
        variant["count"] += 1
        variant["rows"].add(_row(record))
        variant["executionStates"].add(record["executionState"])

    runs = []
    investigate = set()
    for run_id in sorted(groups):
        variants = sorted(groups[run_id].values(), key=lambda value: value["serializationSha256"])
        bindings = {variant["binding"] for variant in variants}
        rows = sorted({row for variant in variants for row in variant["rows"]})
        conflict = len(bindings) > 1
        if conflict:
            investigate.update(rows)
        runs.append({
            "runId": run_id,
            "conflict": conflict,
            "duplicateCount": sum(max(0, variant["count"] - 1) for variant in variants),
            "variants": tuple({key: (tuple(sorted(value)) if key in {"rows", "executionStates"} else value)
                               for key, value in variant.items() if key != "binding"}
                              for variant in variants),
            "rows": tuple(rows),
        })

    return ReuseIndex(
        runs=tuple(runs),
        rows_to_investigate=tuple(sorted(investigate)),
        malformed_count=malformed_count,
        diagnostics=tuple(sorted(diagnostics)),
    )
