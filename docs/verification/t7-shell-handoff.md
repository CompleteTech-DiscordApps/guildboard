# T7 shell states: contributor handoff

**Evidence level: repository-source walkthrough and local source checks.** This
walkthrough connects the versioned shell presentation states to the observable
markup in the standalone fixture. The fixture uses synthetic board content and
synthetic save outcomes. It does not establish server authorization, durable
receipts, Discord behavior, assistive technology behavior, or product acceptance.

The state names and transition requirements below are specified by the
[GB-T7.S1 v1 shell presentation contract](../workstreams/T7.md#versioned-state-and-errors).
That contract and [ADR 0400](../adr/0400-activity-interface.md) are marked
proposed in this checkout. Treat them as specified behavior for the handoff,
not as an accepted product decision. The [GB-T0.S1 system contract, revision
0.1](../specifications/GB-T0-S1-system-contract.md) was adopted under PR #481,
though its pinned header still says “proposed, not accepted and not an
implementation authorization.” It specifies the intended server authority,
accepted state, write commit and protected read release; the fixture does not
implement those server fences.

## Follow one synthetic note

Open [`research-fixtures/t7-shell/index.html`](../../research-fixtures/t7-shell/index.html)
as a local file. Start with `Planning note`, horizontal position `20`, and
accepted revision `0`. The `<dl>` in the Accepted note panel is the displayed
accepted snapshot. The labeled form fields are the editable draft. The shell's
`role="status"` reports save and access transitions; `role="alert"` reports
actionable field or save errors. The source-level walkthrough checks are in
[`test_t7_shell_handoff.py`](../../tests/verification/test_t7_shell_handoff.py).

| Step | What the user does | Accepted snapshot and draft | Observable feedback and focus | Evidence boundary |
| --- | --- | --- | --- | --- |
| Invalid input | Change note text to empty and submit, or enter a position outside 0–100 / not a whole number. | Accepted note remains `Planning note`, `20`, revision `0`. Draft remains editable. | The relevant field gets `aria-invalid`, points to the alert with `aria-describedby`, and receives focus. No operation is created. | Input validation and markup are implemented by the synthetic fixture. Server validation is governed by T0.S1 and is not exercised here. |
| Valid submission | Enter `Review queue` and `35`, then submit. | Accepted values and revision remain unchanged while the form values hold the draft. The fixture freezes an operation envelope with operation ID, board, lineage, base revision and payload. | Status announces a pending simulated receipt. Inputs become read-only and Save becomes `aria-disabled`. | The fixture's pending operation is in-memory simulation, not a durable command. |
| Interruption | While pending, choose **Interrupt connection**. | Accepted snapshot and frozen draft/operation remain unchanged. | Status says the outcome is unknown. On **Reconnect**, status offers retry; submitting again reuses the original operation. | The same-operation retry is a specified T7 behavior and locally simulated. Transport reconnect and reconciliation are not established. |
| Definitive rejection | While pending, choose **Return confirmed rejection**. | Accepted values and revision stay unchanged; the entered draft remains available for correction. The fixture clears its pending operation so a corrected submission is a new synthetic attempt. | Alert explains the simulated rejection. Inputs are editable again; focus is not moved by the rejection handler. | Only the fixture path is exercised. T7 specifies preservation for a definitive precommit rejection; runtime classification of a rejection remains server/consumer work. |
| Matching accepted receipt | Start another valid submission and choose **Return accepted receipt**. | Only the matching synthetic receipt advances the accepted snapshot, to revision `1`, and the accepted panel and form are refreshed from the new values. | Status announces the simulated saved revision. Background receipt handling does not move focus. | The fixture checks a matching mock receipt. T0.S1 requires durable acceptance and authorized release before a real saved claim. |

The dialog provides a second focus example: opening Board details moves focus to
Close. On confirmed **write loss**, the readable accepted note remains
available and the shell changes to viewer feedback; read navigation remains.
An in-flight synthetic receipt can still settle as view-only saved feedback.
This is distinct from **read loss**: the fixture clears accepted values and
draft fields, hides the workspace and skip link, closes the dialog, and focuses
the safe status. A late receipt is ignored. Read loss withdraws protected
content; write loss alone does not remove authorized read access.

The markup and handlers behind these differences are in the fixture's
`lose-write`, `lose-read`, `receiveReceipt`, and `showAccepted` functions. The
broader contract requires current scoped policy checks for every protected
mutation and release. Local markup cannot prove those checks.

## Exercises and evidence

- Run the local browser automation with the repository's documented Node 24
  command in [T7's offline fixture instructions](../workstreams/T7.md#offline-fixture-and-remaining-acceptance).
  The browser runner asserts rendered text, focus, dialog behavior, synthetic
  receipt branches and the browser accessibility tree. This is automated
  fixture evidence; it is not a human screen-reader or physical-input result.
- Use the existing [outline drafts exercise](t7-outline-drafts.md) and
  [outline permission-recovery exercise](t7-outline-permission-recovery.md)
  for the semantic outline and permission/reconnect scenarios. They are
  exercises, not claims that a human completed them.
- For manual keyboard and assistive technology observations, use
  [T7 accessibility scenarios](t7-accessibility-scenarios.md) with an actual
  supported client and AT. Record client, OS, device, AT/version, task, observed
  announcement, focus result and issue link below. No such manual observation
  is recorded here. Discord and device behavior remain unproven.

### Blank observation sheet

| Field | Observation |
| --- | --- |
| Date / observer |  |
| Build or fixture revision |  |
| Client / OS / device |  |
| Assistive technology and version |  |
| Scenario and starting access |  |
| Action performed |  |
| Visible status and accepted revision |  |
| Announcement heard |  |
| Focus before / after |  |
| Draft retained or cleared |  |
| Result / issue link |  |

## Focused source check

From the repository root, run:

```sh
python3 -I -m unittest discover -s tests/verification -p test_t7_shell_handoff.py -v
```

These standard-library tests check that this walkthrough's local references
resolve, that its described branches are present in the cited T7 contract and
fixture, and that an unrelated or stale receipt cannot be presented as a
successful save by the documented gate. They do not run the browser, call a
server, execute a manual AT task, or approve the proposed T7 contract. Hosted
CI, real Discord clients, backend authorization and receipt integration, and
manual assistive technology evidence remain pending with their owners.
