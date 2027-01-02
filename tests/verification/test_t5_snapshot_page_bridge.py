"""Synthetic capture and transfer observations supplied independently."""

from dataclasses import replace
from hashlib import sha256
import unittest
from unittest.mock import Mock, call, patch

from scripts.verification.t5_snapshot_cut import (
    AssetRef, AssetSetObservation, CaptureObservation, DocumentObservation,
    LineageObservation, PinObservation, Scope, inspect_capture,
)
from scripts.verification.t5_snapshot_page_bridge import (
    Bounds, TransferObservation, observe_captured_pages,
)
from scripts.verification.t12_snapshot_observations import Blob, Event
from scripts.verification.t12_snapshot_pages import (
    SnapshotIdentity, SnapshotPage, SnapshotPageAssembler, observe_pages,
)


PRIOR = -42
SCOPE = Scope('guild', 'board', 'lineage')
IDENTITY = SnapshotIdentity('guild', 'board', 'lineage', 7)
ASSETS = (AssetRef('image', 1, 'image-digest'), AssetRef('icon', 3, 'icon-digest'))


def capture(data=b'07', assets=ASSETS):
    return CaptureObservation(
        DocumentObservation(SCOPE, 7, 1, data, tuple(ref.asset_id for ref in assets)),
        LineageObservation(SCOPE, 7, 2),
        AssetSetObservation(SCOPE, 7, 3, assets),
        PinObservation(SCOPE, 7, 4, assets, 15, 30),
        read_started_at=10, read_ended_at=20, terminal_at=30, outcome='published',
    )


def transfer(data=b'07', identity=IDENTITY):
    return TransferObservation(
        identity=identity, declared_length=len(data), expected_digest=sha256(data).hexdigest(),
        document_version=1, assets=(AssetRef('icon', 3, 'icon-digest'),
                                    AssetRef('image', 1, 'image-digest')),
        pages=(SnapshotPage(identity, 1, data[1:]), SnapshotPage(identity, 0, data[:1])),
    )


def event(revision, data):
    return Event('guild', 'board', 'lineage', revision,
                 Blob(data, len(data), sha256(data).hexdigest()))


def reduce_scalar(value, data):
    return (0 if value is None else value) + int(data)


class SnapshotPageBridgeTests(unittest.TestCase):
    def setUp(self):
        self.capture = capture()
        self.transfer = transfer()
        self.tail = (event(8, b'5'), event(9, b'-1'))
        self.bounds = Bounds(max_pages=2, max_assets=2, max_events=2, max_bytes=5)
        self.reducer = Mock(side_effect=reduce_scalar)

    def observe(self, **changes):
        inputs = dict(capture=self.capture, transfer=self.transfer, events=self.tail,
                      target=9, expected=11, prior=PRIOR, reducer=self.reducer,
                      bounds=self.bounds)
        return observe_captured_pages(**{**inputs, **changes})

    def assert_refused(self, status, **changes):
        self.reducer.reset_mock()
        self.assertEqual(self.observe(**changes),
                         {'evidenceClass': 'fixture', 'status': status, 'visible': PRIOR})
        self.reducer.assert_not_called()

    def test_reversed_pages_and_ordered_tail_at_exact_limits(self):
        self.assertEqual(self.observe(),
                         {'evidenceClass': 'fixture', 'status': 'promoted', 'visible': 11})
        self.assertEqual(self.reducer.call_args_list,
                         [call(None, b'07'), call(7, b'5'), call(12, b'-1')])

    def assert_valid_transfer_alone(self, other, tail):
        self.assertEqual(other.declared_length, self.transfer.declared_length)
        assembler = SnapshotPageAssembler(other.identity, other.declared_length,
                                          other.expected_digest, max_length=5)
        for page in other.pages:
            self.assertEqual(assembler.add(page), 'accepted')
        standalone = observe_pages(assembler, tail, 9, 11, PRIOR, reduce_scalar,
                                   max_events=2, max_bytes=5)
        self.assertEqual(standalone, {'evidenceClass': 'fixture', 'status': 'promoted',
                                      'visible': 11})
        return standalone

    def test_valid_equal_size_substitution_even_with_equal_scalar(self):
        other = transfer(b'+7')
        standalone = self.assert_valid_transfer_alone(other, self.tail)
        self.assertEqual(self.observe(capture=capture(b'+7'), transfer=other), standalone)
        self.assert_refused('content_mismatch', transfer=other)

    def test_valid_adjacent_cut_with_its_own_tail_cannot_replace_the_capture(self):
        other = transfer(b'12', replace(IDENTITY, revision=8))
        tail = (event(9, b'-1'),)
        self.assert_valid_transfer_alone(other, tail)
        self.assert_refused('scope_mismatch', transfer=other, events=tail)

    def test_whole_transfer_must_match_each_cut_coordinate(self):
        for field, value in (('guild', 'other'), ('board', 'other'),
                             ('lineage', 'other'), ('revision', 6)):
            with self.subTest(field=field):
                other = transfer(identity=replace(IDENTITY, **{field: value}))
                self.assert_refused('scope_mismatch', transfer=other)

    def test_version_is_the_document_version_and_must_be_an_integer(self):
        for value in (2, 3, 4, True, 1.0, None):
            with self.subTest(value=value):
                self.assert_refused('version_mismatch',
                                    transfer=replace(self.transfer, document_version=value))

    def test_asset_identity_includes_version_and_digest_without_duplicates(self):
        image, icon = ASSETS
        bounds = replace(self.bounds, max_assets=3)
        for assets in ((replace(image, version=2), icon), (replace(image, version=True), icon),
                       (replace(image, digest='other'), icon), (replace(image, asset_id='x'), icon),
                       (image, image), (image,), (image, icon, image), (None, icon), None):
            with self.subTest(assets=assets):
                changed = replace(self.transfer, assets=assets)
                self.assert_refused('asset_mismatch', transfer=changed, bounds=bounds)

    def test_valid_empty_manifest_still_needs_a_pin(self):
        empty = capture(assets=())
        delivered = replace(self.transfer, assets=())
        bounds = replace(self.bounds, max_assets=0, max_events=0, max_bytes=2)
        inputs = dict(transfer=delivered, events=(), target=7, expected=7, bounds=bounds)
        self.assertEqual(self.observe(capture=empty, **inputs)['status'], 'promoted')
        self.assert_refused('invalid_capture', capture=replace(empty, pin=None), **inputs)

    def test_reject_bad_pin_or_unpublished_capture_before_assembly(self):
        pin = self.capture.pin
        abandoned = replace(self.capture, outcome='abandoned')
        stale = replace(self.capture.lineage, revision=6)
        self.assertTrue(inspect_capture(abandoned).valid)
        with patch('scripts.verification.t5_snapshot_page_bridge.SnapshotPageAssembler') as make:
            for invalid in (None, abandoned, replace(self.capture, pin=None),
                            replace(self.capture, pin=replace(pin, protected_until=29)),
                            replace(self.capture, pin=replace(pin, assets=ASSETS[:1])),
                            replace(self.capture, lineage=stale)):
                with self.subTest(capture=invalid):
                    self.assert_refused('invalid_capture', capture=invalid)
            make.assert_not_called()

    def test_mixed_board_or_conflict_aborts_even_after_complete_delivery(self):
        foreign = replace(IDENTITY, board='other')
        for extra, status in ((SnapshotPage(foreign, 0, b'0'), 'scope_mismatch'),
                              (SnapshotPage(IDENTITY, 1, b'8'), 'overlap_conflict'),
                              (SnapshotPage(IDENTITY, 2, b'3'), 'out_of_bounds'),
                              (None, 'invalid_page')):
            with self.subTest(status=status):
                mixed = replace(self.transfer, pages=(*self.transfer.pages, extra))
                self.assert_refused(status, transfer=mixed,
                                    bounds=replace(self.bounds, max_pages=3, max_bytes=6))

    def test_duplicate_delivery_counts_against_both_transfer_limits(self):
        repeated = replace(self.transfer, pages=(*self.transfer.pages, self.transfer.pages[0]))
        allowed = replace(self.bounds, max_pages=3, max_bytes=6)
        self.assertEqual(self.observe(transfer=repeated, bounds=allowed)['status'], 'promoted')
        for limits in (replace(allowed, max_pages=2), replace(allowed, max_bytes=5)):
            self.assert_refused('invalid_input', transfer=repeated, bounds=limits)

    def test_invalid_declaration_cannot_be_replaced_with_capture_metadata(self):
        for changes in (dict(identity=None), dict(expected_digest=''), dict(declared_length=True)):
            with self.subTest(changes=changes):
                changed = replace(self.transfer, **changes)
                self.assert_refused('invalid_declaration', transfer=changed)

    def test_declared_length_digest_and_actual_pages_are_all_checked(self):
        self.assert_refused('content_mismatch', transfer=replace(self.transfer, declared_length=3))
        self.assert_refused('digest_mismatch',
                            transfer=replace(self.transfer, expected_digest='0' * 64))
        self.assert_refused('content_mismatch',
                            transfer=replace(self.transfer, pages=transfer(b'+7').pages))

    def test_interrupted_delivery_and_replay_never_promote_partial_state(self):
        partial = replace(self.transfer, pages=self.transfer.pages[:1])
        self.assert_refused('incomplete', transfer=partial)
        self.assert_refused('cancelled', transfer=replace(self.transfer, cancelled=True))
        for step in range(4):
            with self.subTest(step=step):
                self.reducer.reset_mock()
                result = self.observe(interrupt_after=step)
                self.assertEqual(result, {'evidenceClass': 'fixture', 'status': 'interrupted',
                                          'visible': PRIOR})
                self.assertEqual(self.reducer.call_count, step)
        self.assertEqual(self.observe()['status'], 'promoted')

    def test_tail_failure_and_final_mismatch_preserve_prior(self):
        first, last = self.tail
        self.assert_refused('scope_mismatch', events=(first, replace(last, board='other')))
        self.assert_refused('invalid_tail', events=(first, first))
        damaged = replace(last.payload, digest='0' * 64)
        self.assert_refused('invalid_bytes', events=(first, replace(last, payload=damaged)))
        for status, changes in (('digest_mismatch', dict(expected=9)),
                                ('reducer_failed', dict(reducer=Mock(side_effect=ValueError)))):
            self.assertEqual(self.observe(**changes),
                             {'evidenceClass': 'fixture', 'status': status, 'visible': PRIOR})

    def test_bounds_are_explicit_and_finite(self):
        self.assert_refused('invalid_bounds', bounds=None)
        for field, excess in (('max_pages', 129), ('max_assets', 129),
                              ('max_events', 129), ('max_bytes', 65537)):
            for value in (None, True, -1, 1.0, float('inf'), excess):
                with self.subTest(field=field, value=value):
                    limits = replace(self.bounds, **{field: value})
                    self.assert_refused('invalid_bounds', bounds=limits)
        self.assert_refused('invalid_capture', bounds=replace(self.bounds, max_assets=1))
        self.assert_refused('invalid_input', bounds=replace(self.bounds, max_events=1))
        self.assert_refused('invalid_input', bounds=replace(self.bounds, max_bytes=4))
        self.assert_refused('invalid_input', transfer=replace(self.transfer, pages=iter(())))

    def test_over_budget_capture_is_rejected_before_manifest_processing(self):
        extra = AssetRef('extra', 1, 'extra-digest')
        oversized_pin = replace(self.capture.pin, assets=(*ASSETS, extra))
        with patch('scripts.verification.t5_snapshot_page_bridge.inspect_capture') as inspect:
            for invalid in (capture(data=b'123456'), capture(assets=(*ASSETS, extra)),
                            replace(self.capture, pin=oversized_pin),
                            capture(assets=(replace(extra, asset_id='x' * 129),))):
                self.assert_refused('invalid_capture', capture=invalid)
            inspect.assert_not_called()


if __name__ == '__main__':
    unittest.main()
