"""In-memory RAM Pub-Sub manager for real-time Contest Standings SSE (Zero DB / Zero Redis)."""
import asyncio
import json
import threading
import time
from collections import defaultdict
from typing import Dict, List, Set, Tuple

Subscriber = Tuple[asyncio.AbstractEventLoop, asyncio.Queue]


class ContestEventHub:
    """
    Thread-safe in-memory Pub-Sub manager keyed by `contest_id`.
    - Stores active `(event_loop, asyncio.Queue)` listeners strictly in RAM.
    - Safe to invoke `notify_standings_updated` from background judge threads,
      FastAPI sync threadpool workers, or the asyncio event loop.
    - Non-blocking: drops notifications if a listener's queue is full so slow
      clients never stall judging or other viewers.
    """

    def __init__(self, max_queue_size: int = 16) -> None:
        self._lock = threading.Lock()
        self._subscribers: Dict[int, Set[Subscriber]] = defaultdict(set)
        self._max_queue_size = max_queue_size

    def subscribe(self, contest_id: int) -> Tuple[Subscriber, asyncio.Queue]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue = asyncio.Queue(maxsize=self._max_queue_size)
        sub: Subscriber = (loop, queue)
        with self._lock:
            self._subscribers[int(contest_id)].add(sub)
        return sub, queue

    def unsubscribe(self, contest_id: int, sub: Subscriber) -> None:
        cid = int(contest_id)
        with self._lock:
            listeners = self._subscribers.get(cid)
            if not listeners:
                return
            listeners.discard(sub)
            if not listeners:
                self._subscribers.pop(cid, None)

    @staticmethod
    def _enqueue_nonblocking(queue: asyncio.Queue, payload: str) -> None:
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            # A refresh notification is already queued for this viewer; skip to avoid backpressure
            pass

    def notify_standings_updated(self, contest_id: int) -> int:
        cid = int(contest_id)
        with self._lock:
            listeners = list(self._subscribers.get(cid, ()))
        if not listeners:
            return 0

        payload = json.dumps(
            {
                "event": "standings_updated",
                "contest_id": cid,
                "ts": int(time.time()),
            },
            separators=(",", ":"),
        )
        notified = 0
        stale: List[Subscriber] = []
        for sub in listeners:
            loop, queue = sub
            if loop.is_closed():
                stale.append(sub)
                continue
            try:
                loop.call_soon_threadsafe(self._enqueue_nonblocking, queue, payload)
                notified += 1
            except RuntimeError:
                stale.append(sub)

        if stale:
            with self._lock:
                active = self._subscribers.get(cid)
                if active:
                    for s in stale:
                        active.discard(s)
                    if not active:
                        self._subscribers.pop(cid, None)
        return notified

    def active_subscriber_count(self, contest_id: int) -> int:
        with self._lock:
            return len(self._subscribers.get(int(contest_id), ()))


contest_event_hub = ContestEventHub(max_queue_size=16)


def notify_contest_standings_updated(contest_id: int) -> int:
    """Broadcasts a RAM-only `standings_updated` event to all SSE viewers of `contest_id`."""
    if not contest_id:
        return 0
    return contest_event_hub.notify_standings_updated(int(contest_id))
