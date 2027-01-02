"""Expiry observations at the synthetic delivery handoff boundary."""
import unittest
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.verification.t12_delivery_fixture import DeliveryFixture
from scripts.verification.t12_fixture_harness import HarnessConfig, fixture_run


class DeliveryExpiryTests(unittest.TestCase):
    def test_waiting_replies_use_each_consumers_cutoff_at_handoff(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            sentinel = root / "unrelated-sentinel"
            sentinel.write_bytes(b"preserve me")
            config = HarnessConfig(root=root, seed=73)

            def exercise(run):
                baseline = run.clock.now()
                expiries = {
                    b"A": baseline + timedelta(seconds=2),
                    b"B": baseline + timedelta(seconds=3),
                }
                payloads = (
                    (b"A-before", b"A"),
                    (b"B-before", b"B"),
                    (b"A-exact", b"A"),
                    (b"B-at-A-expiry", b"B"),
                    (b"A-after", b"A"),
                    (b"B-exact", b"B"),
                    (b"B-after", b"B"),
                )
                authorized_at = []
                reads = []

                def decide(item):
                    reads.append((item.payload, run.clock.now()))
                    consumer = dict(payloads)[item.payload]
                    return run.clock.now() < expiries[consumer]

                delivery = DeliveryFixture(capacity=len(payloads), decide=decide)
                for payload, _consumer in payloads:
                    delivery.prepare(payload)
                    authorized_at.append(run.clock.now())
                delivery.pause()
                self.assertEqual(set(authorized_at), {baseline})

                # Two queue steps at each of these instants must read equal time.
                expected_step_times = []
                for second, count in ((1, 2), (2, 2), (3, 2), (4, 1)):
                    run.clock.advance(second - (run.clock.now() - baseline).seconds)
                    expected_step_times.extend([baseline + timedelta(seconds=second)] * count)
                    for _ in range(count):
                        delivery.step()

                self.assertEqual([at for _payload, at in reads], expected_step_times)
                self.assertEqual(delivery.pending, 0)

                # Derive expected handoffs from the independent supplied cutoffs.
                by_payload = dict(payloads)
                expected_handoffs = [
                    payload for payload, observed_at in reads
                    if observed_at < expiries[by_payload[payload]]
                ]
                self.assertEqual(
                    [item.payload for item in delivery.observer.handoffs],
                    expected_handoffs,
                )
                self.assertEqual(
                    expected_handoffs,
                    [b"A-before", b"B-before", b"B-at-A-expiry"],
                )
                return run.clock, baseline

            with fixture_run(config) as first_run:
                first_clock, baseline = exercise(first_run)
            self.assertEqual(first_clock.now(), baseline + timedelta(seconds=4))
            self.assertEqual(tuple(root.iterdir()), (sentinel,))
            self.assertEqual(sentinel.read_bytes(), b"preserve me")

            with fixture_run(config) as second_run:
                self.assertEqual(second_run.clock.now(), baseline)
                self.assertIsNot(second_run.clock, first_clock)
                second_clock, second_baseline = exercise(second_run)
                self.assertEqual(second_baseline, baseline)
            self.assertEqual(second_clock.now(), baseline + timedelta(seconds=4))
            self.assertEqual(tuple(root.iterdir()), (sentinel,))
            self.assertEqual(sentinel.read_bytes(), b"preserve me")


if __name__ == "__main__":
    unittest.main()
