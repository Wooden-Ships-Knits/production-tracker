"""The kanban from Dropbox by itself (the user, 2026-12-18: "aku ingin auto fetch"; every job that
changed in Excel follows it, "Ya, ikut Excel").

Every `KANBAN_SYNC_MINUTES` the backend downloads the workbook behind `KANBAN_DROPBOX_LINK`
(`dropbox_source`), reads its kanban sheet like Upload Kanban (`kanban_import.preview`) and imports
the jobs due from a week back on (`DAYS_BACK`, the pop-up's default range) through the same
`import_rows`: a new barcode is a new job, a known one takes what Excel says now. A row that the
pop-up would block is left out, not guessed: no or an unscannable barcode, a barcode twice in the
range (every copy), no qty. Those stay in `kanban_syncs.skipped` with the Excel row and why, shown
on the Kanban page, so PPIC fixes the workbook (or imports the row in the pop-up). A job without
HARI is in no range, as in the pop-up.

A workbook that is byte for byte the one last imported imports nothing (`unchanged`): the range
only moves forward, so nothing new can come into it from an unchanged file. "Sinkron sekarang"
imports anyway. One run at a time (an advisory lock); a run that fails changes nothing and keeps
its error. Every run is a `kanban_syncs` row.

A run that reads the workbook also reads its sheet PROCESSING (`kanban_cards`; the user,
2026-12-25): the knit part cards it has not read before are made, and their codes kept in
`kanban_syncs.cards`."""

import asyncio
import hashlib
import json
import logging
from datetime import date, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import dropbox_source, kanban_cards, kanban_import
from app.clock import now_utc, today_local
from app.config import get_settings
from app.db import get_engine, session_factory
from app.errors import ApiError

log = logging.getLogger("app.kanban_sync")

DAYS_BACK = 7

# What a run reads of the workbook, part of `file_hash`: a backend that reads more of it reads a
# workbook the last run imported once more instead of finding it unchanged (2026-12-25: after the
# deploy of sheet PROCESSING its cards came only once the file changed or on Sinkron sekarang).
# 1 = the kanban rows (a hash without it), 2 = + PROCESSING (`kanban_cards`).
READS = 2

LOCK = "SELECT pg_try_advisory_lock(hashtext('kanban_sync'))"
UNLOCK = "SELECT pg_advisory_unlock(hashtext('kanban_sync'))"


def enabled() -> bool:
    settings = get_settings()
    return settings.enable_kanban_sync and dropbox_source.configured()


def choose(rows: list[dict[str, Any]], day_from: date) -> tuple[list[dict[str, Any]], list[Any]]:
    """The rows due from `day_from` on that can be imported, and the ones left out with why."""
    scoped = [r for r in rows if r["target_date"] is not None and r["target_date"] >= day_from]
    first: dict[str, int] = {}
    twins: dict[int, int] = {}
    for r in scoped:
        code = r["barcode"].strip().upper()
        if not code:
            continue
        if code in first:
            twins[r["row"]] = first[code]
            twins.setdefault(first[code], r["row"])
        else:
            first[code] = r["row"]
    chosen: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    for r in scoped:
        code = r["barcode"].strip().upper()
        why: list[str] = []
        if not code:
            why.append("Barcode (GENERATE CODE) kosong")
        elif not kanban_import.BARCODE.match(code):
            why.append(f"Barcode {code} tidak bisa di-scan")
        if r["row"] in twins:
            why.append(f"Barcode {code} juga ada di baris Excel {twins[r['row']]}")
        if r["qty"] is None:
            why.append("Qty kosong atau bukan angka")
        if why:
            skipped.append(
                {
                    "row": r["row"],
                    "barcode": code or None,
                    "target_date": r["target_date"].isoformat(),
                    "so_number": r["so_number"],
                    "style": r["style"],
                    "color": r["color"],
                    "size": r["size"],
                    "line": r["line"],
                    "exists": r["exists"],
                    "reasons": why,
                }
            )
        else:
            chosen.append(r)
    return chosen, skipped


def _log(session: Session, **values: Any) -> dict[str, Any]:
    values.setdefault("skipped", [])
    row = session.execute(
        text(
            """
            INSERT INTO kanban_syncs (started_at, trigger, actor, file_hash, ok, unchanged,
                                      day_from, inserted, updated, skipped, error, cards)
            VALUES (:started_at, :trigger, :actor, :file_hash, :ok, :unchanged, :day_from,
                    :inserted, :updated, CAST(:skipped AS jsonb), :error,
                    CAST(:cards AS text[]))
            RETURNING *
            """
        ),
        {
            "file_hash": None,
            "unchanged": False,
            "day_from": None,
            "inserted": 0,
            "updated": 0,
            "error": None,
            "cards": [],
            **values,
            "skipped": json.dumps(values["skipped"]),
        },
    ).one()
    session.commit()
    return as_dict(row)


def as_dict(row: Any) -> dict[str, Any]:
    out = dict(row._mapping)
    out["skipped_count"] = len(out["skipped"] or [])
    return out


def sync(
    session: Session, *, trigger: str = "auto", actor: str | None = None, force: bool = False
) -> dict[str, Any] | None:
    """One run; its `kanban_syncs` row, or None when another run holds the lock. The lock is held
    on a connection of its own: the session commits (and may change connection) on the way."""
    with get_engine().connect() as lock:
        if not lock.scalar(text(LOCK)):
            lock.rollback()
            return None
        lock.commit()
        try:
            return _run(session, trigger, actor, force)
        finally:
            lock.execute(text(UNLOCK))
            lock.commit()


def _run(session: Session, trigger: str, actor: str | None, force: bool) -> dict[str, Any]:
    started = now_utc()
    base: dict[str, Any] = {"started_at": started, "trigger": trigger, "actor": actor}
    try:
        data = dropbox_source.fetch()
    except ApiError as exc:
        return _log(session, **base, ok=False, error=exc.message)
    digest = f"{READS}:{hashlib.sha256(data).hexdigest()}"
    last = session.scalar(
        text(
            "SELECT file_hash FROM kanban_syncs WHERE ok AND file_hash IS NOT NULL "
            "ORDER BY started_at DESC, id DESC LIMIT 1"
        )
    )
    if last == digest and not force:
        return _log(session, **base, file_hash=digest, ok=True, unchanged=True)
    day_from = today_local() - timedelta(days=DAYS_BACK)
    try:
        wb = kanban_import.open_workbook(data)
        try:
            preview = kanban_import.preview_workbook(session, wb)
            breakdowns = kanban_cards.read(wb)
        finally:
            wb.close()
        chosen, skipped = choose(preview["rows"], day_from)
        report = kanban_import.import_rows(session, chosen) if chosen else {}
        cards = kanban_cards.apply(session, breakdowns)  # committed with the run's row
    except ApiError as exc:
        session.rollback()
        return _log(session, **base, file_hash=digest, ok=False, error=exc.message)
    return _log(
        session,
        **base,
        file_hash=digest,
        ok=True,
        day_from=day_from,
        inserted=int(report.get("inserted", 0)),
        updated=int(report.get("updated", 0)),
        skipped=skipped,
        cards=cards,
    )


def latest(session: Session) -> dict[str, Any]:
    """The last run, and the last run that read the workbook (imported or failed reading it)."""
    last = session.execute(
        text("SELECT * FROM kanban_syncs ORDER BY started_at DESC, id DESC LIMIT 1")
    ).first()
    read = session.execute(
        text(
            "SELECT * FROM kanban_syncs WHERE NOT unchanged AND (ok OR file_hash IS NOT NULL) "
            "ORDER BY started_at DESC, id DESC LIMIT 1"
        )
    ).first()
    return {
        "last": as_dict(last) if last else None,
        "last_import": as_dict(read) if read else None,
    }


def _sync_once() -> None:
    with session_factory()() as session:
        run = sync(session)
    if run and not run["ok"]:
        log.warning("kanban sync failed: %s", run["error"])
    elif run and not run["unchanged"]:
        log.info(
            "kanban synced: %d new, %d updated, %d left out",
            run["inserted"],
            run["updated"],
            run["skipped_count"],
        )


async def sync_forever() -> None:
    """Background task of the backend (started with the broker)."""
    while True:
        if enabled():
            try:
                await asyncio.to_thread(_sync_once)
            except Exception:
                log.exception("could not sync the kanban from Dropbox")
        await asyncio.sleep(max(5, get_settings().kanban_sync_minutes) * 60)
