"""Synthetic source ordering checks for the ADR 0100 membership decision."""

import unittest

from evidence_fence import EvidenceFence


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

        # B publishes the transfer even though the member being refreshed cannot view B.
        channel_b = self.fence.refresh("former-owner", "channel-b", owner=(101, "new-owner"))
        self.assertFalse(self.fence.allows(channel_b, now=101))
        self.assertFalse(self.fence.allows(cached, now=101))
        self.assertFalse(self.fence.allows(new_owner_cached, now=101))
        channel_a = self.fence.refresh("former-owner", "channel-a")
        self.assertFalse(self.fence.allows(channel_a, now=101))

        new_owner = self.fence.refresh("new-owner", "channel-a", roles=(102, frozenset()))
        self.assertTrue(self.fence.allows(new_owner, now=102))
        old_owner = self.fence.refresh("former-owner", "channel-a", owner=(103, "former-owner"))
        self.assertFalse(self.fence.allows(old_owner, now=103))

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

    def test_ownership_read_counts_toward_the_evidence_deadline(self):
        evidence = self.fence.refresh(
            "owner", "channel-a", roles=(120, frozenset()), owner=(100, "owner")
        )
        self.assertTrue(self.fence.allows(evidence, now=129))
        self.assertFalse(self.fence.allows(evidence, now=130))
