# T7 manual access-change walkthrough

This is a pending human keyboard and screen reader exercise for [GB-T7.R1 (#228)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/228). It extends [SR4 and K2](t7-accessibility-scenarios.md) with a transition from editor to viewer. The [local shell fixture](../../research-fixtures/t7-shell/index.html) and its [handlers and browser cases](../../research-fixtures/t7-shell/shell.test.mjs) are the source for these synthetic expectations. They do not prove real Discord, server authorization, durability or assistive technology behavior.

## Setup

Check out the revision under review and record the full `git rev-parse HEAD`, `git status --short`, and any diff or artifact hash. Open the linked fixture as a local file in a fresh browser tab with JavaScript enabled, no query and no fragment. Use synthetic content only. Begin each run in a fresh tab: the editor starts at Sample board, Editor, Planning note, position 20, revision 0, and “Ready to edit.”

Run once with keyboard only and again with a real screen reader and keyboard, recording OS, browser, AT and versions, mode, viewport and zoom. Use Tab and Shift+Tab to reach controls, Enter or Space to activate buttons, and normal screen reader browse and interaction modes as needed. The simulation buttons are in **Simulated outcomes** after the form; navigate to them explicitly. Activating a button normally puts keyboard focus on that button, so do not assume focus remains in the form. Record actual focus and visible focus at each transition, and the exact speech, timing, interruptions or absence of speech. Status and alert text below are expected visible/live-region content, not guaranteed spoken output. If the fixture, keyboard or AT cannot reach an action, stop that run and mark BLOCKED with the step and reason; do not substitute script or developer tools for the human action.

## Common interrupted save

1. In a fresh editor, Tab to **Note text**, replace it with `Review note`; Tab to **Horizontal position**, replace 20 with `35`. Expect “Unsaved draft.” Accepted note remains Planning note, 20, revision 0.
2. Tab to **Save note** and activate it. Expect “Waiting for a simulated receipt.” The submitted values remain in the now read-only fields; accepted values and revision remain unchanged. No saved claim is warranted.
3. Tab to **Interrupt connection** and activate it. Expect “Connection interrupted. Save outcome unknown.” Accepted values remain Planning note, 20, revision 0; the draft remains Review note, 35. Record focus and actual announcement.
4. Navigate to **Confirm loss of write access** and activate it. Expect Viewer and “View only. Connection interrupted. Save outcome unknown.” The form retains Review note, 35 as read-only, Save note is unavailable, and accepted values remain Planning note, 20, revision 0. Board details and reading navigation remain available. Record where focus actually lands; the handler moves focus to Board details only if focus was in the form when loss occurred, which this button activation does not establish.
5. Navigate to **Reconnect** and activate it. Expect “View only. Waiting for a simulated receipt.” This is view-pending reconciliation, not permission to retry a write. The draft remains read-only and accepted values remain Planning note, 20, revision 0. Record focus and actual speech. Continue to exactly one outcome below.

## Acceptance run

After the common steps, navigate to **Return accepted receipt** and activate it. Expect “Saved revision 1 (simulated). View only. Editing requires the editor role.” Accepted note becomes Review note, 35, revision 1; the form displays those accepted values and stays read-only, with Save note unavailable. Record actual focus and announcement, including any missing or misleading speech. This is a simulated receipt, not proof of a durable server save.

## Rejection run

Start in a fresh tab and repeat all common steps. Navigate to **Return confirmed rejection** and activate it. Expect status “View only. Editing requires the editor role.” and alert “The simulated save was rejected. Editing requires the editor role.” Accepted note remains Planning note, 20, revision 0; the retained draft is Review note, 35 in read-only fields, and Save note remains unavailable. Record focus and actual status and alert announcements separately. Do not treat the draft as accepted or instruct the viewer to resubmit it.

## Read-loss run

Start again in a fresh editor tab. Enter Review note and 35, activate **Save note**, and check the pending status and unchanged accepted Planning note, 20, revision 0. Navigate to **Confirm loss of read access** and activate it with the pending operation. Expect “Board unavailable.” and focus on that safe status. The board name and role are withdrawn, Board details and workspace are hidden, and accepted values and draft fields are cleared from the visible and accessible view. Check navigation and record actual focus and announcements; do not assume cleared values were saved or rejected.

The simulation panel remains visible. Navigate to **Return accepted receipt** and activate it to attempt the late simulated receipt; it is marked unavailable but remains a focusable fixture button. Expect the board to remain unavailable, protected content hidden and no saved revision or receipt disclosure. Record whether keyboard/AT can reach and activate it, its announced availability, focus and actual speech. If the AT prevents the activation, mark this step BLOCKED and record why; do not claim the late receipt was tested.

## Observation record

Copy for each run and input method. Leave unperformed observations blank and use NOT RUN or BLOCKED as appropriate; a mismatch is FAIL and needs a defect with reproduction. Human verification is pending.

```text
Run: acceptance / rejection / read-loss
Date and tester:
Full revision and clean/dirty state or artifact hash:
OS and device; browser and version; viewport and zoom:
Keyboard; screen reader, version, mode and settings (or none):
Step and action actually performed:
Expected status, alert, accepted values, revision and draft:
Observed status, alert, accepted values, revision and draft:
Observed focus and visible focus after each action:
Actual announcement, timing and interruption or absence:
Outcome: PASS / FAIL / BLOCKED / NOT RUN
Blocked reason or defect link, owner and redacted reproduction:
```

UX & Accessibility must perform and review the human runs; the Discord environment owner and consuming teams must provide real client, device and integrated-system evidence. Independent review and hosted CI remain pending. This exercise does not establish accessibility acceptance or real revocation behavior.
