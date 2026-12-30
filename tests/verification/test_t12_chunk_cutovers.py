"""Synthetic multipart protected-delivery cutovers at the fake handoff boundary."""
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture


class MultipartCutoverTests(unittest.TestCase):
    EXAMPLES = {
        'snapshot': (
            b'snapshot:metadata:v1',
            b'snapshot:chunk:000:v1',
            b'snapshot:chunk:001:v1',
            b'snapshot:final:v1',
        ),
        'export': (
            b'export:metadata:v1',
            b'export:chunk:000:v1',
            b'export:chunk:001:v1',
            b'export:final:v1',
        ),
        'asset': (
            b'asset:metadata:v1',
            b'asset:chunk:000:v1',
            b'asset:chunk:001:v1',
            b'asset:final:v1',
        ),
    }

    def test_read_withdrawal_at_each_multipart_handoff_boundary(self):
        for kind, first_delivery in self.EXAMPLES.items():
            for cut in range(len(first_delivery) + 1):
                with self.subTest(kind=kind, handoffs_before_withdrawal=cut):
                    authority = [True]
                    fixture = DeliveryFixture(
                        capacity=len(first_delivery),
                        decide=lambda _item: authority[0],
                    )
                    for packet in first_delivery:
                        fixture.prepare(packet)
                    fixture.pause()

                    self.assertEqual(fixture.observer.handoffs, ())
                    for index in range(cut):
                        self.assertEqual(fixture.step(), 'handed-off')
                        self.assertEqual(
                            tuple(item.payload for item in fixture.observer.handoffs),
                            first_delivery[:index + 1],
                        )

                    # cut=0 withdraws before metadata; cut=3 withdraws after
                    # the last chunk while the final marker is still queued.
                    authority[0] = False
                    allowed_prefix = first_delivery[:cut]
                    while fixture.pending:
                        self.assertEqual(fixture.step(), 'denied')
                        self.assertEqual(
                            tuple(item.payload for item in fixture.observer.handoffs),
                            allowed_prefix,
                        )
                    self.assertEqual(fixture.step(), 'empty')

                    # Restore authority only once all denied packets are gone.
                    second_delivery = tuple(
                        packet.replace(b':v1', b':v2')
                        for packet in first_delivery
                    )
                    authority[0] = True
                    for packet in second_delivery:
                        fixture.prepare(packet)
                    for index in range(len(second_delivery)):
                        self.assertEqual(fixture.step(), 'handed-off')
                        self.assertEqual(
                            tuple(item.payload for item in fixture.observer.handoffs),
                            allowed_prefix + second_delivery[:index + 1],
                        )

                    observed = tuple(item.payload for item in fixture.observer.handoffs)
                    self.assertEqual(observed, allowed_prefix + second_delivery)
                    self.assertEqual(fixture.pending, 0)
                    self.assertEqual(fixture.step(), 'empty')
                    self.assertTrue(all(item.scope == fixture.scope
                                        for item in fixture.observer.handoffs))


if __name__ == '__main__':
    unittest.main()
