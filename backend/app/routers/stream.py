import asyncio
from collections.abc import AsyncIterator

from fastapi import APIRouter, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from app.broker import broker, sse_format
from app.db import session_factory
from app.deps import check_read_access

router = APIRouter(prefix="/api/v1", tags=["read"])

PING_SECONDS = 15


def _authorize(request: Request, api_key: str | None) -> None:
    # Own short-lived session: nothing stays open while the stream runs.
    with session_factory()() as session:
        check_read_access(session, request, api_key)


@router.get("/stream", response_class=StreamingResponse)
async def stream(
    request: Request,
    line: str | None = None,
    api_key: str | None = None,
    x_api_key: str | None = Header(default=None),
) -> StreamingResponse:
    """Server-Sent Events: `scan` (FeedItem) and `station` (StationStatus), `: ping` every 15 s.

    EventSource cannot send headers, so the key may also come as `?api_key=`.
    """
    await run_in_threadpool(_authorize, request, x_api_key or api_key)
    queue = broker.subscribe()

    async def events() -> AsyncIterator[str]:
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=PING_SECONDS)
                except TimeoutError:
                    yield ": ping\n\n"
                    continue
                if line and event.line_code not in (None, line):
                    continue
                yield sse_format(event)
        finally:
            broker.unsubscribe(queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
