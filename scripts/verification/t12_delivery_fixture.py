"""In-process, sequential delivery scheduling for synthetic T12 tests."""
from collections import deque
from dataclasses import dataclass
from uuid import uuid4


class QueueFull(RuntimeError):
    """The fixture's pending delivery bound has been reached."""


@dataclass(frozen=True)
class Delivery:
    scope: str
    payload: bytes


class HandoffObserver:
    """Records actual fake handoffs, independently of pending queue state."""

    def __init__(self):
        self._handoffs = []

    @property
    def handoffs(self):
        return tuple(self._handoffs)

    def _handoff(self, item):
        self._handoffs.append(item)


class DeliveryFixture:
    """One isolated FIFO; callers serialize all operations on one thread."""

    def __init__(self, capacity, decide):
        if type(capacity) is not int or not 1 <= capacity <= 1024:
            raise ValueError('capacity')
        if not callable(decide):
            raise ValueError('decide')
        self.scope = 'synthetic-' + uuid4().hex
        self.observer = HandoffObserver()
        self._capacity = capacity
        self._decide = decide
        self._queue = deque()
        self._paused = False
        self._stepping = False

    @property
    def pending(self):
        return len(self._queue)

    def _idle(self):
        if self._stepping:
            raise RuntimeError('reentrant fixture operation')

    def prepare(self, payload):
        self._idle()
        if type(payload) is not bytes or not 1 <= len(payload) <= 65536:
            raise ValueError('payload')
        if len(self._queue) >= self._capacity:
            raise QueueFull('queue full')
        self._queue.append(Delivery(self.scope, payload))

    def pause(self):
        self._idle()
        self._paused = True

    def step(self):
        """Evaluate the head at the handoff boundary, then consume one item."""
        self._idle()
        if not self._paused:
            raise RuntimeError('pause before stepping')
        if not self._queue:
            return 'empty'
        self._stepping = True
        try:
            item = self._queue[0]
            decision = self._decide(item)
            if type(decision) is not bool:
                raise ValueError('decision must be boolean')
            if decision:
                self.observer._handoff(item)
            self._queue.popleft()
            return 'handed-off' if decision else 'denied'
        finally:
            self._stepping = False
