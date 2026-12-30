# T7 request queue feedback: two moderator walkthrough

Stable ID: `GB-T7.02.02.V1`. Evidence level: offline synthetic walkthrough and consistency checks. This worksheet defines expected role-visible feedback for a human exercise; it records no actual interface, keyboard, screen-reader, server, Discord, or device result. These outcomes are not proven on a running product; expected statuses and focus destinations are prompts to observe.

The scenarios use the [T6 collaboration modes and grant lifecycle proposal](../adr/0202-modes-and-presentation.md) and the [T2 permission contract candidate](../workstreams/T2.md#gb-t2s1-permission-contract-v1-candidate) as synthetic inputs. Those documents are not accepted runtime decisions. In this worksheet, the facilitator supplies the specific grant, expiry, visibility, and race outcomes shown below; these examples do not set grant duration, moderator authority, or a new queue policy. Reconcile the observations with accepted T2/T6/T7 decisions before runtime acceptance. See the [moderation guide's drawing request section](../board-user-guide.md#drawing-requests) for the participant and moderator workflow.

## Purpose and setup

Use synthetic names and IDs only. One requester, Rowan, has read access to the `Studio` board and no edit capability or active grant. Two moderators, Mira and Sol, can review that board's queue. Start in `moderated` mode with one pending request, `req-studio-41`, from Rowan. The test clock and board state are controlled by the facilitator. Do not infer behavior from a status string alone: note visible text, actual spoken output, action availability, the focused element, and whether content remains visible to each role.

A request announcement should identify the outcome and its effect on the current participant without exposing another board's queue, private moderation notes, or unnecessary requester details. Do not announce a grant as effective before confirmation. When an item disappears, focus should move to a surviving, labeled control or status in the same authorized view; if read access is lost, protected queue content should be withdrawn and focus should reach a safe unavailable status. Record the observed destination and speech rather than treating these expected outcomes as product facts.

## Walkthroughs

### 1. Pending request and concurrent review

1. Rowan submits `req-studio-41`. Before a decision, Rowan sees a pending status and no new edit capability. Mira and Sol each see the same pending request identity in the Studio queue.
2. Mira focuses the request row and opens its review controls. Sol selects that same request and approves it first. Use one serialized result: the approval is confirmed once and issues one scoped temporary grant.
3. Mira's later decision against the now-resolved request is stale. Mira refreshes the queue before any new action. Rowan sees approval feedback and the confirmed effective permission with its server-provided expiry. Neither moderator's approval action grants that moderator edit access.
4. Record where Mira's focus returns when the row resolves elsewhere. The row itself may no longer be a valid target; use a surviving queue heading, status, or next item in the same authorized queue. Record exact visible status and actual speech separately.

### 2. Withdrawal before review

1. Start with a new pending request, `req-studio-42`. Rowan withdraws it before either moderator acts.
2. Rowan sees the withdrawn outcome and still has no edit capability. Mira and Sol no longer see it as pending. There is no grant. If either moderator had the row focused, record the surviving focus target and whether the queue update was announced.

### 3. Expired grant

1. Start from a separately confirmed grant for Rowan on Studio. Advance the synthetic server clock past that grant's recorded expiry.
2. Rowan's effective edit capability is absent after expiry; the interface must not treat a locally cached grant as current. Record the expiry feedback and focus while drawing controls become unavailable.
3. Mira and Sol may observe only the authorized queue or grant state supplied to their roles. Record what each can actually see; do not assume a grant audit or private history is exposed in the UI. Expiry is based on server time. This step does not choose a duration or renewal rule.

### 4. Board read loss while a queue item has focus

1. Begin with a pending Studio request `req-studio-43`. Mira focuses its queue item. Then remove Mira's Studio board read access in the synthetic state while Sol retains authorized access.
2. Mira's protected queue item and requester details are withdrawn. Focus returns to a safe queue-unavailable status or another surviving authorized control. Mira receives only a generic unavailable announcement and cannot act on the item.
3. Sol still sees the same pending request in Studio. Rowan sees only their own request status. Record each role separately; Mira's loss does not change Sol's or Rowan's authority.

### 5. Similar labels on unrelated boards

1. Seed `req-studio-44` on board `board-studio` and `req-studio-45` on unrelated board `board-gallery`. Give both rows the same synthetic display label, “Poster review,” while keeping distinct board and request IDs.
2. Mira is authorized for Studio and Sol for Gallery. Each moderator sees and can identify only the request in their authorized board scope. Rowan sees their own Studio request only. Similar labels do not join the requests or transfer a decision, grant, announcement, or focus target across boards.

## Synthetic observation matrix

This JSON is the machine-checked synthetic fixture for the walkthrough above, not an accepted product contract. `request_status` describes the role's own status or queue view; it does not imply a server wire value. `can_see_request` and `can_edit` describe the synthetic state only. An empty/unknown permission state should be recorded as unavailable, never treated as an allow.

```json
{
  "timelines": [
    {
      "id": "pending",
      "boards": ["board-studio"],
      "request_id": "req-studio-41",
      "roles": {
        "requester": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "pending", "can_see_request": true, "can_edit": false, "focus_return": "request status", "announcement": "Request pending. Drawing is not enabled."},
        "moderator_a": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "pending", "can_see_request": true, "can_edit": false, "focus_return": "request row", "announcement": "One request is pending review."},
        "moderator_b": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "pending", "can_see_request": true, "can_edit": false, "focus_return": "request row", "announcement": "One request is pending review."}
      }
    },
    {
      "id": "concurrent_resolution",
      "boards": ["board-studio"],
      "request_id": "req-studio-41",
      "selected_request_id": "req-studio-41",
      "grant_count": 1,
      "roles": {
        "requester": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "approved", "can_see_request": true, "can_edit": true, "focus_return": "request status", "announcement": "Request approved. Confirmed drawing permission is available until the displayed expiry."},
        "moderator_a": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "resolved", "decision_result": "stale", "can_see_request": true, "can_edit": false, "focus_return": "queue heading", "announcement": "This request was resolved elsewhere. Refresh the queue before another decision."},
        "moderator_b": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "resolved", "can_see_request": true, "can_edit": false, "focus_return": "queue heading", "announcement": "Request approved. One temporary grant was confirmed."}
      }
    },
    {
      "id": "withdrawal",
      "boards": ["board-studio"],
      "request_id": "req-studio-42",
      "grant_count": 0,
      "roles": {
        "requester": {"board_id": "board-studio", "request_id": "req-studio-42", "request_status": "withdrawn", "can_see_request": true, "can_edit": false, "focus_return": "request status", "announcement": "Request withdrawn. Drawing is not enabled."},
        "moderator_a": {"board_id": "board-studio", "request_id": "req-studio-42", "request_status": "not in pending queue", "can_see_request": false, "can_edit": false, "focus_return": "queue heading", "announcement": "The pending queue changed."},
        "moderator_b": {"board_id": "board-studio", "request_id": "req-studio-42", "request_status": "not in pending queue", "can_see_request": false, "can_edit": false, "focus_return": "queue heading", "announcement": "The pending queue changed."}
      }
    },
    {
      "id": "expired_grant",
      "boards": ["board-studio"],
      "request_id": "req-studio-41",
      "basis": "server time",
      "roles": {
        "requester": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "grant expired", "can_see_request": true, "can_edit": false, "focus_return": "drawing status", "announcement": "Drawing permission expired. Editing is unavailable."},
        "moderator_a": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "resolved", "can_see_request": true, "can_edit": false, "focus_return": "queue heading", "announcement": "No pending request is available for review."},
        "moderator_b": {"board_id": "board-studio", "request_id": "req-studio-41", "request_status": "resolved", "can_see_request": true, "can_edit": false, "focus_return": "queue heading", "announcement": "No pending request is available for review."}
      }
    },
    {
      "id": "permission_loss",
      "boards": ["board-studio"],
      "request_id": "req-studio-43",
      "roles": {
        "requester": {"board_id": "board-studio", "request_id": "req-studio-43", "request_status": "pending", "can_see_request": true, "can_edit": false, "focus_return": "request status", "announcement": "Request pending. Drawing is not enabled."},
        "moderator_a": {"board_id": "board-studio", "request_id": "req-studio-43", "request_status": "unavailable", "can_see_request": false, "can_edit": false, "focus_return": "queue status", "announcement": "Board unavailable."},
        "moderator_b": {"board_id": "board-studio", "request_id": "req-studio-43", "request_status": "pending", "can_see_request": true, "can_edit": false, "focus_return": "request row", "announcement": "One request is pending review."}
      }
    },
    {
      "id": "similar_labels",
      "boards": ["board-studio", "board-gallery"],
      "requester_board_id": "board-studio",
      "other_board_id": "board-gallery",
      "requester_request_id": "req-studio-44",
      "other_request_id": "req-studio-45",
      "roles": {
        "requester": {"board_id": "board-studio", "request_id": "req-studio-44", "request_status": "pending", "can_see_request": true, "can_edit": false, "can_see_other_board_request": false, "focus_return": "request status", "announcement": "Request pending. Drawing is not enabled."},
        "moderator_a": {"board_id": "board-studio", "request_id": "req-studio-44", "request_status": "pending", "can_see_request": true, "can_edit": false, "can_see_other_board_request": false, "focus_return": "request row", "announcement": "One Studio request is pending review."},
        "moderator_b": {"board_id": "board-gallery", "request_id": "req-studio-45", "request_status": "pending", "can_see_request": true, "can_edit": false, "can_see_requester_request": false, "focus_return": "request row", "announcement": "One Gallery request is pending review."}
      }
    }
  ]
}
```

## Observation record

Use one copy per role, timeline, and input mode. Expected feedback above is not evidence of actual accessibility or runtime behavior.

```text
Timeline and role:
Date and observer:
Revision / build and environment:
Browser, OS, device, viewport and zoom:
Keyboard-only / screen reader and version:
Action and request ID actually used:
Expected visible status and available actions:
Observed visible status and available actions:
Expected focus return / observed focused element:
Expected announcement / actual speech, timing, interruption or absence:
Board and request scope checked:
Outcome: NOT RUN / PASS / FAIL / BLOCKED
Defect or blocked reason and owner:
```

## Outstanding checks

Actual Activity interface behavior, keyboard operation, screen-reader output, focus recovery, Discord desktop/web/iOS/Android behavior, server authorization and expiry, concurrent server decisions, and real board isolation remain **NOT RUN**. UX & Accessibility and the consuming T2/T6/T7 teams must run and record the applicable checks against an exact integrated revision and environment. This worksheet and its tests establish synthetic consistency only; they do not satisfy the blocked native prerequisites or issue acceptance.
