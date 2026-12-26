"""Regression checks for the proposed T6 documentation and protocol handoff."""

import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
ADR_PATH = ROOT / "docs/adr/0202-modes-and-presentation.md"


class T6AdrTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.adr = ADR_PATH.read_text(encoding="utf-8")
        cls.workstream = (ROOT / "docs/workstreams/T6.md").read_text(encoding="utf-8")

    def test_moderation_audit_respects_the_closed_t9_event(self):
        security = self.adr.split("### Security effects", 1)[1].split("### Short interfaces", 1)[0]
        audit = "\n".join(line for line in security.splitlines() if re.search(r"\baudit\b", line, re.I))
        self.assertNotRegex(audit, r"\b(?:guildId|boardId|lineageId|actorUserId|targetUserId|oldMode|newMode|presentationEpoch)\b")
        self.assertIn("closed `AuditEventV1`", audit)
        self.assertIn("opaque `actorRef`", audit)
        self.assertIn('`{kind: "board", guildRef, boardRef}`', audit)
        self.assertRegex(audit, r"registered `action`.*`outcome`.*allowed `reason`")
        self.assertRegex(audit, r"target.*transition.*reviewed T9 extension")
        case = self.adr.split("`T08` (", 1)[1].split("`T09` (", 1)[0]
        self.assertRegex(case, r"`grant`.*`accepted`.*`completed`.*`policyGeneration`")
        self.assertRegex(case, r"`targetUserId`.*validation fails.*no grant.*no outbox")

    def test_live_release_rechecks_queued_scope(self):
        fence = next((line for line in self.adr.splitlines() if "**Live release**" in line), "")
        self.assertRegex(fence, r"mode snapshot.*presentation update.*viewport frame.*current read access.*active .*lineageId")
        self.assertRegex(fence, r"viewport.*active .*presentationEpoch.*drop")
        self.assertRegex(fence, r"Serialize.*transport handoff.*restore cutover.*presentation controls")
        self.assertRegex(self.adr, r"Queued release.*restore.*same numeric epoch.*reassignment.*no stale bytes")

    def test_reassignment_resets_every_follower_state(self):
        for state in ("Following", "BrokenAway", "Unfollowed"):
            with self.subTest(state=state):
                self.assertRegex(
                    self.adr, rf"{state} --> Unfollowed .*Presenter reassigned.*install E'"
                    r".*clear old cache and watermark.*personal",
                )
        self.assertRegex(self.adr, r"Unfollowed handoff.*Follow before Bob.*personal.*Alice.*Bob.*seq = 0")

    def test_shutdown_epoch_is_reserved(self):
        rows = [line.split("|") for line in self.adr.splitlines() if "| Moderator sets presenter " in line]
        self.assertEqual(len(rows), 3)
        for row in rows:
            self.assertIn("presentationEpoch < 2^64 - 2", row[3])
            self.assertIn("DEPENDENCY_UNAVAILABLE", row[5])
        self.assertRegex(self.adr, r"Reserve .*2\^64 - 1.*off.*unrelated")
        self.assertRegex(
            self.adr, r"Last active epoch.*2\^64 - 2.*expiry.*moderator stop.*read revocation"
            r".*restart.*off.*2\^64 - 1.*no further designation",
        )

    def test_changed_guide_claims_await_review(self):
        guide = (ROOT / "docs/board-user-guide.md").read_text(encoding="utf-8")
        register = ROOT / "docs/evidence/GB-T13-02-02-T1-guide-claims.json"
        entries = json.loads(register.read_text(encoding="utf-8"))["guides"]
        for anchor in ("lock-and-modes", "join-and-draw"):
            with self.subTest(anchor=anchor):
                entry, = (item for item in entries if item["claimId"] == anchor)
                self.assertEqual(entry["claimStatus"], "unresolved")
                self.assertEqual(entry["followUpIssue"], "GB-T13.02.02.V1")
                self.assertIn(f"[{anchor}](#{anchor}) | unresolved |", guide)
                section = guide.split(f'id="{anchor}"')[1].split("<a id=")[0]
                self.assertIn("**Unresolved ·", section)
                self.assertIn(entry["revision"], guide)
        self.assertRegex(" ".join(guide.split()), r"lock-and-modes.*join-and-draw.*historical.*owner and consumer review")

    def test_mode_matrix_requires_t2_edit_authority(self):
        matrix = self.adr.split("#### Matrix A:", 1)[1].split("#### Matrix B:", 1)[0]
        cases = {
            "Viewer (read-only": ("Deny", "Deny", "Deny"),
            "Writer (mapped T2 edit capability": ("Allow", "Deny", "Deny"),
            "Moderator or administrator (no mapped edit capability": ("Deny", "Deny", "Deny"),
            "Moderator or administrator with both": ("Allow", "Allow", "Deny"),
            "Member with an active scoped T2 grant": (None, "Allow", "Deny"),
        }
        for role, expected in cases.items():
            with self.subTest(role=role):
                row = next((line for line in matrix.splitlines() if line.startswith(f"| {role}")), "")
                decisions = tuple(
                    cell.strip().split("**")[1] if "**" in cell else None
                    for cell in row.split("|")[2:5]
                )
                self.assertEqual(decisions, expected)
                self.assertIn("**Deny** (`FORBIDDEN`)", row.split("|")[-2])

        for doc in (self.adr, self.workstream):
            self.assertRegex(doc, r"- `open`: members with a mapped T2 edit capability")
        self.assertRegex(self.adr, r"`T01`.*read-only viewer.*`FORBIDDEN`.*writer.*\*\*accepted\*\*")
        self.assertRegex(self.adr, r"`T02`.*active grant matching.*\*\*accepted\*\*")

    def test_draw_grants_leave_moderation_controls_unchanged(self):
        matrix = self.adr.split("#### Matrix B:", 1)[1].split("## Contracts", 1)[0]
        header, _, *rows = [
            [cell.strip() for cell in line.strip("|").split("|")]
            for line in matrix.splitlines() if line.startswith("|")
        ]
        for role in header[1:4]:
            self.assertIn("without moderator authority", role)
        self.assertIn("with or without a draw grant", header[4])
        self.assertRegex(matrix, r"current T2 .*canModerateBoard.*action restrictions.*override")
        for action in ("View pending", "Approve / deny", "Change mode", "Set, replace"):
            with self.subTest(action=action):
                row, = (row for row in rows if row[0].startswith(action))
                self.assertEqual(
                    [cell.split("**")[1] for cell in row[1:5]],
                    ["Deny", "Deny", "Deny", "Allow"],
                )
        case = self.adr.split("`T02` (", 1)[1].split("`T03` (", 1)[0]
        self.assertRegex(case, r"direct grant.*moderator without mapped edit.*locks the board.*ends the grant")
        self.assertRegex(case, r"without moderation authority.*moderator explicitly barred.*`FORBIDDEN`.*unchanged")

    def test_grace_rejoin_hands_current_watermark_to_reloaded_presenter(self):
        resume = next(line for line in self.adr.splitlines() if "P` reconnects and rejoins board" in line)
        self.assertRegex(resume, r"retain .*presentationEpoch.*lastAdmittedSequence.*rejoin response")
        contract = self.adr.split("**Wire protocol (ADR 0200", 1)[1].split("2. **Identity", 1)[0]
        self.assertRegex(contract, r"rejoin response supplies.*presentationEpoch.*lastAdmittedSequence")
        self.assertIn("only to the rejoining presenter", contract)
        self.assertIn("`lastAdmittedSequence + 1`", self.adr)
        self.assertRegex(
            self.adr,
            r"Resume after iframe reload.*lastAdmittedSequence = 500.*seq <= 500.*seq = 501",
        )

    def test_connected_presenter_rejoin_hands_off_the_shared_watermark(self):
        connected_rejoin = next(
            (
                line for line in self.adr.splitlines()
                if line.startswith("| `presenting_connected` (`P`) | `P` rejoins board")
            ),
            "",
        )
        self.assertRegex(connected_rejoin, r"session, membership, and scoped read.*active `lineageId`")
        self.assertRegex(
            connected_rejoin,
            r"retain .*presentationEpoch.*lastAdmittedSequence.*stream scope, epoch, and watermark"
            r".*rejoin response.*protected release fence",
        )
        handoff = self.adr.split("**Wire protocol (ADR 0200", 1)[1].split("2. **Identity", 1)[0]
        for doc in (handoff, self.workstream):
            self.assertRegex(
                doc,
                r"every authenticated board rejoin.*`presenting_connected`.*`presenting_disconnected_grace`",
            )
        self.assertIn("read `lastAdmittedSequence` at the protected release fence, ordered with viewport admission", self.adr)
        self.assertRegex(
            self.adr,
            r"Reload before the old socket closes.*lastAdmittedSequence = 500"
            r".*without starting a grace timer.*second device.*before response release",
        )

    def test_presenter_handoff_fences_old_socket_after_release(self):
        publish = next(
            line for line in self.adr.splitlines() if "| Presenter `P` publishes viewport |" in line
        )
        self.assertIn("frame arrives on `publisherSocket`", publish.split("|")[3])
        self.assertRegex(
            self.adr,
            r"In the same serialized step, successfully release .* watermark .* transfer sole publishing authority",
        )
        self.assertIn("atomically transfer sole publishing authority", self.workstream)
        self.assertRegex(
            self.adr,
            r"After release the old socket sends `seq = 501` first and keeps sending"
            r".*Reject those frames without advancing the watermark"
            r".*deliver its `seq = 501` and subsequent fresh frames",
        )

    def test_request_actions_bind_to_a_specific_pending_request(self):
        self.assertRegex(
            self.adr,
            r"server-issued `requestId` that is never reused within the lineage"
            r".*At the serialized commit fence, approval, denial, and withdrawal must match",
        )
        for action in ("Withdraw own request", "Approve request", "Deny request"):
            with self.subTest(action=action):
                row = next(line for line in self.adr.splitlines() if f"| {action} |" in line)
                self.assertRegex(row.split("|")[3], r"matching `requestId`.*current `modeEpoch`")
        self.assertIn("exact pending `requestId` at commit", self.workstream)
        self.assertRegex(
            self.adr,
            r"Same-epoch replacement.*Withdraw A and submit Request B.*without changing"
            r" `modeEpoch` or `policyGeneration`.*delayed approval, denial, or withdrawal"
            r".*returns `CONFLICT`; B remains pending and no grant",
        )

    def test_document_restore_preserves_current_mode_in_a_fresh_epoch(self):
        self.assertIn('Moderated : "New board created (modeEpoch=0)"', self.adr)
        self.assertIn('RestoredMode : "Document restored (mode from current policy; modeEpoch=0)"', self.adr)
        for mode in ("open", "moderated", "locked"):
            self.assertIn(f'RestoredMode --> {mode.title()} : "Current mode is {mode}"', self.adr)
        self.assertRegex(
            self.adr,
            r"activates a new `lineageId`, preserves the current board mode from policy"
            r".*at `modeEpoch = 0`, increments `policyGeneration`, clears active grants and pending requests",
        )
        self.assertIn("Document restore carries the current board mode", self.workstream)
        self.assertRegex(
            self.adr,
            r"`T14`.*new lineage stays `open` with `modeEpoch = 0`.*mapped writer can still edit"
            r".*pending request and active grant.*both are cleared at cutover",
        )

    def test_follower_reconnect_reuses_only_an_authorized_same_stream_cache(self):
        self.assertRegex(
            self.adr,
            r"Following --> Unfollowed.*Authorized reconnect confirms same stream"
            r".*retain cache and watermark, restore personal, require explicit Follow",
        )
        self.assertRegex(
            self.adr,
            r"fresh authorized snapshot confirms the same active "
            r"`\(guildId, boardId, lineageId, presentationEpoch\)`.*retain both"
            r".*If the stream changes or ends, discard.*On read denial clear",
        )
        self.assertIn("authorized snapshot confirms the same guild, board, lineage", self.workstream)
        activity = (ADR_PATH.parent / "0400-activity-interface.md").read_text(encoding="utf-8")
        self.assertRegex(
            activity,
            r"viewport and its watermark hidden.*fresh authorized snapshot confirms the same guild, board, lineage"
            r".*requires an explicit Follow.*Discard the retained pair on read denial",
        )
        self.assertRegex(
            self.adr,
            r"Same-stream follower reconnect.*stationary.*in grace.*`seq <= 10` cannot change the cache"
            r".*Follow immediately displays the cached `seq = 10` viewport before any new frame",
        )

    def test_restart_closes_active_presentation_before_viewport_release(self):
        self.assertRegex(
            self.adr,
            r"On restart, end any persisted `presenting_connected` or "
            r"`presenting_disconnected_grace` state before releasing presentation state or admitting frames"
            r".*advance `presentationEpoch`.*stored deadline appears to be in the future",
        )
        self.assertIn("Restart recovery commits presentation off with an advanced epoch", self.workstream)
        self.assertRegex(
            self.adr,
            r"Restart recovery.*downtime longer than its original grace period"
            r".*reset the monotonic clock.*recovery to `off` with an advanced epoch"
            r".*before the original expiry.*previously connected",
        )

    def test_activity_and_user_guide_use_the_three_board_modes(self):
        activity = (ADR_PATH.parent / "0400-activity-interface.md").read_text(encoding="utf-8")
        link = re.search(r"\[GB-T6\.S1[^\]]*\]\(([^)]+)\)", activity)
        self.assertIsNotNone(link)
        self.assertEqual((ADR_PATH.parent / link[1]).resolve(), ADR_PATH)
        mode_list = re.search(r"`boardMode` \(`([^`]+)`\)", activity)
        self.assertIsNotNone(mode_list)
        self.assertEqual(set(re.findall(r'"([^"]+)"', mode_list[1])), {"open", "moderated", "locked"})
        self.assertIn("Offer Request to draw in `moderated`", activity)

        guide = (ROOT / "docs/board-user-guide.md").read_text(encoding="utf-8")
        controls = guide.split('id="lock-and-modes"', 1)[1].split('id="join-and-draw"', 1)[0]
        self.assertIn("board modes are open, moderated and locked.", controls)
        self.assertRegex(controls, r"In moderated mode, eligible participants can use\s+\*\*Request to draw\*\*")
        self.assertIn("Presentation has separate presenter and follow controls in all three modes.", controls)

    def test_offline_evidence_is_limited_to_behavior_the_model_exercises(self):
        client = self.adr.split("#### 3. Client-local", 1)[1].split("### Full permission", 1)[0]
        self.assertNotIn("proven in `experiments/t6-presentation`", client)
        self.assertIn("rejoin from the cached presenter view without a new frame", client)
        self.assertIn("stream isolation across guild and board switches", client)
        self.assertIn("Programmatic vs user movement (unproven by the model)", client)
        self.assertIn("disconnect grace, which the model does not implement", client)
        self.assertIn("Lineage isolation remains unproven by the model", client)

    def test_proposed_adr_is_indexed_with_both_issues(self):
        index = (ADR_PATH.parent / "README.md").read_text(encoding="utf-8")
        row = next(line for line in index.splitlines() if line.startswith("| `0202` |"))
        title = self.adr.splitlines()[0].removeprefix("# ADR 0202: ")
        self.assertIn(f"| [{title}]({ADR_PATH.name}) | Proposed |", row)
        self.assertEqual(re.findall(r"\]\(https://[^)]+/issues/(\d+)\)", row), ["196", "197"])

    def test_adr_index_is_one_continuous_table(self):
        index = (ADR_PATH.parent / "README.md").read_text(encoding="utf-8")
        table = index.split("## ADR index", 1)[1].split("| --- | --- | --- | --- |", 1)[1]
        for row in table.strip().split("\n"):
            self.assertRegex(row, r"^\| `[0-9]{4}` \|")

    def test_adr_index_lists_all_decisions_in_order(self):
        index = (ADR_PATH.parent / "README.md").read_text(encoding="utf-8")
        rows = re.findall(r"^\| `(\d{4})` \| \[[^\]]+\]\(([^)]+)\)", index, re.M)
        decisions = sorted(ADR_PATH.parent.glob("[0-9][0-9][0-9][0-9]-*.md"))
        self.assertEqual(rows, [(decision.name[:4], decision.name) for decision in decisions])


if __name__ == "__main__":
    unittest.main()
