"""Qualify one T12 receipt against independently supplied offline evidence.

Inputs are caller-supplied trusted sources, not verified by this module. Invalid
records raise ValueError; missing prerequisites raise DEPENDENCY_UNAVAILABLE.
This evaluates a single row, not a matrix or release gate.
"""

import hashlib
import json
import re
from dataclasses import dataclass
from enum import Enum

from scripts.verification.t12_receipt_codec import (
    CLASS_BY_ROW, CLEANUP, METADATA, RESULTS, STATES, closed, count, hex_value,
    instant, require, token, unique_array, validate_metadata, validate_receipt,
)

REPOSITORY = "https://github.com/CompleteTech-DiscordApps/guildboard"
NUMBER = r"(?:0|[1-9][0-9]*)"
PRERELEASE_ID = rf"(?:{NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
SEMVER = re.compile(
    rf"{NUMBER}\.{NUMBER}\.{NUMBER}"
    rf"(?:-{PRERELEASE_ID}(?:\.{PRERELEASE_ID})*)?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
)


def safe_ref(value):
    release_prefix = f"{REPOSITORY}/releases/tag/v"
    if value.startswith(release_prefix):
        return bool(len(value.removeprefix(release_prefix)) <= 128 and SEMVER.fullmatch(value.removeprefix(release_prefix)))
    if value.startswith(REPOSITORY + "/"):
        return bool(re.fullmatch(
            re.escape(REPOSITORY) + r"/(?:(?:issues|pull|actions/runs)/[1-9][0-9]*|commit/[0-9a-f]{40})",
            value,
        ))
    return safe_path(value)


def safe_path(value):
    return isinstance(value, str) and len(value) <= 256 and all(
        re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) for part in value.split("/")
    )



def encode(record):
    return json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Outcome(Enum):
    VERIFIED_PASS = "pass"
    VERIFIED_FAIL = "fail"
    INELIGIBLE = "ineligible"


@dataclass(frozen=True)
class Qualification:
    key: tuple
    candidate: str
    scope: str
    checked_at: str
    outcome: Outcome
    receipt_sha256: str


@dataclass(frozen=True)
class AuthorityRegistry:
    # Independently supplied policy selects an issuer for each purpose and grant.
    issuers: dict
    grants: dict


def _grant_matches(registry, ref, purpose, subject, current, since=None):
    issuer = registry.issuers[purpose, ref]
    grant = registry.grants[ref]
    token(issuer)
    closed(grant, "subject authorityRef issuedAt expiresAt decision")
    token(grant["authorityRef"])
    token(grant["decision"])
    require(grant["decision"] in {"approved", "withdrawn"})
    issued, expires = instant(grant["issuedAt"]), instant(grant["expiresAt"])
    if purpose in {"qualification", "prerequisite"}:
        binding = grant["subject"]
        require(type(binding) is list and len(binding) == len(subject))
        for value in binding[:-1]:
            token(value)
        require(binding[-2] in CLASS_BY_ROW)
        hex_value(binding[-1], 64)
    return (grant["authorityRef"] == issuer and encode(grant["subject"]) == encode(subject)
            and grant["decision"] == "approved" and issued <= (since or current) <= current < expires)


def current_grant(registry, ref, purpose, subject, current, since=None):
    if not valid_authorities(registry):
        return False
    try:
        return _grant_matches(registry, ref, purpose, subject, current, since)
    except (KeyError, TypeError, ValueError):
        return False


def valid_authorities(registry):
    return (type(registry) is AuthorityRegistry and type(registry.issuers) is dict
            and type(registry.grants) is dict)


def qualifies(data, key, registry, artifact, observation, inventory, trusted_time, authorities):
    record = validate_receipt(data)
    require(type(key) is tuple and len(key) == 2)
    requirement, row = key
    token(requirement)
    token(row)
    require(row in CLASS_BY_ROW)
    require(all(item is not None for item in (
        registry, artifact, observation, inventory, trusted_time, authorities)), "DEPENDENCY_UNAVAILABLE")
    require(valid_authorities(authorities), "DEPENDENCY_UNAVAILABLE")
    require(type(registry) is dict and key in registry)
    approval = registry[key]
    closed(approval, "metadata runId artifactSha256 resultObserver cleanupObserver authorityRef resourceful "
                     "configurationRef supportedConfiguration prerequisiteRefs freshUntil projection")
    validate_metadata(approval["metadata"])
    hex_value(approval["artifactSha256"], 64)
    fresh_until = instant(approval["freshUntil"])
    for field in ("runId", "resultObserver", "cleanupObserver", "authorityRef", "configurationRef"):
        token(approval[field])
    require(approval["resultObserver"] != approval["cleanupObserver"])
    require(approval["metadata"]["verifierRef"] not in
            {approval["resultObserver"], approval["cleanupObserver"]})
    require(type(approval["resourceful"]) is bool and type(approval["supportedConfiguration"]) is bool)
    require(type(approval["prerequisiteRefs"]) is list)
    for ref in approval["prerequisiteRefs"]:
        token(ref)
    unique_array(approval["prerequisiteRefs"], minimum=1)
    require(type(approval["projection"]) is list and len(approval["projection"]) == 2)
    token(approval["projection"][0])
    require(type(approval["projection"][1]) is str and safe_ref(approval["projection"][1]))
    closed(observation, "requirementId gateRow runId observerRef candidateSha environmentId configurationRef artifactSha256 executionState result")
    closed(inventory, "requirementId gateRow runId observerRef candidateSha environmentId configurationRef artifactSha256 cleanup ownedCreated "
                      "ownedRemaining foreignSentinel")
    for observed in (observation, inventory):
        hex_value(observed["candidateSha"], 40)
        hex_value(observed["artifactSha256"], 64)
        for field in ("requirementId", "gateRow", "runId", "observerRef", "environmentId", "configurationRef"):
            token(observed[field])
        require(observed["gateRow"] in CLASS_BY_ROW)
    for observed, field, allowed in (
        (observation, "executionState", STATES), (observation, "result", RESULTS),
        (inventory, "cleanup", CLEANUP),
    ):
        token(observed[field])
        require(observed[field] in allowed)
    for value in (inventory["ownedCreated"], inventory["ownedRemaining"], inventory["foreignSentinel"]):
        count(value)
    require(type(artifact) is bytes)
    evidence = record["evidence"]
    current = instant(trusted_time)
    executed = instant(evidence["executedAt"])
    binding = {"requirementId": record["requirementId"], "gateRow": record["gateRow"],
               "runId": record["runId"], "candidateSha": evidence["candidateSha"],
               "environmentId": record["environmentId"], "configurationRef": approval["configurationRef"],
               "artifactSha256": record["artifactSha256"]}
    cleanup = "verified" if approval["resourceful"] else "untouched"
    subject = [*key, digest(encode(approval))]
    grants = [("qualification", approval["authorityRef"], subject),
              *(("prerequisite", ref, [ref, *subject]) for ref in approval["prerequisiteRefs"])]
    require(all(ref in authorities.grants and (purpose, ref) in authorities.issuers
                for purpose, ref, _ in grants), "DEPENDENCY_UNAVAILABLE")
    # Evaluate every grant before a mismatch can short-circuit validation.
    matches = [_grant_matches(authorities, ref, purpose, expected, current, executed)
               for purpose, ref, expected in grants]
    outcome = Outcome.INELIGIBLE
    if (
        (record["requirementId"], record["gateRow"]) == key
        and evidence["evidenceClass"] == CLASS_BY_ROW[row]
        and encode({key: evidence[key] for key in METADATA.split()}) == encode(approval["metadata"])
        and approval["supportedConfiguration"]
        and current < fresh_until
        and all(matches)
        and record["runId"] == approval["runId"]
        and record["artifactSha256"] == approval["artifactSha256"] == digest(artifact)
        and all(observation[key] == inventory[key] == value for key, value in binding.items())
        and observation["observerRef"] == approval["resultObserver"]
        and inventory["observerRef"] == approval["cleanupObserver"]
        and record["executionState"] == observation["executionState"] == "completed"
        and record["cleanup"] == inventory["cleanup"]
        and evidence["result"] == observation["result"]
    ):
        if evidence["result"] == "fail":
            outcome = Outcome.VERIFIED_FAIL
        elif (evidence["result"] == "pass" and inventory["cleanup"] == cleanup
              and inventory["ownedRemaining"] == 0 and inventory["foreignSentinel"] == 1
              and (approval["resourceful"] or inventory["ownedCreated"] == 0)):
            outcome = Outcome.VERIFIED_PASS
    return Qualification(key, evidence["candidateSha"], evidence["scope"], trusted_time, outcome, digest(data))
