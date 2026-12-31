"""Deterministic fanout over independent synthetic delivery fixtures."""
from dataclasses import dataclass
from uuid import uuid4

from scripts.verification.t12_delivery_fixture import DeliveryFixture, QueueFull


@dataclass
class _Recipient:
    fixture: DeliveryFixture
    pending: list


class DeliveryFork:
    """Prepare one submission for named queues and manually step each queue.

    This is a finite, single-threaded test fixture. Preparation outcomes and
    handoff outcomes are separate; no queue is stepped unless the test asks.
    """

    def __init__(self, recipients):
        if not isinstance(recipients, dict) or not recipients:
            raise ValueError('recipients')
        self._recipients = {}
        self._outcomes = {}
        self._stepping = False
        seen_fixtures = set()
        for name, fixture in recipients.items():
            self._validate_name(name)
            self._validate_fixture(fixture)
            if id(fixture) in seen_fixtures:
                raise ValueError('recipient fixtures must be independent')
            seen_fixtures.add(id(fixture))
            self._recipients[name] = _Recipient(fixture, [])

    @staticmethod
    def _validate_name(name):
        if type(name) is not str or not name or len(name) > 128:
            raise ValueError('recipient name')

    @staticmethod
    def _validate_fixture(fixture):
        if not isinstance(fixture, DeliveryFixture):
            raise ValueError('recipient fixture')
        if fixture.pending:
            raise ValueError('recipient fixture must start empty')

    def _idle(self):
        if self._stepping:
            raise RuntimeError('reentrant fork operation')

    def submit(self, payload):
        """Prepare once per current recipient and return a distinct ID."""
        self._idle()
        if type(payload) is not bytes or not 1 <= len(payload) <= 65536:
            raise ValueError('payload')
        submission_id = uuid4().hex
        outcomes = {}
        self._outcomes[submission_id] = outcomes
        for name, recipient in self._recipients.items():
            try:
                recipient.fixture.prepare(payload)
            except QueueFull:
                outcomes[name] = 'full'
            else:
                recipient.pending.append(submission_id)
                outcomes[name] = 'prepared'
        return submission_id

    def outcomes(self, submission_id):
        """Return a snapshot of the current per-recipient outcomes."""
        try:
            return dict(self._outcomes[submission_id])
        except (KeyError, TypeError):
            raise KeyError('unknown submission') from None

    def step(self, name):
        """Advance exactly one active recipient queue by one decision."""
        self._idle()
        if name not in self._recipients:
            raise KeyError('unknown recipient')
        recipient = self._recipients[name]
        if not recipient.pending:
            return 'empty'
        before = recipient.fixture.pending
        self._stepping = True
        try:
            result = recipient.fixture.step()
        finally:
            self._stepping = False
        if recipient.fixture.pending < before:
            submission_id = recipient.pending.pop(0)
            self._outcomes[submission_id][name] = result
        return result

    def replace(self, name, fixture):
        """Replace a queue; pending work for its old instance becomes replaced."""
        self._idle()
        if name not in self._recipients:
            raise KeyError('unknown recipient')
        self._validate_fixture(fixture)
        if any(other_name != name and other.fixture is fixture
               for other_name, other in self._recipients.items()):
            raise ValueError('recipient fixtures must be independent')
        recipient = self._recipients[name]
        for submission_id in recipient.pending:
            self._outcomes[submission_id][name] = 'replaced'
        self._recipients[name] = _Recipient(fixture, [])


__all__ = ['DeliveryFork']
