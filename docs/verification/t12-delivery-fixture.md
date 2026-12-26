# T12 in-process delivery fixture

This fixture provides a deterministic, single-threaded FIFO for release-fence
schedules. It uses generated synthetic scope labels and a separate observer for
fake handoffs. It does not implement authorization, a transport, a production
release fence, or actual concurrent execution. Its decision callback is injected
by the test and evaluated separately for each queued item immediately before
handoff. The caller must serialize operations and model the ordering under test.

Create `DeliveryFixture(capacity, decide)`, call `prepare` with a nonempty bytes
payload, call `pause`, then call `step` once per desired boundary. Preparing and
pausing do not produce observations. `step` returns `handed-off`, `denied`, or
`empty`; denial removes that item without an observation. A decision exception or
non-boolean result propagates and leaves the item pending without a handoff, so
the caller may retry. Queue operations cannot be reentered from the callback.
There is no background delivery or resume: pause explicitly enables manual steps.
The queue accepts 1–1024 pending items, each at most 65536 bytes; overflow raises
`QueueFull` without changing the queue. Observations are retained for the lifetime
of the observer, so keep individual test runs finite. Each fixture has its own
queue, label and observer.

For example, inject a mutable read-authority decision, prepare two chunks, step
one, withdraw authority, then step the other. Assert on `observer.handoffs`, not
on preparation or the callback's return alone. Handoff-before-withdrawal cannot
recall the first observed bytes. A separate fixture can continue while another
queue is full.

Run from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t12_delivery_fixture.py -v
```

Later integration tests should arrange equivalent barriers at the actual release
boundary, withdraw real authority in both orders, and observe bytes or messages
at a separate receiving endpoint. They must distinguish queued data from actual
handoff and check each chunk, scoped isolation and overflow behavior. The fake
observer is not evidence of actual network delivery or current authorization;
real service integration, independent review, hosted checks and Discord/device
and deployment verification remain open.
