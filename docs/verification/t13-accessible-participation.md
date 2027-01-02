# GB-T13 accessible participation rehearsal

**Evidence level: synthetic documentary rehearsal. Product and participant
verification: pending.** This role-play follows one participant and a moderator
through a planned note change. It describes documented requirements and
synthetic fixture cases; it does not assert that Guildboard currently runs or
that any client or assistive technology is supported.

The provisional task comes from the [board guide's accessible alternatives](../board-user-guide.md#accessible-options), [drawing requests](../board-user-guide.md#drawing-requests), [save and history](../board-user-guide.md#save-and-history), and [permission recovery](../board-user-guide.md#permission-recovery). [ADR 0400](../adr/0400-activity-interface.md#5-accessibility-target-wcag-22-aa-and-object-outline-with-native-forms-as-the-canvas-alternative) records a proposed accessibility target and outline/form approach; its interaction and acceptance details remain subject to review and runtime verification. [ADR 0202](../adr/0202-modes-and-presentation.md) and [ADR 0201](../adr/0201-canvas-schema-adapter-undo.md) are also proposed; their request, revocation, and save details are not treated here as accepted product behavior.

## Roles and boundaries

- **Participant:** uses only their own current, authorized board view; reports observations without restricted content.
- **Moderator:** checks a scoped request and current policy within their authority. They do not lend access or ask the participant to borrow a login, role, grant, or session.
- **Guild administrator:** checks membership or role mapping when that is the question; a moderator does not infer those facts without authority.

If board identity or read status cannot be confirmed, stop. Do not inspect another board or use another person's access to infer what the participant can see. Keep credentials, private links, account/tenant identifiers, board content, and other restricted content out of reports. Never borrow another person's permissions or access.

## Current board

The participant confirms the intended guild and board through their own authorized session and establishes whether the current view is readable and editing is restricted. The moderator checks only the same scoped board and current mode/request facts available within their authority. If the board or read access is unavailable, stop without revealing whether an unknown or foreign board exists.

## Find and request a change

The participant navigates the planned semantic object outline and looks for a fictional note by available name/type and reading order. Do not infer meaning from freehand ink. In moderated mode, the participant requests permission to change the note with minimal wording, such as “I need to edit the note I can currently read.” The moderator checks the matching pending request and current policy, then approves or denies only if authorized. A request is not permission. If the note is unavailable in the authorized outline, report that it cannot be found; do not search another scope. A pending request, stale mode, or unavailable response is not a grant, and the participant does not submit a second request while the first is unresolved.

## Outcome and saved state

The participant waits for confirmed feedback. After approval, they verify current write authority before editing; after denial, they remain read-only. Any grant is scoped and temporary: expiry, revocation, lockdown, or a mode change can end it. The moderator communicates only the authorized outcome and a safe next step.

The participant makes one note change using an available accessible control. A local draft or pending status is not saved. Per the guide, call the change saved only after the service confirms durable acceptance. The proposed ADR details additionally require a matching authorized receipt for the displayed lineage; those details remain subject to decision review. On disconnect or unknown outcome, follow the guide's authorized reconciliation flow; do not send a fresh copy. A restored board requires current-state confirmation. These are documented requirements, not product observations; this rehearsal ran no save flow.

## Ask for help safely

The participant can say: “I can access the intended board, but I cannot complete the note-change task with the controls available to me. Can you describe an authorized alternative or route this to the person responsible for accessibility?” If they cannot safely read the board, omit its name and content and ask through an authorized channel for support. Do not paste the note, send a private board link, disclose another participant's information, or ask someone to lend a login, role, grant, or session. Assistance does not transfer access or permission.

## Keyboard-only and screen-reader rehearsal

These are prompts for a future manual run. The prompts and examples are not observed product behavior in any client.

**Keyboard-only:** Start without placing focus in the canvas. Tab through planned board navigation, mode/request controls, object outline, and native note form. Record order, visible focus, pointer-free activation, and focus return after closing a request dialog. During simulated revocation, record whether the protected view is withdrawn and focus reaches a safe surviving heading or permission explanation. A shortcut alone does not demonstrate keyboard coverage.

**Screen reader:** Read board and note through semantic headings, list items, labels, and form controls. Record announcements for board/read restriction, request state, moderator outcome, and save transition. Check that changes are announced without continuous cursor chatter and that restricted note text leaves the app-controlled accessible view after read access loss. A DOM snapshot or accessibility tree does not prove speech output or participant usability.

## Access revoked

If write access expires or is revoked while read remains, the participant stops editing and reports the restriction without note content. The moderator checks current scoped policy; the participant continues only with authorized read actions. A pending or unknown save remains unresolved and must not be copied into a new operation.

If read access is revoked, proposed ADR 0400 calls for withdrawing the displayed board, note, form, draft details, and protected announcements from the app-controlled view. Record whether a future candidate does this; this draft does not verify it. Do not use an earlier grant, another participant's account, or an old connection to restore access. A late receipt does not authorize revealing content. An authorized administrator can check membership when relevant; otherwise stop and use an approved support/security route. Information already perceived cannot be recalled.

## Drawing task without an accessible equivalent

The proposed semantic outline and forms address supported structured objects and note edits; they do not promise a non-canvas equivalent for every freehand or spatial drawing task. If a requested task has no verified accessible equivalent, explain that it cannot be completed through the currently available accessible path. Offer a text summary or an authorized person recording the participant's input only when the participant can safely provide it and the channel is authorized for that content. This does not transfer board access or editing permission, and the helper must not act as the participant or borrow credentials. Keep the task open for product/accessibility owners; do not call this equivalent authoring support.

## Evidence boundary

The local fixture is [`research-fixtures/t7-shell/shell.test.mjs`](../../research-fixtures/t7-shell/shell.test.mjs), with its synthetic shell in [`research-fixtures/t7-shell/index.html`](../../research-fixtures/t7-shell/index.html). Its tests exercise keyboard order, skip link and dialog focus, synthetic note editing and matching receipts, unknown save outcomes and retry identity, viewer/unavailable states, write/read loss, and late receipt suppression. The browser runner checks rendered state and an accessibility tree. This synthetic fixture does not verify product behavior or screen-reader speech, and it does not establish real service authorization, durable storage, moderator workflow, participant usability, or Discord/client support.

Future manual work remains with T3/T7 and the T13 verification owner: run the participant/moderator task on an approved product candidate and declared client/assistive-technology matrix; record exact revision, environment, steps, outcomes, and redacted evidence; report inaccessible tasks and defects. Screen-reader speech, real revocation, real durable save, Discord integration, and supported-client coverage remain unrun and not verified. The drawing fallback is a request for an authorized text summary or for an authorized person to record input; it is not equivalent authoring support.
