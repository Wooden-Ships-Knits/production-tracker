"""Terima benang (spec 2026-12-23-yarn-receiving-design.md): the yarn a line receives from the yarn
warehouse for a kanban job, in whole grams, and the yarn added later with a reason.

Everything is counted per line + job + yarn (two lines may make one job; each records its own).
A RECEIPT carries the estimate typed from the warehouse's paper; the rest of a delivery is received
without a reason up to that estimate, and anything after it is an EXTRA (Tambah benang) with one of
REASONS. Both tables are append-only: a wrong entry gets a yarn_cancellations row, and every sum
reads the view yarn_active. Separate from Produksi: no scan waits for yarn, yarn is never pieces.
"""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import changes, product_photos
from app.deps import SessionUser, check_line_access
from app.errors import ApiError
from app.models import Line, Product, YarnCancellation, YarnEntry
from app.scans import planned_line
from app.schemas import YarnExtraIn, YarnReceiptIn
from app.shipment import find_product
from app.summary import local_day_bounds

OTHER = "LAINNYA"
MIN_NOTE = 5
MAX_DAYS = 366

# Why a line needs more yarn than it received (the user, 2026-12-23), in the order the screen lists
# them; the screen gets them from here. A code is stored, so one in use is never renamed.
REASONS: dict[str, str] = {
    "SALAH_RAJUT": "Salah rajut, dibongkar atau diulang",
    "SALAH_UKURAN": "Salah ukuran atau pola",
    "SALAH_WARNA": "Salah warna benang",
    "PANEL_RUSAK": "Panel rusak atau bolong",
    "PERBAIKAN_QC": "Perbaikan dari QC",
    "BENANG_PUTUS": "Benang putus atau kusut",
    "BENANG_CACAT": "Benang cacat dari gudang",
    "MESIN": "Mesin bermasalah",
    "HILANG": "Benang hilang atau tercecer",
    "ESTIMASI_KURANG": "Estimasi kurang",
    OTHER: "Lainnya",
}


def yarn_name(raw: str) -> str:
    """Upper case, single spaces: "Night  navy" and "NIGHT NAVY" are one yarn."""
    return " ".join(raw.split()).upper()


def suggested_yarns(color: str | None) -> list[str]:
    """The yarns a job most likely needs: its colour split at "/" (NIGHT NAVY/RED PAPRIKA)."""
    names = [yarn_name(part) for part in (color or "").split("/")]
    return list(dict.fromkeys(n for n in names if n))


# ---- which job, which line -------------------------------------------------------------------


def _product(session: Session, code: str) -> Product:
    product, sharing = find_product(session, code.strip().upper())
    if product is None:
        message = f"UPC ini dipakai {sharing} kanban" if sharing > 1 else "Barcode tidak terdaftar"
        raise ApiError(404, "item_not_found", message)
    return product


def _line(session: Session, user: SessionUser, code: str | None, product: Product | None) -> Line:
    """The line that receives: a leader's own; for an admin the one asked, else the job's."""
    wanted: Line | None = None
    if code:
        wanted = session.scalar(select(Line).where(Line.code == code.strip().upper()))
        if wanted is None:
            raise ApiError(404, "line_not_found", f"Line {code} tidak ada")
    elif user.is_admin:
        wanted = session.get(Line, product.line_id) if product and product.line_id else None
    elif user.line_id is not None:
        wanted = session.get(Line, user.line_id)
    if wanted is None:
        raise ApiError(422, "line_required", "Pilih line yang menerima benang dulu")
    check_line_access(user, wanted.id)
    return wanted


# ---- one job ---------------------------------------------------------------------------------

_TOTALS = """
SELECT yarn,
       (array_agg(estimate_g ORDER BY created_at, entry_id)
            FILTER (WHERE kind = 'RECEIPT'))[1] AS estimate_g,
       coalesce(sum(qty_g) FILTER (WHERE kind = 'RECEIPT'), 0) AS received_g,
       coalesce(sum(qty_g) FILTER (WHERE kind = 'EXTRA'), 0) AS extra_g
FROM yarn_active WHERE barcode = :b AND line_id = :l
GROUP BY yarn ORDER BY min(created_at), yarn
"""


def _totals(session: Session, barcode: str, line_id: int) -> list[dict[str, Any]]:
    """The job's yarns at a line: estimate, received, added, and what is left of the estimate."""
    return [
        {
            "yarn": r.yarn,
            "estimate_g": r.estimate_g,
            "received_g": int(r.received_g),
            "extra_g": int(r.extra_g),
            "left_g": max(0, r.estimate_g - int(r.received_g)),
        }
        for r in session.execute(text(_TOTALS), {"b": barcode, "l": line_id})
    ]


def _entries(session: Session, barcode: str, line_id: int) -> list[dict[str, Any]]:
    """The job's history at a line, cancelled entries too, newest first."""
    rows = session.execute(
        select(YarnEntry, YarnCancellation)
        .outerjoin(YarnCancellation, YarnCancellation.entry_id == YarnEntry.entry_id)
        .where(YarnEntry.barcode == barcode, YarnEntry.line_id == line_id)
        .order_by(YarnEntry.created_at.desc(), YarnEntry.yarn, YarnEntry.entry_id)
    ).all()
    return [
        {
            "entry_id": e.entry_id,
            "kind": e.kind,
            "yarn": e.yarn,
            "estimate_g": e.estimate_g,
            "qty_g": e.qty_g,
            "reason": REASONS.get(e.reason_code, e.reason_code) if e.reason_code else None,
            "note": e.note,
            "actor": e.actor,
            "at": e.created_at,
            "cancelled": {"reason": c.reason, "actor": c.actor, "at": c.created_at} if c else None,
        }
        for e, c in rows
    ]


def _view(session: Session, product: Product, line: Line) -> dict[str, Any]:
    photo = None if product.image_url else product_photos.find(session, product)
    others = session.execute(
        text(
            "SELECT l.code AS line, sum(y.qty_g) AS total_g FROM yarn_active y"
            " JOIN lines l ON l.id = y.line_id"
            " WHERE y.barcode = :b AND y.line_id <> :l GROUP BY l.code ORDER BY l.code"
        ),
        {"b": product.barcode, "l": line.id},
    )
    return {
        "product": {
            "barcode": product.barcode,
            "product_type": product.product_type,
            "so_number": product.so_number,
            "style": product.style,
            "color": product.color,
            "size": product.size,
            "qty": product.qty,
            "planned_line": planned_line(session, product),
            "image_thumb_url": product.image_url or (photo["thumb_url"] if photo else None),
        },
        "line": line.code,
        "suggested": suggested_yarns(product.color),
        "yarns": _totals(session, product.barcode, line.id),
        "entries": _entries(session, product.barcode, line.id),
        "other_lines": [{"line": r.line, "total_g": int(r.total_g)} for r in others],
    }


def job(session: Session, user: SessionUser, code: str, line_code: str | None) -> dict[str, Any]:
    product = _product(session, code)
    return _view(session, product, _line(session, user, line_code, product))


# ---- writes ----------------------------------------------------------------------------------


def _lock(session: Session, barcode: str) -> None:
    """One writer per job: two receipts at once never both take what is left of an estimate. Its own
    key: yarn never waits for the job's scans."""
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"yarn:{barcode}"})


def _record(session: Session, line_id: int, barcode: str, what: str) -> None:
    changes.record(session, "yarn", line_id=line_id, barcode=barcode, what=what)


def receive(
    session: Session, user: SessionUser, body: YarnReceiptIn, *, demo: bool = False
) -> dict[str, Any]:
    """The yarns of one job a line received, all or none. A yarn received before goes on up to its
    first estimate. An entry_id already stored is left as it is (a retry). Commits."""
    product = _product(session, body.barcode)
    line = _line(session, user, body.line, product)
    _lock(session, product.barcode)
    have = {t["yarn"]: t for t in _totals(session, product.barcode, line.id)}
    seen: set[str] = set()
    written = 0
    for item in body.items:
        yarn = yarn_name(item.yarn)
        if yarn in seen:
            raise ApiError(422, "duplicate_yarn", f"{yarn} ada dua kali")
        seen.add(yarn)
        if session.get(YarnEntry, item.entry_id) is not None:
            continue
        before = have.get(yarn)
        estimate = item.estimate_g
        if before is not None:
            estimate = before["estimate_g"]
            if before["left_g"] <= 0:
                raise ApiError(
                    422,
                    "yarn_complete",
                    f"{yarn} sudah diterima sesuai estimasi; pakai Tambah benang dengan alasan",
                )
            if item.qty_g > before["left_g"]:
                raise ApiError(
                    422,
                    "over_estimate",
                    f"{yarn}: sisa estimasi {before['left_g']} g; lebihnya dicatat lewat"
                    " Tambah benang dengan alasan",
                    details={"left_g": before["left_g"]},
                )
        session.add(
            YarnEntry(
                entry_id=item.entry_id,
                kind="RECEIPT",
                barcode=product.barcode,
                line_id=line.id,
                yarn=yarn,
                estimate_g=estimate,
                qty_g=item.qty_g,
                demo=demo,
                actor=user.name,
            )
        )
        written += 1
    if written:
        session.flush()
        _record(session, line.id, product.barcode, "receipt")
    session.commit()
    return _view(session, product, line)


def add_extra(
    session: Session, user: SessionUser, body: YarnExtraIn, *, demo: bool = False
) -> dict[str, Any]:
    """Tambah benang: more of a yarn the line already received for this job, with a reason. No
    limit and no approval (the user: the leader decides). Commits."""
    product = _product(session, body.barcode)
    line = _line(session, user, body.line, product)
    yarn = yarn_name(body.yarn)
    note = (body.note or "").strip() or None
    if body.reason_code not in REASONS:
        raise ApiError(422, "bad_reason", "Pilih alasan dari daftar")
    if body.reason_code == OTHER and len(note or "") < MIN_NOTE:
        raise ApiError(
            422, "note_required", f"Tulis penjelasan untuk Lainnya (minimal {MIN_NOTE} huruf)"
        )
    _lock(session, product.barcode)
    if session.get(YarnEntry, body.entry_id) is None:
        have = {t["yarn"]: t for t in _totals(session, product.barcode, line.id)}
        if yarn not in have or have[yarn]["received_g"] <= 0:
            raise ApiError(
                422, "yarn_not_received", f"{yarn} belum diterima untuk job ini di line {line.code}"
            )
        # More of a yarn only the demo bar received (added from the list, without the bar) is demo
        # too: left behind, it would keep Reset job ini from cancelling that yarn's receipt.
        demo = demo or bool(
            session.scalar(
                text(
                    "SELECT bool_and(demo) FROM yarn_active WHERE kind = 'RECEIPT'"
                    " AND barcode = :b AND line_id = :l AND yarn = :y"
                ),
                {"b": product.barcode, "l": line.id, "y": yarn},
            )
        )
        session.add(
            YarnEntry(
                entry_id=body.entry_id,
                kind="EXTRA",
                barcode=product.barcode,
                line_id=line.id,
                yarn=yarn,
                qty_g=body.qty_g,
                reason_code=body.reason_code,
                note=note,
                demo=demo,
                actor=user.name,
            )
        )
        session.flush()
        _record(session, line.id, product.barcode, "extra")
    session.commit()
    return _view(session, product, line)


def cancel(session: Session, user: SessionUser, entry_id: uuid.UUID, reason: str) -> dict[str, Any]:
    """Take a wrong entry back, with a reason; it is recorded again as a new one. A yarn's last
    receipt stays while the yarn has a Tambah benang. Cancelling twice changes nothing. Commits."""
    entry = session.get(YarnEntry, entry_id)
    if entry is None:
        raise ApiError(404, "entry_not_found", "Catatan benang ini tidak ditemukan")
    check_line_access(user, entry.line_id)
    _lock(session, entry.barcode)
    if session.get(YarnCancellation, entry_id) is None:
        if entry.kind == "RECEIPT":
            others, extras = session.execute(
                text(
                    "SELECT count(*) FILTER (WHERE kind = 'RECEIPT' AND entry_id <> :e),"
                    " count(*) FILTER (WHERE kind = 'EXTRA') FROM yarn_active"
                    " WHERE barcode = :b AND line_id = :l AND yarn = :y"
                ),
                {"e": entry_id, "b": entry.barcode, "l": entry.line_id, "y": entry.yarn},
            ).one()
            if extras and not others:
                raise ApiError(
                    409, "has_extras", f"Batalkan dulu Tambah benang {entry.yarn} di job ini"
                )
        session.add(YarnCancellation(entry_id=entry_id, reason=reason.strip(), actor=user.name))
        session.flush()
        _record(session, entry.line_id, entry.barcode, "cancel")
    session.commit()
    product, line = session.get(Product, entry.barcode), session.get(Line, entry.line_id)
    assert product is not None and line is not None  # foreign keys
    return _view(session, product, line)


# ---- the lists -------------------------------------------------------------------------------

_JOB = "p.barcode, p.so_number, p.style, p.color, p.size, p.qty, l.code AS line"

# A yarn with any active entry in the period, with its whole totals (a receipt yesterday and an
# extra today is one full row, not half of one).
_ROWS = f"""
WITH hit AS (
    SELECT DISTINCT barcode, line_id, yarn FROM yarn_active
    WHERE created_at >= :start AND created_at < :end
      AND (CAST(:line AS integer) IS NULL OR line_id = :line)
)
SELECT {_JOB}, y.yarn,
       (array_agg(y.estimate_g ORDER BY y.created_at, y.entry_id)
            FILTER (WHERE y.kind = 'RECEIPT'))[1] AS estimate_g,
       coalesce(sum(y.qty_g) FILTER (WHERE y.kind = 'RECEIPT'), 0)::int AS received_g,
       coalesce(sum(y.qty_g) FILTER (WHERE y.kind = 'EXTRA'), 0)::int AS extra_g,
       sum(y.qty_g)::int AS total_g, max(y.created_at) AS last_at
FROM hit h
JOIN yarn_active y ON y.barcode = h.barcode AND y.line_id = h.line_id AND y.yarn = h.yarn
JOIN products p ON p.barcode = y.barcode
JOIN lines l ON l.id = y.line_id
GROUP BY p.barcode, l.code, y.yarn
ORDER BY last_at DESC, p.barcode, y.yarn
"""

_EXTRAS = f"""
SELECT y.entry_id, {_JOB}, y.yarn, y.qty_g, y.reason_code, y.note, y.actor, y.created_at AS at
FROM yarn_active y
JOIN products p ON p.barcode = y.barcode
JOIN lines l ON l.id = y.line_id
WHERE y.kind = 'EXTRA' AND y.created_at >= :start AND y.created_at < :end
  AND (CAST(:line AS integer) IS NULL OR y.line_id = :line)
ORDER BY y.created_at DESC, y.entry_id
"""


def listing(
    session: Session, user: SessionUser, day_from: date, day_to: date, line_code: str | None
) -> dict[str, Any]:
    """The screen's two lists for factory days `day_from`..`day_to`: a leader's own line, for an
    admin the line asked or every line."""
    if day_to < day_from:
        raise ApiError(422, "bad_period", "Tanggal akhir sebelum tanggal awal")
    if (day_to - day_from).days + 1 > MAX_DAYS:
        raise ApiError(422, "period_too_long", f"Periode paling lama {MAX_DAYS} hari")
    line = _line(session, user, line_code, None) if line_code or not user.is_admin else None
    choices = select(Line).order_by(Line.id)
    if not user.is_admin:
        choices = choices.where(Line.id == user.line_id)
    params = {
        "start": local_day_bounds(day_from)[0],
        "end": local_day_bounds(day_to)[1],
        "line": line.id if line else None,
    }
    extras = [dict(r._mapping) for r in session.execute(text(_EXTRAS), params)]
    for extra in extras:
        extra["reason"] = REASONS.get(extra["reason_code"], extra["reason_code"])
    return {
        "rows": [dict(r._mapping) for r in session.execute(text(_ROWS), params)],
        "extras": extras,
        "lines": [{"code": x.code, "name": x.name} for x in session.scalars(choices)],
        "reasons": [{"code": c, "label": label} for c, label in REASONS.items()],
    }
