# Offline release rehearsal

`release.py` is a temporary-directory model of the T10 decision table and ADR
0402 ordering. Run `python3 -m unittest discover -s tests/verification -p
 test_t10_release.py` from the repository root (without the line break). The
model accepts synthetic boolean observations, not verified evidence. Its lock,
intent, migration and route files are fixtures only. It never contacts a host,
starts a service, checks a real database or performs an actual deployment.
A simulated switch remains pending, including after simulated binary rollback.
It does not reverse migrations or restore data.

Production use needs the protected, independently verified evidence and service
adapters, phase-specific migration journal and fencing, artifact verification,
loaded edge and invocation readback, credential checks, canary and serving-path
checks, recovery accounting and TLS reconciliation required by ADR 0402. The
model must not be used as an operator deployment tool. Platform Engineering,
T5, T8, T9 and T11 must integrate and review those controls and exercise the
real staging cases before any production release.
