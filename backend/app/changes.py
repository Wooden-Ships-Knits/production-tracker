"""Change feed (spec 2026-12-10): a transactional outbox other dashboards follow.

Code that writes a fact calls record(); the row goes into change_events right before the commit,
under one advisory lock, with pg_notify('change') for the SSE broker. Taking the lock last keeps
seq order equal to commit order (a row not visible yet always has a higher seq than every visible
one), so a reader's cursor `seq > after` never skips a change, and it cannot deadlock with the
barcode / order locks taken earlier in the transaction. A rollback drops what was recorded.
"""

import asyncio
import json
import logging
from datetime import date, timedelta
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.orm import Session

from app.db import session_factory

log = logging.getLogger("app.changes")

# Outside the int4 range of hashtext(), so it never clashes with a barcode or order lock.
CHANGE_LOCK = 0x6368616E6765  # "change"
KEEP = timedelta(days=30)
_PENDING = "pending_changes"

_INSERT = """
INSERT INTO change_events (type, line_code, keys)
VALUES (:type, (SELECT code FROM lines WHERE id = :line_id), CAST(:keys AS jsonb))
RETURNING seq, type, line_code, keys, created_at
"""

_SINCE = """
SELECT seq, type, line_code, keys, created_at FROM change_events
WHERE seq > :after AND (CAST(:line AS text) IS NULL OR line_code IS NULL OR line_code = :line)
ORDER BY seq LIMIT :limit
"""


def json_value(value: Any) -> str:
    """json.dumps default: ISO dates and times (as the REST endpoints send them), str otherwise."""
    return value.isoformat() if isinstance(value, date) else str(value)


def record(session: Session, type_: str, *, line_id: int | None = None, **keys: Any) -> None:
    """Note a change of `type_` (scan, flag, warehouse, transfer, yarn, shipment, import, master);
    written when the session commits. `line_id`: the line it concerns, None for every line."""
    if not session.in_transaction():
        session.begin()  # so a rollback() before any SQL still drops it (_drop_pending)
    session.info.setdefault(_PENDING, []).append((type_, line_id, keys))


def change_out(row: Any) -> dict[str, Any]:
    return {
        "seq": int(row.seq),
        "type": row.type,
        "line_code": row.line_code,
        "keys": row.keys,
        "created_at": row.created_at,
    }


@event.listens_for(Session, "before_commit")
def _write_pending(session: Session) -> None:
    pending = session.info.pop(_PENDING, None)
    if not pending:
        return
    # Write everything else first: while holding the change lock, nothing waits on a row lock.
    session.flush()
    session.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": CHANGE_LOCK})
    for type_, line_id, keys in pending:
        row = session.execute(
            text(_INSERT),
            {"type": type_, "line_id": line_id, "keys": json.dumps(keys, default=json_value)},
        ).one()
        payload = json.dumps(change_out(row), default=json_value, separators=(",", ":"))
        session.execute(text("SELECT pg_notify('change', :p)"), {"p": payload})


@event.listens_for(Session, "after_soft_rollback")
def _drop_pending(session: Session, _previous: Any) -> None:
    session.info.pop(_PENDING, None)


def bounds(session: Session) -> tuple[int, int | None]:
    """(last seq, oldest kept seq); (0, None) while the log is empty."""
    row = session.execute(
        text("SELECT coalesce(max(seq), 0) AS last, min(seq) AS first FROM change_events")
    ).one()
    return int(row.last), row.first


def is_stale(after: int, last: int, first: int | None) -> bool:
    """The cursor cannot be continued: ahead of the log (database reset) or already pruned."""
    return after > last or (first is not None and after < first - 1)


def since(session: Session, after: int, line: str | None, limit: int) -> list[dict[str, Any]]:
    rows = session.execute(text(_SINCE), {"after": after, "line": line, "limit": limit}).all()
    return [change_out(r) for r in rows]


def page(session: Session, after: int | None, line: str | None, limit: int) -> dict[str, Any]:
    """GET /api/v1/changes: the changes after `after`, and the cursor to continue from."""
    last, first = bounds(session)
    if after is None or is_stale(after, last, first):
        return {"changes": [], "last_seq": last, "has_more": False, "reset": after is not None}
    rows = since(session, after, line, limit + 1)
    has_more = len(rows) > limit
    rows = rows[:limit]
    # Read `last` before the rows: a change committed in between is either in `rows` or has a
    # higher seq than `last`, so the cursor never passes one this page did not see.
    cursor = rows[-1]["seq"] if has_more else max([last, after] + [r["seq"] for r in rows[-1:]])
    return {"changes": rows, "last_seq": cursor, "has_more": has_more, "reset": False}


def prune(session: Session, keep: timedelta = KEEP) -> int:
    """Delete changes older than `keep`, never the newest one (it carries the cursor). Commits."""
    deleted = session.scalar(
        text(
            "WITH gone AS (DELETE FROM change_events WHERE created_at < now() - :keep"
            " AND seq < (SELECT max(seq) FROM change_events) RETURNING 1)"
            " SELECT count(*) FROM gone"
        ),
        {"keep": keep},
    )
    session.commit()
    return int(deleted or 0)


def _prune_once() -> None:
    with session_factory()() as session:
        prune(session)


async def prune_forever(every_seconds: float = 3600) -> None:
    """Background task of the backend (started with the broker): prune once an hour."""
    while True:
        try:
            await asyncio.to_thread(_prune_once)
        except Exception:
            log.exception("could not prune change_events")
        await asyncio.sleep(every_seconds)
