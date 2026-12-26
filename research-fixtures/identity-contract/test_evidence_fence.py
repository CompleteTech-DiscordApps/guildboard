"""Synthetic source ordering checks for the ADR 0100 membership decision."""

import unittest

from evidence_fence import EvidenceFence
from model import MEMBERSHIP_MAX_AGE_SECONDS


class EvidenceFenceTest(unittest.TestCase):
    def setUp(self):
        self.fence = EvidenceFence({
            "channel-a": frozenset({"removed-role"}),
            "channel-b": frozenset({"retained-role"}),
        })

    def test_transfer_observed_in_channel_b_invalidates_owner_evidence_in_channel_a(self):
        cached = self.fence.refresh(
            "former-owner", "channel-a", roles=(100, frozenset()), owner=(100, "former-owner")
        )
        new_owner_cached = self.fence.refresh(
            "new-owner", "channel-b", roles=(100, frozenset({"retained-role"}))
        )
        self.assertTrue(self.fence.allows(cached, now=100))
        self.assertTrue(self.fence.allows(new_owner_cached, now=100))

        # An unverified change through B fences both owners, including cached access in A.
        channel_b = self.fence.refresh("former-owner", "channel-b", owner=(101, "new-owner"))
        self.assertFalse(self.fence.allows(channel_b, now=101))
        self.assertFalse(self.fence.allows(cached, now=101))
        self.assertFalse(self.fence.allows(new_owner_cached, now=101))
        self.assertFalse(self.fence.allows(self.fence.refresh("former-owner", "channel-a"), now=101))
        self.assertFalse(self.fence.allows(self.fence.refresh("new-owner", "channel-a"), now=101))
        self.assertTrue(self.fence.allows(self.fence.refresh("new-owner", "channel-b"), now=101))
        self.assertEqual(self.fence.removed_owners, set())

        # B can publish a verified transfer even when its own member cannot view B.
        self.fence.refresh(
            "former-owner", "channel-b", owner=(102, "new-owner"), owner_order_verified=True
        )
        self.assertFalse(self.fence.allows(self.fence.refresh("former-owner", "channel-a"), now=102))
        self.assertTrue(self.fence.allows(self.fence.refresh("new-owner", "channel-a"), now=102))
        self.assertEqual(self.fence.removed_owners, {"former-owner"})

    def test_stale_owner_outside_history_cannot_gain_access_or_record_a_removal(self):
        # The fixture starts after the current owner took over; the older tenure is unknown.
        prepared_write = self.fence.refresh(
            "current-owner", "channel-a", roles=(100, frozenset()), owner=(100, "current-owner")
        )
        queued_release = self.fence.refresh("current-owner", "channel-b")
        self.assertTrue(self.fence.allows(prepared_write, now=100))
        self.assertTrue(self.fence.allows(queued_release, now=100))

        for now, reported_owner in ((101, "older-owner"), (102, "current-owner"), (103, "older-owner")):
            with self.subTest(now=now, reported_owner=reported_owner):
                self.fence.refresh(
                    "older-owner", "channel-b", roles=(now, frozenset()), owner=(now, reported_owner)
                )
                self.assertFalse(self.fence.allows(prepared_write, now=now))
                self.assertFalse(self.fence.allows(queued_release, now=now))
                for member in ("current-owner", "older-owner"):
                    for channel in ("channel-a", "channel-b"):
                        self.assertFalse(self.fence.allows(self.fence.refresh(member, channel), now=now))
                self.assertEqual(self.fence.owner, "current-owner")
                self.assertEqual(self.fence.removed_owners, set())

        confirmed = self.fence.refresh(
            "current-owner", "channel-a", owner=(104, "current-owner"), owner_order_verified=True
        )
        self.assertTrue(self.fence.allows(confirmed, now=104))
        self.assertFalse(self.fence.allows(prepared_write, now=104))
        self.assertFalse(self.fence.allows(self.fence.refresh("older-owner", "channel-b"), now=104))
        self.assertEqual(self.fence.removed_owners, set())

    def test_later_request_with_pre_removal_roles_cannot_restore_access(self):
        original_roles = frozenset({"removed-role", "retained-role"})
        cached = self.fence.refresh(
            "member", "channel-a", roles=(100, original_roles), owner=(100, "owner")
        )
        self.assertTrue(self.fence.allows(cached, now=100))

        self.fence.refresh("member", "channel-b", roles=(101, frozenset({"retained-role"})))
        self.assertFalse(self.fence.allows(cached, now=101))

        # An interaction requesting fresh evidence also reaches the shared fence.
        reread = self.fence.refresh("member", "channel-a", roles=(102, original_roles))
        self.assertFalse(self.fence.allows(reread, now=102))
        repeated = self.fence.refresh(
            "member", "channel-a", roles=(135, original_roles), owner=(135, "owner")
        )
        self.assertFalse(self.fence.allows(repeated, now=135))
        self.assertTrue(self.fence.allows(self.fence.refresh("member", "channel-b"), now=135))

        other = self.fence.refresh("other-member", "channel-a", roles=(136, original_roles))
        self.assertTrue(self.fence.allows(other, now=136))

    def test_overlapping_role_reads_fence_prepared_writes_and_queued_releases_across_channels(self):
        retained = frozenset({"retained-role"})
        original = retained | {"removed-role"}
        grant = (103, original)
        removal = (102, retained)
        for first, second in ((grant, removal), (removal, grant)):
            with self.subTest(grant_completes_first=first == grant):
                fence = EvidenceFence({
                    "channel-a": frozenset({"removed-role"}),
                    "channel-b": frozenset({"removed-role"}),
                    "independent": retained,
                })
                prepared_write = fence.refresh(
                    "member", "channel-a", roles=(100, original), owner=(100, "owner")
                )
                queued_release = fence.refresh("member", "channel-b")
                self.assertTrue(fence.allows(prepared_write, now=100))
                self.assertTrue(fence.allows(queued_release, now=100))

                write_during_overlap = fence.refresh(
                    "member", "channel-a", roles=first, completed_at=104
                )
                release_during_overlap = fence.refresh("member", "channel-b")
                self.assertEqual(fence.allows(write_during_overlap, now=104), first == grant)
                self.assertEqual(fence.allows(release_during_overlap, now=104), first == grant)

                channel_b = fence.refresh("member", "channel-b", roles=second, completed_at=105)
                self.assertFalse(fence.allows(prepared_write, now=105))
                self.assertFalse(fence.allows(queued_release, now=105))
                self.assertFalse(fence.allows(write_during_overlap, now=105))
                self.assertFalse(fence.allows(release_during_overlap, now=105))
                self.assertFalse(fence.allows(channel_b, now=105))
                self.assertFalse(fence.allows(fence.refresh("member", "channel-a"), now=105))

                still_disputed = fence.refresh("member", "channel-b", roles=(106, original))
                self.assertFalse(fence.allows(still_disputed, now=106))
                self.assertTrue(fence.allows(fence.refresh("member", "independent"), now=106))

    def test_first_seen_role_after_absence_needs_provider_order_across_channels(self):
        retained = frozenset({"retained-role"})
        grant = frozenset({"removed-role"})
        fence = EvidenceFence({"a": grant, "b": grant, "independent": retained})
        for now in (100, 101):
            denied = fence.refresh("member", "b", roles=(now, retained), roles_only=True)
            self.assertFalse(fence.allows(denied, now=now))

        # A consistent but older snapshot arrives without any overlapping request.
        snapshot = retained | grant
        for now in (103, 104, 135):
            stale = fence.refresh("member", "a", roles=(now, snapshot), roles_only=True)
            self.assertFalse(fence.allows(stale, now=now))
            self.assertFalse(fence.allows(fence.refresh("member", "b", roles_only=True), now=now))
            self.assertTrue(fence.allows(fence.refresh("member", "independent", roles_only=True), now=now))

        verified = fence.refresh(
            "member", "b", roles=(136, snapshot), roles_only=True, roles_order_verified=True
        )
        self.assertTrue(fence.allows(verified, now=136))
        self.assertTrue(fence.allows(fence.refresh("member", "a", roles_only=True), now=136))
        self.assertFalse(fence.allows(stale, now=136))
        fence.refresh("member", "a", roles=(137, retained), roles_only=True)
        self.assertFalse(fence.allows(verified, now=137))
        replay = fence.refresh("member", "b", roles=(138, snapshot), roles_only=True)
        self.assertFalse(fence.allows(replay, now=138))

    def test_delayed_role_read_also_checks_overlaps_before_the_latest_publication(self):
        no_roles = frozenset()
        with_role = frozenset({"removed-role"})
        self.fence.refresh("member", "channel-b", roles=(100, no_roles), owner=(100, "owner"))
        self.fence.refresh("member", "channel-b", roles=(101, no_roles), completed_at=102)
        accepted = self.fence.refresh(
            "member", "channel-a", roles=(103, with_role), completed_at=104,
            roles_order_verified=True,
        )
        self.assertTrue(self.fence.allows(accepted, now=104))

        delayed = self.fence.refresh("member", "channel-a", roles=(101, with_role), completed_at=105)
        self.assertFalse(self.fence.allows(accepted, now=105))
        self.assertFalse(self.fence.allows(delayed, now=105))

    def test_delayed_agreeing_role_read_preserves_the_accepted_version_and_deadline(self):
        for started_at in (100, 101):
            with self.subTest(started_at=started_at):
                fence = EvidenceFence(self.fence.view_roles)
                roles = frozenset({"removed-role", "retained-role"})
                prepared_write = fence.refresh(
                    "member", "channel-a", roles=(101, roles), owner=(101, "owner"), completed_at=102
                )
                queued_release = fence.refresh("member", "channel-b")
                delayed = fence.refresh("member", "channel-b", roles=(started_at, roles), completed_at=103)
                self.assertEqual(delayed, queued_release)
                verified = fence.refresh(
                    "member", "channel-b", roles=(started_at, roles), completed_at=104,
                    roles_order_verified=True,
                )
                self.assertEqual(verified, queued_release)
                deadline = 101 + MEMBERSHIP_MAX_AGE_SECONDS
                for evidence in (prepared_write, queued_release, delayed):
                    self.assertTrue(fence.allows(evidence, now=deadline - 1))
                    self.assertFalse(fence.allows(evidence, now=deadline))

    def test_delayed_role_loss_fences_old_evidence_and_preserves_independent_freshness(self):
        retained = frozenset({"retained-role"})
        prepared_write = self.fence.refresh(
            "member", "channel-a", roles=(101, retained | {"removed-role"}), owner=(101, "owner")
        )
        independent = self.fence.refresh(
            "member", "channel-b", roles=(100, retained), completed_at=102
        )
        self.assertFalse(self.fence.allows(prepared_write, now=102))
        self.assertFalse(self.fence.allows(self.fence.refresh("member", "channel-a"), now=102))
        deadline = 101 + MEMBERSHIP_MAX_AGE_SECONDS
        self.assertTrue(self.fence.allows(independent, now=deadline - 1))
        self.assertFalse(self.fence.allows(independent, now=deadline))

    def test_transfer_back_stays_fenced_until_verified_even_if_accepted_owner_reappears(self):
        no_roles = frozenset()
        self.fence.refresh(
            "former-owner", "channel-a", roles=(100, no_roles), owner=(100, "former-owner")
        )
        owner_write = self.fence.refresh(
            "current-owner", "channel-a",
            roles=(101, frozenset({"retained-role"})), owner=(101, "current-owner"),
            owner_order_verified=True,
        )
        self.assertTrue(self.fence.allows(owner_write, now=101))
        owner_release = self.fence.refresh("current-owner", "channel-b")
        self.assertTrue(self.fence.allows(owner_release, now=101))

        # Ownership has returned to the former owner, but this reply has no ordering proof.
        transfer_back = self.fence.refresh(
            "former-owner", "channel-b", owner=(102, "former-owner"), completed_at=104
        )
        self.assertFalse(self.fence.allows(transfer_back, now=104))
        self.assertFalse(self.fence.allows(owner_write, now=104))
        self.assertFalse(self.fence.allows(owner_release, now=104))
        self.assertFalse(self.fence.allows(self.fence.refresh("current-owner", "channel-a"), now=104))
        self.assertTrue(self.fence.allows(self.fence.refresh("current-owner", "channel-b"), now=104))

        overlapping = self.fence.refresh(
            "current-owner", "channel-a", owner=(103, "current-owner"), completed_at=105
        )
        self.assertFalse(self.fence.allows(overlapping, now=105))
        for now in (106, 107):
            with self.subTest(now=now):
                stale = self.fence.refresh("current-owner", "channel-a", owner=(now, "current-owner"))
                self.assertFalse(self.fence.allows(stale, now=now))
                self.assertFalse(self.fence.allows(self.fence.refresh("former-owner", "channel-a"), now=now))
                self.assertTrue(self.fence.allows(self.fence.refresh("current-owner", "channel-b"), now=now))
                self.assertEqual(self.fence.owner, "current-owner")
                self.assertEqual(self.fence.removed_owners, {"former-owner"})

        verified = self.fence.refresh(
            "former-owner", "channel-a", owner=(108, "former-owner"), owner_order_verified=True
        )
        self.assertTrue(self.fence.allows(verified, now=108))
        self.assertFalse(self.fence.allows(owner_write, now=108))
        self.assertFalse(self.fence.allows(self.fence.refresh("current-owner", "channel-a"), now=108))
        self.assertTrue(self.fence.allows(self.fence.refresh("current-owner", "channel-b"), now=108))
        self.assertEqual(self.fence.removed_owners, {"current-owner"})

    def test_disagreeing_overlapping_ownership_reads_do_not_confirm_a_transfer(self):
        no_roles = frozenset()
        self.fence.refresh("other-owner", "channel-a", roles=(100, no_roles))
        original = self.fence.refresh(
            "owner", "channel-a", roles=(100, no_roles), owner=(100, "owner"), completed_at=101
        )
        self.assertTrue(self.fence.allows(original, now=101))
        conflicting = self.fence.refresh(
            "other-owner", "channel-b", owner=(101, "other-owner"), completed_at=102
        )
        self.assertFalse(self.fence.allows(conflicting, now=102))
        self.assertFalse(self.fence.allows(original, now=102))
        current_owner = self.fence.refresh("owner", "channel-a", owner=(103, "owner"))
        self.assertFalse(self.fence.allows(current_owner, now=103))
        self.assertEqual(self.fence.removed_owners, set())

    def test_ownership_read_counts_toward_the_evidence_deadline(self):
        evidence = self.fence.refresh(
            "owner", "channel-a", roles=(120, frozenset()), owner=(100, "owner")
        )
        self.assertTrue(self.fence.allows(evidence, now=129))
        self.assertFalse(self.fence.allows(evidence, now=130))

    def test_delayed_owner_read_also_checks_overlaps_before_the_latest_publication(self):
        for prior_accepted in (True, False):
            with self.subTest(prior_accepted=prior_accepted):
                fence = EvidenceFence(self.fence.view_roles)
                if not prior_accepted:
                    # Even a disputed observation must remain in the overlap history.
                    fence.refresh("a", "channel-a", owner=(100, "a"))
                fence.refresh("b", "channel-b", owner=(101, "b"), completed_at=102)
                accepted = fence.refresh(
                    "a", "channel-a", roles=(103, frozenset()), owner=(103, "a"),
                    completed_at=104, owner_order_verified=True,
                )
                self.assertTrue(fence.allows(accepted, now=104))
                observation = fence.ownership
                removals = fence.removed_owners.copy()

                # The proof at 104 could not order this pending reply against B.
                delayed = fence.refresh("a", "channel-b", owner=(101, "a"), completed_at=105)
                self.assertFalse(fence.allows(accepted, now=105))
                self.assertFalse(fence.allows(delayed, now=105))
                self.assertGreater(delayed.owner_version, accepted.owner_version)
                repeated = fence.refresh("a", "channel-a", owner=(106, "a"))
                self.assertFalse(fence.allows(repeated, now=106))
                self.assertEqual(fence.ownership, observation)
                self.assertEqual(fence.removed_owners, removals)

                confirmed = fence.refresh(
                    "a", "channel-b", owner=(107, "a"), owner_order_verified=True
                )
                self.assertTrue(fence.allows(confirmed, now=107))
                self.assertFalse(fence.allows(accepted, now=107))
                self.assertFalse(fence.allows(delayed, now=107))

    def test_delayed_agreeing_owner_read_preserves_the_current_evidence(self):
        for start in (100, 101):
            for verified in (False, True):
                with self.subTest(start=start, verified=verified):
                    fence = EvidenceFence({"channel-a": frozenset()})
                    accepted = fence.refresh(
                        "owner", "channel-a", roles=(101, frozenset()),
                        owner=(101, "owner"), completed_at=102,
                    )
                    observation = fence.ownership
                    delayed = fence.refresh(
                        "owner", "channel-a", owner=(start, "owner"),
                        completed_at=103, owner_order_verified=verified,
                    )
                    self.assertEqual(delayed, accepted)
                    self.assertEqual(fence.ownership, observation)
                    deadline = 101 + MEMBERSHIP_MAX_AGE_SECONDS
                    self.assertTrue(fence.allows(accepted, now=deadline - 1))
                    self.assertFalse(fence.allows(delayed, now=deadline))

    def test_verified_owner_reply_can_resolve_a_conflict_or_transfer_despite_earlier_start(self):
        self.fence.refresh(
            "owner", "channel-a", roles=(101, frozenset()), owner=(101, "owner")
        )
        disputed = self.fence.refresh("owner", "channel-a", owner=(102, "other"))
        self.assertFalse(self.fence.allows(disputed, now=102))
        resolved = self.fence.refresh(
            "owner", "channel-a", owner=(100, "owner"), completed_at=103,
            owner_order_verified=True,
        )
        self.assertTrue(self.fence.allows(resolved, now=103))
        transferred = self.fence.refresh(
            "other", "channel-a", roles=(104, frozenset()), owner=(100, "other"),
            completed_at=104, owner_order_verified=True,
        )
        self.assertFalse(self.fence.allows(resolved, now=104))
        self.assertTrue(self.fence.allows(transferred, now=104))

    def test_owner_conflict_cannot_renew_accepted_ownership(self):
        deadline = 100 + MEMBERSHIP_MAX_AGE_SECONDS
        self.fence.refresh("member", "channel-b", owner=(100, "owner"))
        accepted = self.fence.ownership
        cached = self.fence.refresh(
            "member", "channel-b", roles=(deadline - 1, frozenset({"retained-role"}))
        )
        self.assertTrue(self.fence.allows(cached, now=deadline - 1))
        self.assertFalse(self.fence.allows(cached, now=deadline))
        for now, candidate in ((deadline, "other"), (deadline + 1, "owner")):
            disputed = self.fence.refresh("member", "channel-b", owner=(now, candidate))
            self.assertFalse(self.fence.allows(disputed, now=now))
            self.assertEqual(self.fence.ownership, accepted)
            self.assertNotEqual(disputed.owner_version, cached.owner_version)

        verified = self.fence.refresh(
            "member", "channel-b", owner=(deadline + 2, "owner"), owner_order_verified=True
        )
        self.assertTrue(self.fence.allows(verified, now=deadline + 2))
        self.assertFalse(self.fence.allows(cached, now=deadline + 2))

    def test_role_only_evidence_has_its_own_deadline_and_no_owner_override(self):
        deadline = 100 + MEMBERSHIP_MAX_AGE_SECONDS
        self.fence.refresh("owner", "channel-a", owner=(100, "owner"))
        independent = self.fence.refresh(
            "owner", "channel-b", roles=(deadline - 1, frozenset({"retained-role"})),
            roles_only=True,
        )
        no_role = self.fence.refresh("owner", "channel-a", roles_only=True)
        self.assertFalse(self.fence.allows(no_role, now=deadline - 1))
        self.assertTrue(self.fence.allows(independent, now=deadline))
        self.fence.refresh("owner", "channel-a", owner=(deadline, "other"))
        self.assertTrue(self.fence.allows(independent, now=deadline))
        self.assertFalse(self.fence.allows(independent, now=deadline - 1 + MEMBERSHIP_MAX_AGE_SECONDS))
