# T1 launch interruption worksheet

<a id="t1-launch-interruption-evidence"></a>

This worksheet defines offline scenarios for the Discord guide's
[SDK lifecycle claim](../discord-developer-guide.md#discord-sdk-lifecycle)
and [verification handoff claim](../discord-developer-guide.md#discord-verification-handoff).
It is preparation for GB-T12.01.02.T1 (#395), not browser or platform
acceptance. The guide pins `@discord/embedded-app-sdk` 2.5.0 and links the
[pinned archive/helper receipt](../research/t1-sdk-evidence.json) and
[T1 source assessment](../research/t1-discord-feasibility.md). Those inputs
record package declarations and bounded helper experiments; they do not run
the launch lifecycle, establish provider behavior, or show a real Discord
client. The guide's current lifecycle handoff remains unresolved.

## Scenario record

Each mock observation below is a proposed fixture record, not a result from an
executed Activity. A real-client observation must be captured independently
with the client build and environment identified. Keep the two evidence fields
separate even when one side has no observation.

| Stable checkpoint | Synthetic setup and client observation | Synthetic server observation | Mock evidence | Platform evidence | Still unknown | Actual-client verifier |
| --- | --- | --- | --- | --- | --- | --- |
| `launch-success-control` | Mock SDK reaches `ready`; authorization returns a synthetic code; the client submits a synthetic exchange and reaches a board-navigation checkpoint. | Fixture records the expected exchange request and a synthetic accepted response; no credential values are stored. | Proposed controlled-SDK sequence only; not run here. | Not collected. | Whether a registered Activity launches, the SDK becomes ready, the real exchange succeeds, and navigation works in a supported client. | T1 identity and T12 quality owners with the authorized Discord environment owner. |
| `cancel-before-sdk-ready` | Start launch, then cancel before the mocked `ready()` settles; record whether the client makes any authorization or exchange call. | Fixture should observe no exchange request for this case. | Proposed mock expectation only; not run here. | Not collected. | How real SDK startup, iframe closure, pending readiness and cancellation interact, including whether any provider or server work was already initiated. | T1 identity owner and T12 quality owner on each approved client. |
| `refuse-during-authorization` | After mock readiness, make the authorization operation refuse without assigning a provider error code; record the client state and whether it submits an exchange. | Fixture should observe no exchange request when no synthetic code is produced. | Proposed mock expectation only; not run here. | Not collected. | The real SDK/provider refusal shape, timing, user-facing behavior and whether any authorization transaction has server-visible effects. | T1 identity owner with the authorized Discord environment owner; T12 records the run. |
| `backend-response-lost` | Return a synthetic authorization code, submit one synthetic exchange, then drop the mocked backend response; record the client-visible pending/unknown state and whether a second request is emitted. | Fixture records the one request and its configured response-drop point. A local fixture cannot establish whether a real server committed or issued a session before transport loss. | Proposed mock sequence only; not run here. | Not collected. | The actual request/commit boundary, response-loss behavior, session issuance and safe reconciliation contract. No retry or recovery command is specified here. | T1 identity and T8 transport owners with T12, using the implemented service and an approved client. |
| `close-before-board-navigation` | Close the mocked Activity after the synthetic authorization/exchange checkpoint but before board navigation; record client cleanup and any later navigation attempt. | Fixture records requests observed before closure and whether any later request is made; it does not infer server rollback or session revocation. | Proposed mock expectation only; not run here. | Not collected. | Real close event timing, pending task/socket cleanup, server-side session lifetime and whether navigation can race with closure. | T1 identity and T12 quality owners on each approved client; T8 verifies server observations. |

## Evidence handling

Use the scenario IDs as stable claim anchors in retained test output. Record
the exact tested repository revision, fixture/runtime versions, command,
outcome and limitations. Put controlled-SDK observations only in `mock`
evidence and actual Discord observations only in `platform` evidence; an empty
platform field means no platform run was collected. Do not infer Discord
behavior from a mock, from SDK declarations, or from the research pin. Do not
include authorization codes, tokens, credentials or private identifiers in a
fixture or report.

The real launch, readiness, authorization, response-loss and closure behavior
remains unresolved until the T1/T12 owners run the cases on an approved
registered application and supported Discord clients, with server-side
observations from the implemented services. This worksheet does not complete
#395 or #428 and does not claim a runtime result.
