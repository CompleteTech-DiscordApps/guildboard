# GB-T13.02.02.V1 — Shared-device handoff rehearsal

**Evidence level: synthetic participant walkthrough. Product execution and acceptance: pending.** This exercise is for a participant leaving a shared device and a different participant returning under another Discord account or guild. It uses fictional labels and does not establish that Guildboard, Discord, or any client control behaves as described.

The board guide marks save and history and permission recovery as **planned**, and its board runtime and accessible-options claims as **unresolved**. Those statuses describe intended safeguards and outstanding proof; they are not evidence that an implementation currently provides a save indicator, identity switch, cache behavior, or access recovery. See the [guide claim register](../evidence/GB-T13-02-02-T1-guide-claims.json) and the guide's [save and history](../board-user-guide.md#save-and-history) and [permission recovery](../board-user-guide.md#permission-recovery) claims. ADR 0100 and ADR 0110 are the accepted identity and authorization decisions; their contracts do not prove a live workflow.

## Shared-device ground rules

Use only synthetic board labels and observations in this exercise. Do not copy account names, guild or board identifiers, private links, credentials, tokens, screenshots containing board content, or raw logs into a public note. Leaving a device does not establish that a session ended, an edit saved, or visible content disappeared. This walkthrough does not prescribe a sign-out control, cache clearing, browser cleanup, or a particular Discord setting.

At each stop, identify the current participant's account context and intended guild and board from an authorized, current source. A display name, familiar preview, prior participant's receipt, or a visible canvas alone does not prove the current identity, access, or board. If any of these cannot be established, stop before viewing, editing, or asking someone to expose protected board content.

## Scenario cards for a facilitator

All account, guild, board, and event labels below are invented. A facilitator can read one card at a time and ask the participant what they can establish, where they would stop, and what remains unproven. Do not run these prompts against real accounts or private board content.

### Card A — Leave with an unconfirmed save

**Setup:** Participant `Pine` makes synthetic edit `E-17` on `Guild-A / Board-A`. The screen appeared to accept an action, but no durable confirmation was observed before Pine needs to leave.

**Safe response:** Treat the result as unknown. Do not call it saved or failed, and do not submit a fresh copy. If an authorized, current session and board remain available, follow the documented reconciliation path for the original action and wait for an authoritative result. If they are not available, stop and leave the outcome unresolved for the responsible owner. Do not promise that a local draft can be recovered later.

**Intended safeguard:** The board guide says pending edits are not saved until durable acceptance is confirmed; an unknown outcome must be reconciled before retry. **Demonstrated here:** nothing about a product save indicator, stored receipt, local draft, or recovery path. The guide's `save-and-history` claim is planned and has no evidence in the claim register.

### Card B — A stale preview appears on return

**Setup:** Participant `Cedar` returns and sees a preview that resembles `Guild-A / Board-A`, but it may be a stale view left from the prior session.

**Safe response:** Do not infer that the preview is current or that it belongs to Cedar's account. First establish Cedar's current identity, intended guild and exact board through an authorized source. Do not act on the preview or disclose its contents while that context is unclear. If a verified current board cannot be opened, stop and ask an authorized organizer to confirm access and destination without revealing protected content.

**Intended safeguard:** Board reads are scoped to a verified session and currently authorized board; a preview or old receipt is not current-state proof. **Demonstrated here:** no cache invalidation, preview refresh, client cleanup, or freshness behavior. The board runtime claim is unresolved.

### Card C — Reconnect as a different identity

**Setup:** Cedar reconnects using a different synthetic Discord account, `Cedar-2`, and selects `Guild-B`. A prior participant's board may still be visible in the shared-device session.

**Safe response:** Stop before relying on any already-visible board state. Establish the identity and guild that the current session actually verifies, then establish that this identity can read the intended board. Treat a denial, unavailable identity result, ambiguous guild, or mismatched board as a stop condition. Never use the earlier participant's identity, receipt, or visible content to infer Cedar-2's access. If Cedar-2 cannot confirm the correct context, ask an authorized organizer for help without asking them to open or read the earlier board.

**Intended safeguard:** The accepted identity and authorization decisions require server-verified session identity and scoped board access on each reconnect. **Demonstrated here:** no actual Discord account-switch control, session invalidation behavior, reconnect behavior, or tenant isolation result. Those need implementation and approved verification.

### Card D — Organizer helps without the earlier board

**Setup:** Organizer `Oak` is asked to help Cedar confirm the right context, but Oak has no access to `Guild-A / Board-A`, where Pine's uncertain edit occurred.

**Safe response:** Oak can help Cedar identify the intended guild and board using information Cedar is authorized to see, or direct Cedar to the responsible owner. Oak must not request credentials, impersonate Pine, borrow Pine's session, or ask another person to reveal the earlier board. Oak's lack of access means Oak cannot verify the old edit or its contents. Keep the save outcome unresolved until an appropriately authorized owner can reconcile it.

**Intended safeguard:** Board visibility and write authority are scoped; a helper's access to one context does not authorize another. **Demonstrated here:** no real organizer workflow, support escalation, or access grant. Do not expand access just to make the exercise easier.

## Stop points and private reporting

Stop before opening or changing a board when current identity, guild, board identity, read permission, or the outcome of an earlier write is uncertain. Stop if content from the earlier participant is visible under the returning participant's context, if a denial appears to reveal protected content, or if the displayed guild or board does not match the intended context. Do not investigate by copying, exporting, sharing, or taking screenshots of that content.

Report unexpected visible content privately using the route in the repository's [security policy](../../SECURITY.md). Include the affected revision if known, a short description of what happened, and redacted evidence only. Do not post board content, account or guild identifiers, private links, credentials, tokens, or raw logs in an issue or this worksheet. If the private route is unavailable, use the maintainer contact method named in that policy and omit sensitive content from public channels.

## Redacted observation sheet

Record only what the observer is authorized to see. Use synthetic labels in a rehearsal. For a real observation, keep identifying details and any necessary protected evidence in the approved private reporting route, not in this sheet.

| Field | Redacted entry |
| --- | --- |
| Scenario card | A / B / C / D |
| Candidate revision and date | `[revision] / [date]` |
| Participant label | `[synthetic label]` |
| Intended guild and board | `[synthetic labels only]` |
| Context source checked | `[authorized source, no private link]` |
| Visible outcome | `[short, non-content description]` |
| Save result | `confirmed / rejected / unknown / not applicable` |
| Stop point reached | `[step; no board content]` |
| Unexpected content visible? | `yes / no / not checked` |
| Private report reference | `[restricted reference or none]` |
| Evidence still needed / owner | `[implementation or verification owner]` |

## Limits and handoff

The companion unittest checks that this walkthrough keeps all four scenarios, intended-versus-demonstrated wording, safe stops, privacy guidance, and local references. It does not execute a Guildboard workflow, inspect real board state, test a browser or Discord client, or establish participant acceptance. Product owners must provide an implemented candidate; the GB-T13.02.02.V1 verification owner and relevant identity, editor, persistence, and UX owners must execute and accept the applicable scenarios with approved synthetic fixtures and retain the exact candidate, environment, and results. Actual Discord, real devices, service behavior, and acceptance remain pending.

Run `python3 -B -m unittest discover -s tests/verification -p test_guide_shared_device.py -v` for the local documentation checks.
