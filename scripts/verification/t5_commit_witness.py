"""Pure synthetic verifier for the T5 section 3 new-acceptance witness.

This module compares supplied fixture records only. It does not inspect a
database, verify a real commit, or authorize transport release.
"""

from dataclasses import dataclass


SCOPE_FIELDS = ("guild", "board", "lineage", "actor", "operation")
SOURCES = ("fence", "transaction", "receipt", "outbox", "storage_generation")


@dataclass(frozen=True)
class Findings:
    conflicts: tuple[str, ...]
    missing: tuple[str, ...]

    @property
    def accepted(self) -> bool:
        return not self.conflicts and not self.missing


def check_new_acceptance(acceptance, *, fence, transaction, receipt, outbox,
                         storage_generation) -> Findings:
    """Compare an acceptance candidate with independent synthetic observations.

    Each record is a mapping. ``None`` means that observation is unavailable.
    The ACK field, if supplied on any record, is intentionally ignored: only
    the generation-fenced transaction/receipt/outbox/storage evidence can
    establish agreement for this fixture.
    """
    records = {
        "acceptance": acceptance,
        "fence": fence,
        "transaction": transaction,
        "receipt": receipt,
        "outbox": outbox,
        "storage_generation": storage_generation,
    }
    conflicts = []
    missing = []

    for name in SOURCES:
        record = records[name]
        if not isinstance(record, dict):
            missing.append(name)

    candidate = records["acceptance"]
    if not isinstance(candidate, dict):
        missing.append("acceptance")
        return Findings(tuple(conflicts), tuple(missing))

    def value(record_name, field, *, required=True):
        record = records[record_name]
        label = f"{record_name}.{field}"
        if not isinstance(record, dict) or field not in record or record[field] is None:
            if required:
                missing.append(label)
            return None
        return record[field]

    # A candidate binds the complete scoped identity, semantic digest, exact
    # transaction, and committed revision. Every witness row repeats the
    # identity/digest/revision so row substitution cannot be hidden by an ACK.
    fields = (*SCOPE_FIELDS, "semantic_digest", "transaction_id", "revision")
    observed_sources = ("transaction", "receipt", "outbox")

    for field in fields:
        expected = value("acceptance", field)
        for source in observed_sources:
            observed = value(source, field)
            if expected is not None and observed is not None and observed != expected:
                conflicts.append(f"{source}.{field}")

    generation = value("fence", "generation")
    current_generation = value("storage_generation", "generation")
    if generation is not None and current_generation is not None and generation != current_generation:
        conflicts.append("storage_generation.generation")

    for source in observed_sources:
        observed_generation = value(source, "generation")
        if generation is not None and observed_generation is not None and observed_generation != generation:
            conflicts.append(f"{source}.generation")

    # Transaction/receipt/outbox must identify one exact durable transaction.
    transaction_id = value("acceptance", "transaction_id")
    for source in observed_sources:
        observed = value(source, "transaction_id")
        if transaction_id is not None and observed is not None and observed != transaction_id:
            conflicts.append(f"{source}.transaction_id")

    return Findings(tuple(dict.fromkeys(conflicts)), tuple(dict.fromkeys(missing)))
