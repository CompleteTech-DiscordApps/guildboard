"""Strict structural decoding of T12 VerificationReceiptV1 records.

This module does not resolve registries, authority, artifacts, or release gates.
Invalid inputs raise ValueError with the contract outcome as its message.
"""

import json
import re
from datetime import datetime

TOKEN = r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}"
EXTERNAL = {
    "discord-win", "discord-mac", "discord-web-chromium", "discord-web-firefox",
    "discord-ios", "discord-android", "discord-previews", "vps-network",
    "vps-load", "vps-recovery",
}
CLASS_BY_ROW = {
    "offline": "fixture",
    "local": "local_integration",
    "hosted": "hosted_ci",
    "review": "independent_review",
    "merged": "post_merge",
    **{row: "real_discord" if row.startswith("discord-") else "real_godaddy"
       for row in EXTERNAL},
}
STATES = {"completed", "invalid_configuration", "prerequisite_unavailable", "interrupted"}
CLEANUP = {"verified", "untouched", "pending", "failed"}
RESULTS = {"pass", "fail", "blocked"}
METADATA = ("candidateSha nativeIssue scenarioIds executedAt method environment scope "
            "artifactVersions verifierRef artifactRef findingDispositions limitations")

# UTC positive leap seconds announced through December 2026. Update this set
# when the IERS announces another leap second.
LEAP_SECOND_DATES = frozenset("""
1972-06-30 1972-12-31 1973-12-31 1974-12-31 1975-12-31 1976-12-31
1977-12-31 1978-12-31 1979-12-31 1981-06-30 1982-06-30 1983-06-30
1985-06-30 1987-12-31 1989-12-31 1990-12-31 1992-06-30 1993-06-30
1994-06-30 1995-12-31 1997-06-30 1998-12-31 2005-12-31 2008-12-31
2012-06-30 2015-06-30 2016-12-31
""".split())

def require(condition, code="INVALID_RECORD"):
    if not condition:
        raise ValueError(code)


def invalid_constant(_):
    raise ValueError("INVALID_RECORD")


def decode_json(data, limit):
    require(type(data) is bytes and 0 < len(data) <= limit)
    try:
        return json.loads(data.decode("utf-8"), object_pairs_hook=unique_object,
                          parse_constant=invalid_constant, parse_float=invalid_constant)
    except (UnicodeError, RecursionError, ValueError) as error:
        raise ValueError("INVALID_RECORD") from error


def unique_object(pairs):
    record = dict(pairs)
    require(len(pairs) == len(record))
    return record


def closed(record, keys):
    require(type(record) is dict and record.keys() == set(keys.split()))


def token(value):
    require(type(value) is str and re.fullmatch(TOKEN, value))


def unique_array(values, key=None, minimum=0, maximum=32):
    require(type(values) is list and minimum <= len(values) <= maximum)
    keys = [value if key is None else value[key] for value in values]
    require(len(set(keys)) == len(keys))


def count(value):
    require(type(value) is int and 0 <= value <= 2_147_483_647)


def check_depth(value, depth=1):
    require(depth <= 6)
    if type(value) is dict:
        for key, child in value.items():
            token(key)
            check_depth(child, depth + 1)
    elif type(value) is list:
        require(len(value) <= 32)
        for child in value:
            check_depth(child, depth + 1)
    elif type(value) is int:
        require(-2_147_483_648 <= value <= 2_147_483_647)
    else:
        require(type(value) is str and len(value) <= 240 and value.isascii())


def validate_version(record):
    count(record.get("version"))
    require(record["version"] > 0)
    require(record["version"] == 1, "UNSUPPORTED_RECORD_VERSION")


def hex_value(value, width):
    require(type(value) is str and re.fullmatch(f"[0-9a-f]{{{width}}}", value))


def validate_receipt(data):
    record = decode_json(data, 16_384)
    check_depth(record)
    require(type(record) is dict)
    validate_version(record)
    closed(record, "version requirementId gateRow environmentId runId executionState cleanup artifactSha256 evidence")
    for key in ("requirementId", "gateRow", "environmentId", "runId", "executionState", "cleanup"):
        token(record[key])
    require(record["gateRow"] in CLASS_BY_ROW)
    require(record["executionState"] in STATES and record["cleanup"] in CLEANUP)
    hex_value(record["artifactSha256"], 64)
    evidence = record["evidence"]
    require(type(evidence) is dict)
    validate_version(evidence)
    closed(evidence, "version candidateSha nativeIssue scenarioIds method executedAt environment "
                     "artifactVersions verifierRef scope evidenceClass result limitations "
                     "artifactRef findingDispositions")
    for key in ("evidenceClass", "result"):
        token(evidence[key])
    require(evidence["evidenceClass"] in CLASS_BY_ROW.values() and evidence["result"] in RESULTS)
    validate_metadata({key: evidence[key] for key in METADATA.split()})
    require(record["environmentId"] == evidence["environment"])
    return record


def validate_metadata(evidence):
    closed(evidence, METADATA)
    for key in ("method", "environment", "verifierRef", "scope", "artifactRef"):
        token(evidence[key])
    hex_value(evidence["candidateSha"], 40)
    count(evidence["nativeIssue"])
    require(evidence["nativeIssue"] > 0 and type(evidence["scenarioIds"]) is list)
    for identifier in evidence["scenarioIds"]:
        token(identifier)
        require(identifier in {f"E{index:02}" for index in range(1, 9)})
    unique_array(evidence["scenarioIds"], minimum=1)
    instant(evidence["executedAt"])
    require(type(evidence["limitations"]) is str)
    require(re.fullmatch(r"[ -~]{1,240}", evidence["limitations"]))
    for field, keys, identity, minimum in (
        ("artifactVersions", "artifactRef version", "artifactRef", 1),
        ("findingDispositions", "findingRef dispositionRef", "findingRef", 0),
    ):
        require(type(evidence[field]) is list)
        for item in evidence[field]:
            closed(item, keys)
            for value in item.values():
                token(value)
        unique_array(evidence[field], identity, minimum)


def instant(value):
    require(type(value) is str)
    require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}Z", value))
    leap = value[17:19] == "60"
    if leap:
        require(value[:10] in LEAP_SECOND_DATES and value[11:17] == "23:59:")
        value = value[:17] + "59Z"
    try:
        # The second component places :60 after :59 but before the next day.
        return datetime.fromisoformat(value), int(leap)
    except ValueError as error:
        raise ValueError("INVALID_RECORD") from error


