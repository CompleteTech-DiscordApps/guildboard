"""Calculate elapsed time for an offline T11 restore trial.

This module consumes observations; it does not select recovery points, perform
restarts, or claim a production recovery objective.
"""

from dataclasses import dataclass


MAX_MS = 2**63 - 1
TIMING_WITHIN_LIMIT = "within_limit"
TIMING_BREACH = "breach"
TIMING_UNKNOWN = "unknown"
SERVICE_COMPLETE = "complete"
SERVICE_INCOMPLETE = "incomplete"


@dataclass(frozen=True)
class Observation:
    at_ms: int
    clock_id: str
    provenance: str
    uncertainty_ms: int = 0


@dataclass(frozen=True)
class ServiceCheck:
    path: str
    observation: Observation


@dataclass(frozen=True)
class Result:
    timing: str
    service_verification: str
    elapsed_ms: int | None
    elapsed_min_ms: int | None
    elapsed_max_ms: int | None
    trial_limit_ms: int | None
    missing_paths: tuple[str, ...]
    reason: str | None
    provenance: tuple[tuple[str, str], ...]


def _valid_text(value):
    return type(value) is str and 0 < len(value) <= 256 and value.strip() == value


def _valid_ms(value):
    return type(value) is int and 0 <= value <= MAX_MS


def _validate_observation(value):
    if (not isinstance(value, Observation) or not _valid_ms(value.at_ms)
            or not _valid_text(value.clock_id) or not _valid_text(value.provenance)
            or not _valid_ms(value.uncertainty_ms)):
        raise ValueError("invalid observation")


def calculate(declaration, credential_recovery, key_recovery, data_restoration,
              verification, service_checks, required_paths, trial_limit_ms):
    """Return elapsed-time and service-verification status for one trial.

    All timestamps are monotonic milliseconds in the observation's clock
    domain. Clock IDs must match exactly, which includes the monotonic origin.
    Credential and key recovery may overlap; elapsed time is measured from the
    declaration to the latest required client-path check, so waits and parallel
    work are included without adding overlapping durations.
    """
    observations = (declaration, credential_recovery, key_recovery,
                    data_restoration, verification)
    for observation in observations:
        _validate_observation(observation)
    if not _valid_ms(trial_limit_ms):
        raise ValueError("invalid trial limit")
    if (not isinstance(required_paths, tuple) or not required_paths
            or len(required_paths) > 64
            or not all(_valid_text(path) for path in required_paths)
            or len(set(required_paths)) != len(required_paths)):
        raise ValueError("invalid required paths")
    if not isinstance(service_checks, tuple) or len(service_checks) > 64:
        raise ValueError("invalid service checks")
    checks = {}
    for check in service_checks:
        if (not isinstance(check, ServiceCheck) or not _valid_text(check.path)
                or check.path not in required_paths or check.path in checks):
            raise ValueError("invalid service check")
        _validate_observation(check.observation)
        checks[check.path] = check.observation

    missing_paths = tuple(path for path in required_paths if path not in checks)
    service_status = SERVICE_INCOMPLETE if missing_paths else SERVICE_COMPLETE
    provenance = [(name, observation.provenance) for name, observation in zip(
        ("declaration", "credential_recovery", "key_recovery",
         "data_restoration", "verification"), observations)]
    provenance.extend(("service:" + path, checks[path].provenance)
                      for path in required_paths if path in checks)

    all_observations = observations + tuple(checks[path] for path in required_paths if path in checks)
    if len({observation.clock_id for observation in all_observations}) != 1:
        return Result(TIMING_UNKNOWN, service_status, None, None, None,
                      trial_limit_ms, missing_paths, "incomparable_clocks",
                      tuple(provenance))

    declaration_ms = declaration.at_ms
    if (credential_recovery.at_ms < declaration_ms
            or key_recovery.at_ms < declaration_ms
            or data_restoration.at_ms < declaration_ms
            or verification.at_ms < credential_recovery.at_ms
            or verification.at_ms < key_recovery.at_ms
            or verification.at_ms < data_restoration.at_ms
            or any(checks[path].at_ms < verification.at_ms for path in required_paths if path in checks)):
        return Result(TIMING_UNKNOWN, service_status, None, None, None,
                      trial_limit_ms, missing_paths, "reversed_milestone",
                      tuple(provenance))

    if missing_paths:
        proven_breach = any(
            check.at_ms - check.uncertainty_ms
            - declaration_ms - declaration.uncertainty_ms > trial_limit_ms
            for check in checks.values())
        return Result(TIMING_BREACH if proven_breach else TIMING_UNKNOWN,
                      service_status, None, None, None,
                      trial_limit_ms, missing_paths,
                      "elapsed_limit_exceeded" if proven_breach else "missing_required_service_path",
                      tuple(provenance))

    final_ms = max(checks[path].at_ms for path in required_paths)
    elapsed = final_ms - declaration_ms
    minimum = max(0, max(check.at_ms - check.uncertainty_ms
                         for check in checks.values())
                  - declaration_ms - declaration.uncertainty_ms)
    maximum = (max(check.at_ms + check.uncertainty_ms for check in checks.values())
               - declaration_ms + declaration.uncertainty_ms)
    if minimum > trial_limit_ms:
        timing = TIMING_BREACH
        reason = "elapsed_limit_exceeded"
    elif maximum > trial_limit_ms:
        timing = TIMING_UNKNOWN
        reason = "uncertainty_overlaps_limit"
    else:
        timing = TIMING_WITHIN_LIMIT
        reason = None
    return Result(timing, service_status, elapsed, minimum, maximum,
                  trial_limit_ms, (), reason, tuple(provenance))
