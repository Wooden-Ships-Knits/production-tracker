import asyncio
from collections.abc import AsyncIterator

from fastapi import APIRouter, Header, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app import changes
from app.broker import Event, broker, change_event, sse_format
from app.db import session_factory
from app.deps import check_read_access
from app.summary import feed_items

router = APIRouter(prefix="/api/v1", tags=["read"])

PING_SECONDS = 15
# A client that missed more than this fetches everything again instead (event `reset`).
REPLAY_LIMIT = 1000


def _authorize(request: Request, api_key: str | None) -> None:
    # Own short-lived session: nothing stays open while the stream runs.
    with session_factory()() as session:
        check_read_access(session, request, api_key)


def cursor_from(last_event_id: str | None, after: int | None) -> int | None:
    """Where the client is: the Last-Event-ID EventSource sends when it reconnects (newer than
    the `after` of its URL), else `after`."""
    if last_event_id and last_event_id.strip().isdigit():
        return int(last_event_id.strip())
    return after


def opening(session: Session, cursor: int | None, line: str | None) -> tuple[list[Event], int]:
    """The first events of a stream and the seq it continues after: without a cursor only `ready`
    (its id makes the browser's reconnect carry Last-Event-ID); with one, the changes missed
    since, then `ready`; `reset` when the cursor cannot be continued."""
    last, first = changes.bounds(session)
    if cursor is None:
        return [Event("ready", None, {"seq": last}, last)], last
    reset = [Event("reset", None, {"seq": last}, last)], last
    if changes.is_stale(cursor, last, first):
        return reset
    rows = changes.since(session, cursor, line, REPLAY_LIMIT + 1)
    if len(rows) > REPLAY_LIMIT:
        return reset
    items = feed_items(session, [r["keys"]["scan_id"] for r in rows if r["type"] == "scan"])
    events = [change_event(r, items.get(r["keys"].get("scan_id", ""))) for r in rows]
    end = max([last, cursor] + [r["seq"] for r in rows[-1:]])
    return [e for e in events if e is not None] + [Event("ready", None, {"seq": end}, end)], end


def _opening(cursor: int | None, line: str | None) -> tuple[list[Event], int]:
    with session_factory()() as session:
        return opening(session, cursor, line)


async def live_events(
    queue: "asyncio.Queue[Event]", last: int, line: str | None
) -> AsyncIterator[str]:
    """Events from the broker, minus changes already sent (seq <= last) and other lines."""
    while True:
        try:
            event = await asyncio.wait_for(queue.get(), timeout=PING_SECONDS)
        except TimeoutError:
            yield ": ping\n\n"
            continue
        if event.seq is not None:
            if event.seq <= last:
                continue
            last = event.seq
        if line and event.line_code not in (None, line):
            continue
        yield sse_format(event)


@router.get("/stream", response_class=StreamingResponse)
async def stream(
    request: Request,
    line: str | None = None,
    after: int | None = Query(default=None, ge=0),
    api_key: str | None = None,
    x_api_key: str | None = Header(default=None),
    last_event_id: str | None = Header(default=None),
) -> StreamingResponse:
    """Server-Sent Events (spec 2026-12-10). Every stored change has `id: <seq>`: `scan`
    (FeedItem), `flag`, `warehouse`, `transfer`, `shipment`, `import`, `master` (Change); `station`
    (StationStatus) is live only. First `ready`; after a reconnect (Last-Event-ID, or `?after=`)
    the missed changes come first, or `reset` (fetch everything again). `: ping` every 15 s.

    EventSource cannot send headers, so the key may also come as `?api_key=`.
    """
    await run_in_threadpool(_authorize, request, x_api_key or api_key)
    # Subscribe before reading the log: a change committed meanwhile comes through both and is
    # sent once (live_events skips seq <= last).
    queue = broker.subscribe()
    try:
        first, last = await run_in_threadpool(_opening, cursor_from(last_event_id, after), line)
    except BaseException:
        broker.unsubscribe(queue)
        raise

    async def events() -> AsyncIterator[str]:
        try:
            yield "retry: 3000\n\n"
            for event in first:
                yield sse_format(event)
            async for chunk in live_events(queue, last, line):
                yield chunk
        finally:
            broker.unsubscribe(queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
