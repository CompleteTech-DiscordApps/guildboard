"""Compare synthetic T12 handoffs with the independent finite T2 release model.

These serialized in-process schedules do not exercise transport enforcement.
"""
from dataclasses import replace
import unittest

from scripts.research import t2_release_model as model
from scripts.verification.t12_delivery_fixture import DeliveryFixture


class HandoffAuthorityTests(unittest.TestCase):
    def make_fixture(self, state):
        # The callback reads the current state at each handoff, not at preparation.
        current = [state]
        fixture = DeliveryFixture(
            capacity=len(state.queue),
            decide=lambda item: model.read_error(current[0].authority) is None,
        )
        for packet in state.queue:
            fixture.prepare(packet.body.encode('utf-8'))
        self.assertEqual(fixture.observer.handoffs, ())
        fixture.pause()
        return current, fixture

    def assert_visible(self, state, fixture, expected):
        observed = tuple(item.payload for item in fixture.observer.handoffs)
        emitted = tuple(item.packet.body.encode('utf-8') for item in state.emitted
                        if item.packet is not None)
        self.assertEqual(observed, emitted)
        self.assertEqual(observed, expected)
        self.assertTrue(all(item.scope == fixture.scope for item in fixture.observer.handoffs))

    def assert_effects(self, state, kind):
        expected = (model.Effects() if kind == 'queued_chunk'
                    else model.Effects(1, 1, 1, 1))
        self.assertEqual(state.effects, expected)
        self.assertEqual(state.committed, kind != 'queued_chunk')

    def test_uninterrupted_controls(self):
        for kind in model.KINDS:
            with self.subTest(kind=kind):
                state = model.prepare(kind)
                packets = tuple(p.body.encode('utf-8') for p in state.queue)
                current, fixture = self.make_fixture(state)
                for count in range(1, len(packets) + 1):
                    current[0] = model.release(current[0])
                    self.assertEqual(fixture.step(), 'handed-off')
                    self.assert_visible(current[0], fixture, packets[:count])
                    self.assert_effects(current[0], kind)
                self.assertEqual(fixture.step(), 'empty')
                self.assertFalse(current[0].queue)

    def test_each_loss_at_every_pending_handoff(self):
        for kind in model.KINDS:
            for loss in model.LOSSES:
                prepared = model.prepare(kind)
                packets = tuple(p.body.encode('utf-8') for p in prepared.queue)
                for cut in range(len(packets)):
                    with self.subTest(kind=kind, loss=loss, cut=cut):
                        current, fixture = self.make_fixture(prepared)
                        for count in range(1, cut + 1):
                            current[0] = model.release(current[0])
                            self.assertEqual(fixture.step(), 'handed-off')
                            self.assert_visible(current[0], fixture, packets[:count])
                        current[0] = model.invalidate(current[0], loss)
                        error = model.read_error(current[0].authority)
                        self.assertIsNotNone(error)
                        current[0] = model.release(current[0])
                        self.assertEqual(current[0].emitted[-1], model.Public(error))
                        self.assertFalse(current[0].queue)  # T2 cancels all pending packets.
                        # T12 consumes one denied item per step, so keep denial active
                        # until its whole independent queue has been drained.
                        for remaining in range(len(packets) - cut - 1, -1, -1):
                            self.assertEqual(fixture.step(), 'denied')
                            self.assertEqual(fixture.pending, remaining)
                            self.assert_visible(current[0], fixture, packets[:cut])
                            self.assert_effects(current[0], kind)
                        self.assertEqual(fixture.step(), 'empty')
                        self.assertIs(model.release(current[0]), current[0])

    def test_committed_ack_is_suppressed_after_read_loss(self):
        state = model.prepare('prepared_ack')
        self.assert_effects(state, 'prepared_ack')
        current, fixture = self.make_fixture(state)
        current[0] = model.invalidate(current[0], 'session_revoke')
        current[0] = model.release(current[0])
        self.assertEqual(fixture.step(), 'denied')
        self.assert_visible(current[0], fixture, ())
        self.assert_effects(current[0], 'prepared_ack')

    def test_write_only_withdrawal_preserves_read_handoffs(self):
        for kind in model.KINDS:
            prepared = model.prepare(kind)
            packets = tuple(p.body.encode('utf-8') for p in prepared.queue)
            for cut in range(len(packets)):
                with self.subTest(kind=kind, cut=cut):
                    current, fixture = self.make_fixture(prepared)
                    for _ in range(cut):
                        current[0] = model.release(current[0])
                        self.assertEqual(fixture.step(), 'handed-off')
                    authority = current[0].authority
                    current[0] = replace(current[0], authority=replace(
                        authority, can_write=False, generation=authority.generation + 1))
                    self.assertIsNone(model.read_error(current[0].authority))
                    for count in range(cut + 1, len(packets) + 1):
                        current[0] = model.release(current[0])
                        self.assertEqual(fixture.step(), 'handed-off')
                        self.assert_visible(current[0], fixture, packets[:count])
                        self.assert_effects(current[0], kind)
                    self.assertEqual(fixture.step(), 'empty')
                    self.assertFalse(current[0].queue)


if __name__ == '__main__':
    unittest.main()
