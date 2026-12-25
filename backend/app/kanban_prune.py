"""Old kanban jobs are deleted (the user, 2026-12-15): a job whose HARI (`products.target_date`) is
more than 5 months ago goes, once nothing was ever done with it.

A job with any history stays: a scan (scan_events is append-only and keeps its barcode), progress,
a work lot, a Kirim ke ST5, a warehouse event, a yarn receipt, scan or ready mark or a Tambah
benang. Those are production records the reports read (Laporan gudang, Rekap bulanan, Performa
worker), and the scans could not be deleted anyway. A job without HARI is never deleted. The backend
prunes once an hour, like the change feed.
"""

import asyncio
import logging
from datetime import date

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import changes
from app.clock import today_local
from app.db import session_factory

log = logging.getLogger("app.kanban_prune")

KEEP_MONTHS = 5

_PRUNE = """
WITH gone AS (
    DELETE FROM products p
    WHERE p.target_date < :before
      AND NOT EXISTS (SELECT 1 FROM scan_events e WHERE e.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM process_progress x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM part_progress x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM work_lots x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM st5_transfers x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM warehouse_events x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM yarn_entries x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM yarn_scans x WHERE x.barcode = p.barcode)
      AND NOT EXISTS (SELECT 1 FROM yarn_ready x WHERE x.barcode = p.barcode)
    RETURNING 1
)
SELECT count(*) FROM gone
"""


def months_before(day: date, months: int) -> date:
    """The same day `months` months earlier (the month's last day when it is shorter)."""
    total = day.year * 12 + day.month - 1 - months
    year, month = divmod(total, 12)
    month += 1
    next_first = date(year + month // 12, month % 12 + 1, 1)
    last = (next_first - date.resolution).day
    return date(year, month, min(day.day, last))


def prune(session: Session, today: date | None = None) -> int:
    """Delete the jobs due before `today` minus KEEP_MONTHS that have no history; how many."""
    before = months_before(today or today_local(), KEEP_MONTHS)
    deleted = int(session.scalar(text(_PRUNE), {"before": before}) or 0)
    if deleted:
        # The Kanban page and other dashboards reload on it.
        changes.record(session, "import", what="kanban_prune", before=before, deleted=deleted)
    session.commit()
    return deleted


def _prune_once() -> None:
    with session_factory()() as session:
        deleted = prune(session)
    if deleted:
        log.info("deleted %d kanban jobs due more than %d months ago", deleted, KEEP_MONTHS)


async def prune_forever(every_seconds: float = 3600) -> None:
    """Background task of the backend (started with the broker): prune once an hour."""
    while True:
        try:
            await asyncio.to_thread(_prune_once)
        except Exception:
            log.exception("could not prune old kanban jobs")
        await asyncio.sleep(every_seconds)
