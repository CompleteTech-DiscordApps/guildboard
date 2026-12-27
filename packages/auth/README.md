# Authorization decision

`decide` is a pure, synchronous decision over trusted facts, not a transport,
transaction, membership provider or persistence implementation. `ALLOW` means
only that the supplied facts passed this decision. No function here commits,
releases, logs, broadcasts or reads a clock. Callers must obtain authoritative
server time and fresh, installation-scoped identity and policy evidence under
the applicable fence. Missing or stale evidence must be represented as
unavailable; never fill positive fields from client claims.

The caller validates the closed command and byte limit, supplies the corresponding
`validation` result, and provides receipt inventory and coverage under the board
or guild fence. For guild mutations `receiptVisible` must express current
independent action-specific visibility before receipt lookup; board creation also
requires its special target and lifecycle proof. An existing receipt or conflict
must be rechecked at the protected release fence, as must every read and ACK.
An allowed mutation requires an atomic commit of state, receipt, event, audit,
outbox and generation as applicable; retries and concurrent revocations must
follow ADR 0110 and ADR 0120. An early decision cannot grant authority.

The consumer supplies `modeAllowsEdit` from ADR 0202 Matrix A for the entire
operation: open requires mapped edit, moderated requires mapped edit plus
effective moderate or an active grant scoped to guild, board, lineage and mode
epoch, and locked denies. Grant expiry uses trusted server time. The consumer
also supplies `targetAllowed` for the registry's distinct-target, self-effect,
recipient and target privilege checks; `actionAllowed` for action-specific
eligibility and additional read rules; `objectEditsAllowed` for every changed
object; and `state` for conflict and lifecycle rules (including the frozen
initial-setup stage check evaluated ahead of step 12 for `setup`). These facts
are mandatory integration obligations, not assumptions established by this
package. The
restriction kind is checked here; restriction target privilege and mapping
self-effect require trusted target facts in the consumer. Unknown commands deny.
Wire schemas, SQL, validation, mode implementation, audit storage and release
fencing belong to their respective packages and remain to be integrated.
