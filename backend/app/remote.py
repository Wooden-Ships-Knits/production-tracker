"""A phone as the scanner of a station computer.

The phone (`/hp`) only reads codes with its camera and posts each one here; the computer that has
the station open on `/scan` listens on a stream and handles the code exactly like a keystroke from
a USB scanner (operator, qty, leader confirmation all stay on the computer). Nothing is stored:
the scan only becomes data once the computer adds and confirms it, as with the USB scanner.

Delivery is in memory (the backend runs one uvicorn process), so the sender learns at once whether
a computer was listening. Running several workers would need pg_notify like `app.broker`.
"""

import asyncio
import threading
from dataclasses import dataclass, field
from typing import Any

QUEUE_SIZE = 100


@dataclass(eq=False)
class _Listener:
    queue: "asyncio.Queue[dict[str, Any]]"
    loop: asyncio.AbstractEventLoop = field(repr=False)


def _put(queue: "asyncio.Queue[dict[str, Any]]", data: dict[str, Any]) -> None:
    if queue.full():  # a stuck computer loses its oldest codes, never blocks the phone
        queue.get_nowait()
    queue.put_nowait(data)


class RemoteRelay:
    """Station id -> the stream(s) of the computer(s) showing that station. Thread-safe: the POST
    route runs in the threadpool, each stream in the event loop."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._listeners: dict[int, set[_Listener]] = {}

    def subscribe(self, station_id: int) -> "asyncio.Queue[dict[str, Any]]":
        """Call from inside the event loop that will read the queue."""
        listener = _Listener(asyncio.Queue(maxsize=QUEUE_SIZE), asyncio.get_running_loop())
        with self._lock:
            self._listeners.setdefault(station_id, set()).add(listener)
        return listener.queue

    def unsubscribe(self, station_id: int, queue: "asyncio.Queue[dict[str, Any]]") -> None:
        with self._lock:
            listeners = self._listeners.get(station_id, set())
            listeners.difference_update({lis for lis in listeners if lis.queue is queue})
            if not listeners:
                self._listeners.pop(station_id, None)

    def publish(self, station_id: int, data: dict[str, Any]) -> int:
        """Hand the code to every listening computer; returns how many there were."""
        with self._lock:
            listeners = list(self._listeners.get(station_id, ()))
        for listener in listeners:
            listener.loop.call_soon_threadsafe(_put, listener.queue, data)
        return len(listeners)


relay = RemoteRelay()
