# Busy process after maintenance ingress is gated

This is an offline incident rehearsal for a process that remains busy after
maintenance ingress has been gated. It follows the process-local coordinator
and staged restart evidence in [graceful shutdown verification](../verification/t11-graceful-shutdown.md)
and the ownership and write-fence guidance in the [operations runbook](README.md).
The coordinator closes admission at shutdown start, reports failed and still
pending work at the drain cutoff, then runs reconnect guidance and telemetry
flush under their own supplied budgets. A cutoff does not cancel an admitted
operation or settle an uncertain durable commit.

This rehearsal uses synthetic observations only. It adds no timeout, command,
service action, or production behavior. Do not contact a host, Discord, a
service, a responder, or a communications channel. A role named below is a
handoff destination, not an assigned or available on-call person.

## Safe observation timeline

Keep maintenance ingress fenced for the full timeline. Capture UTC exercise
time, the source revision, synthetic scenario ID, phase outcomes, aggregate
pending and failed counts, and the named evidence gaps. Exclude credentials,
board content, raw operation IDs, connection strings, and exception messages.
Use only read-only status already available to the authorized incident role;
this rehearsal supplies no service commands.

| Order | Safe observation | Decision and handoff |
| --- | --- | --- |
| 1. Gate | Record that maintenance ingress is gated and new admission is refused at the final admission boundary. | Keep the fence in place. If the gate cannot be confirmed, hold restart review and route the boundary question to T10. |
| 2. Start | Record the shutdown start and the coordinator's current phase, without probing or interrupting admitted work. | Treat work accepted before the gate as outstanding until its original completion or authorized receipt reconciliation is known. |
| 3. Inspect | Record only aggregate drain counts and the bounded phase outcomes. Mark each connection, durable operation, and telemetry observation as complete, pending, failed, or unknown. | A slow socket close is a connection/reconnect observation. A pending or uncertain durable operation is a persistence question. Incomplete telemetry is a coverage gap. Do not use one as evidence for another. |
| 4. Budget result | Record whether the supplied drain budget settled or elapsed, and separately record reconnect and telemetry outcomes. Do not infer configured durations or add a local deadline. | An elapsed budget means the phase did not settle within its supplied budget; it does not prove rollback, commit, telemetry completeness, or safe process teardown. Route the phase outcome to T10 and the relevant owning role. |
| 5. Handoff | Record unresolved work, current fence state, evidence references, next decision, receiving role, and acknowledgment status in the approved incident record. | Keep traffic fenced while any durable result, required telemetry coverage, or restart prerequisite remains unknown. Escalate an unacknowledged handoff through the approved alternate path. |

## Classify the busy process

- **Slow connection:** socket close or reconnect guidance has not completed.
  Route transport and client-convergence evidence to T1/T8 and host integration
  evidence to T10. It does not establish whether an operation committed.
- **Pending durable operation:** admitted work is still pending at the drain
  cutoff, or a possible commit lacks a settled result. Keep the write and
  traffic fence. T4/T5 reconcile using the original scoped operation identity,
  digest, and preconditions under the accepted receipt procedure. Do not mint a
  retry identity or infer rollback from a timeout or process exit.
- **Incomplete telemetry:** the shutdown telemetry phase failed, elapsed its
  budget, or lacks required coverage. Mark the affected observation incomplete
  or unknown and route it to T11. Missing telemetry is not zero activity and
  does not change durable-operation status.
- **Expired shutdown budget:** the drain or a cleanup phase reports its supplied
  deadline elapsed. Record the exact phase result. Do not call the process safe
  because the budget ended, and do not extend it with a new timeout. T10 owns
  supervisor and host evidence; T4/T5 own unresolved durable work; T11 owns
  telemetry coverage.

These conditions can overlap. Record each independently. The process can exit
while a completion settles later or while evidence remains incomplete. Exit
alone cannot establish that every accepted operation has a durable receipt,
that uncertain commits were reconciled, that clients converged, or that the
telemetry window is complete. Keep ingress fenced until the relevant evidence
is available and the authorized owner records the restart decision.

## Synthetic decision checks

The focused unittest checks event order, each of the four distinct observations,
the expected restart hold, and the case where a process exited without receipt
reconciliation. A fully settled synthetic case becomes **review ready** only;
that label is not approval to restart or reopen traffic.

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_drain_stall.py -v
```

Evidence level: offline synthetic decision model. The exercise does not prove
Discord, GoDaddy, supervisor, socket, telemetry exporter, durable store, or
operator behavior. T10, T4/T5, T1/T8, T11, SRE, and the authorized independent
observer must supply the applicable staged observations and handoff before
real restart acceptance. Approved operational ownership, communication paths,
and actual platform evidence remain open.
