"""Pure offline validation for paired T9 exception records."""

from dataclasses import dataclass
from datetime import datetime, timezone
import re


EXCEPTION_FIELDS = {
    "version", "scope", "severity", "approverRef", "rationale", "controls",
    "expiresAt", "closureCriteria",
}
RETENTION_FIELDS = {
    "version", "exceptionRef", "purpose", "accessPolicyRef", "reviewAt",
    "destructionCriteria",
}
REGISTRY_FIELDS = {"exceptions", "authorities", "retention"}
BINDING_FIELDS = {"subject", "action", "purpose", "accessPolicyRef", "destructionCriteria"}
SEVERITIES = {"low", "moderate", "high", "critical"}
UTC_PATTERN = re.compile(r"\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\Z")


class InvalidRecord(ValueError):
    """A supplied record or registration violates the closed v1 contract."""


class UnsupportedRecordVersion(ValueError):
    """A record uses a version this checker does not support."""


class DependencyUnavailable(RuntimeError):
    """Required independently supplied registry or trusted time is absent."""


@dataclass(frozen=True)
class PairResult:
    valid: bool
    review_due: bool
    expires_at: str


def _closed(record, fields, label):
    if not isinstance(record, dict) or set(record) != fields:
        raise InvalidRecord(f"invalid {label} shape")
    version = record.get("version")
    if type(version) is not int:
        raise InvalidRecord(f"invalid {label} version type")
    if version != 1:
        raise UnsupportedRecordVersion(f"unsupported {label} version")


def _text(value, label, maximum=256):
    if type(value) is not str or not value or len(value) > maximum or value.strip() != value:
        raise InvalidRecord(f"invalid {label}")
    if any(ord(char) < 0x20 or ord(char) == 0x7f for char in value):
        raise InvalidRecord(f"invalid {label}")


def _timestamp(value, label):
    if type(value) is not str or not UTC_PATTERN.fullmatch(value):
        raise InvalidRecord(f"invalid {label}")
    try:
        parsed = datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise InvalidRecord(f"invalid {label}") from exc
    return parsed


def _exception(record):
    _closed(record, EXCEPTION_FIELDS, "exception")
    for field in ("scope", "approverRef", "rationale", "closureCriteria"):
        _text(record[field], field, 512 if field in ("rationale", "closureCriteria") else 128)
    if type(record["severity"]) is not str or record["severity"] not in SEVERITIES:
        raise InvalidRecord("invalid severity")
    controls = record["controls"]
    if (not isinstance(controls, list) or not controls or len(controls) > 32
            or any(type(item) is not str for item in controls)
            or len(set(controls)) != len(controls)):
        raise InvalidRecord("invalid controls")
    for control in controls:
        _text(control, "control reference", 128)
    expiry = _timestamp(record["expiresAt"], "expiry")
    return expiry


def _retention(record):
    _closed(record, RETENTION_FIELDS, "retention exception")
    for field in ("exceptionRef", "accessPolicyRef", "destructionCriteria"):
        _text(record[field], field, 128 if field != "destructionCriteria" else 512)
    _text(record["purpose"], "purpose", 512)
    return _timestamp(record["reviewAt"], "review time")


def _registry(registry):
    if registry is None:
        raise DependencyUnavailable("exception registry unavailable")
    if not isinstance(registry, dict) or set(registry) != REGISTRY_FIELDS:
        raise InvalidRecord("invalid registry shape")
    for name in REGISTRY_FIELDS:
        if not isinstance(registry[name], dict):
            raise InvalidRecord("invalid registry map")
    return registry


def evaluate_pair(exception, retention, registry, *, subject, action, now):
    """Validate a pair against independent synthetic registrations and UTC time.

    The subject and action are the caller's requested retention target. The
    registry independently binds each exception reference to its approved
    exception, approver scope and retention policy.
    """
    expiry = _exception(exception)
    review_at = _retention(retention)
    _text(subject, "subject", 128)
    _text(action, "action", 128)
    if now is None:
        raise DependencyUnavailable("trusted UTC time unavailable")
    evaluated_at = _timestamp(now, "trusted evaluation time")
    registered = _registry(registry)

    reference = retention["exceptionRef"]
    if reference not in registered["exceptions"]:
        raise DependencyUnavailable("referenced exception unavailable")
    registered_exception = registered["exceptions"][reference]
    _exception(registered_exception)
    if registered_exception != exception:
        raise InvalidRecord("exception does not match registered record")

    approver = exception["approverRef"]
    if approver not in registered["authorities"]:
        raise DependencyUnavailable("approver authority unavailable")
    scopes = registered["authorities"][approver]
    if (not isinstance(scopes, list) or any(type(scope) is not str for scope in scopes)
            or len(scopes) != len(set(scopes))):
        raise InvalidRecord("invalid authority registration")
    if exception["scope"] not in scopes:
        raise InvalidRecord("approver is not authorized for exception scope")

    if reference not in registered["retention"]:
        raise DependencyUnavailable("retention policy registration unavailable")
    binding = registered["retention"][reference]
    if not isinstance(binding, dict) or set(binding) != BINDING_FIELDS:
        raise InvalidRecord("invalid retention binding")
    for key, value in (("subject", subject), ("action", action),
                       ("purpose", retention["purpose"]),
                       ("accessPolicyRef", retention["accessPolicyRef"]),
                       ("destructionCriteria", retention["destructionCriteria"])):
        _text(binding[key], f"registered {key}", 512 if key in ("purpose", "destructionCriteria") else 128)
        if binding[key] != value:
            raise InvalidRecord(f"retention {key} mismatch")

    if expiry <= evaluated_at:
        raise InvalidRecord("exception expired")
    return PairResult(valid=True, review_due=evaluated_at >= review_at,
                      expires_at=exception["expiresAt"])
