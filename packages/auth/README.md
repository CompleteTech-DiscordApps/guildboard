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

## Temporary grants and requests

`transition` and `activeGrant` are pure internal policy helpers, not command
handlers. They must only run inside the serialized board/policy transaction,
with trusted transaction time in milliseconds and fresh server-derived facts.
The caller must first perform ADR 0110 D2 steps 1–7b, including session,
installation, visibility, receipt reconciliation and coverage; then derive
all fields from current trusted evidence. Never take these facts from a client.
The helper does not implement wire validation, receipt lookup or protected
release. The caller must authorize each result again at the release fence.

The adapter must atomically commit the returned state with the receipt,
registered audit record and outbox, or roll all of them back on failure. It
must serialize concurrent requests with policy changes and edits, allocate
unique IDs for each lineage, and persist request ID history and rate limits.
It must supply evidence of recipient eligibility and effective moderation,
including action restrictions, and fail closed when any evidence is unknown.
For approval, recompute `target.moderate` after restrictions at the commit
fence. A requester who can now moderate needs a direct grant from another
moderator. Load board, request and grant epochs as unsigned 64-bit `bigint`
values without converting through JavaScript numbers.
The `GrantStore` interface is only a transaction integration boundary; it has
no implementation and cannot itself enforce these requirements.

`cleanup` is a building block for lockdown, mode or lineage changes, recipient
restrictions, mapped role removal and loss of membership, channel access or
read. Pass trusted transaction time in milliseconds as the third argument to
`cleanup` so it revokes live grants and preserves expired records. Invalid time
throws a RangeError and must abort the transaction.
The owner of each authority change must apply it to every affected board
in the same transaction as the appropriate G, B or M increase. For mapping
changes, include every recipient for whom retained mapped read cannot be
established. Leaving moderated mode, a new lineage and lockdown clear the whole
board. `cleanup` deliberately does not increment a counter: the owning change
must do so exactly once. Removing an unmapped role alone advances M without
voiding grants. Lifting a restriction or lockdown never restores a grant.

`generation` checks G+B+M for unsigned 64-bit overflow; callers use B=0 for
guild actions. `retireMember` computes the deletion floor, returning null on
exhaustion; deletion must still proceed while the affected scope is fenced.
Restore high-water reconciliation, evidence update processing, expirations
sweeping, and transaction-wide generation advancement remain integration work.
Expiry is enforced by `activeGrant` without requiring a sweep. Mode, lineage,
restrictions, receipt handling, object checks, write and release fences must
also be enforced by consumers. No Discord, database or socket behavior is
proven by these functions.

## First administrator and mapping recovery

`mappingTransition` and `inspectRecovery` model ADR 0110 D3 and D4 as pure
transaction-fence rules. Setup can map roles held by the eligible invoker;
routine mapping changes cannot touch any role the actor holds. Recovery is a
24-hour delayed replacement confirmed by its original proposer, before the
seven-day expiry. This ADR rule takes precedence over the brief's general
no-self-approval wording. Recovery never changes other levels or lockdowns.

The caller must authenticate the signed guild interaction and installation,
prove current lifecycle, membership, session, strict role and owner/permission
evidence, and reconcile scoped receipts before invoking these helpers. All
context is server-derived. `discord.permissions` contains current role permission
strings, not interaction claims; `roleEvidence` records fresh scoped lookups.
The caller must supply trusted transaction time, action restrictions, and the
expected G+M from admission. `interaction` represents the full verified setup
interaction; `session` represents the applicable authenticated admission for
that interaction or the live session for other routes. These booleans do not
perform validation. An unavailable evidence source must fail closed. Setup
and recovery remain disabled until an evidence source is proven against real
Discord as required by ADR 0110.

Serialize each transition with membership changes and other policy writes;
atomically persist state, receipt and audit, plus generation and grant cleanup
across affected boards where required by ADR 0110 D5/D7. Do not persist a denied
result. A replay must return its original receipt subject to current visibility,
and protected results and recovery inspection need release-fence checks.
Unique proposal identities must not be reused. The interface is internal; it is
not a wire schema, database implementation, or proof of Discord behavior.
