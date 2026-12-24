"""Terima benang (spec 2026-12-24-yarn-per-kanban-design.md, over 2026-12-23's):
the yarn a line takes at the yarn warehouse, in whole grams, and the yarn added later with a reason.

Per kanban item (the user, 2026-12-24; per batch the day before): its barcode is scanned at the yarn
warehouse and shows at once which yarns it needs and how many grams (app/yarn_needs.py); what is
handed over is a RECEIPT of that job, in parts if need be, up to what it needs. Yarn taken on top of
it is an EXTRA (Tambah benang) of the job where it was spoiled or short, with one of REASONS and,
when it was a worker's mistake, that worker. Receipts of the batches before stay readable and can be
cancelled. The tables are append-only: a wrong entry gets a yarn_cancellations row, and every sum
reads the view yarn_active. Every scan of an item is kept too (yarn_scans), and from the second one
on the leader says why it is scanned again (SCAN_REASONS). Separate from Produksi: no scan waits
for yarn, yarn is never pieces.
"""

import re
import uuid
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import changes, product_photos
from app.clock import today_local
from app.deps import SessionUser, check_line_access
from app.errors import ApiError
from app.models import (
    Line,
    Operator,
    Product,
    YarnBatch,
    YarnCancellation,
    YarnEntry,
    YarnScan,
    YarnScanReason,
)
from app.scan_corrections import line_workers
from app.scans import planned_line
from app.schemas import YarnExtraIn, YarnReceiptIn, YarnScanIn
from app.shipment import find_product, so_key
from app.summary import NET_SCAN_QTY, local_day_bounds
from app.worker_report import part_label
from app.yarn_needs import Needs, needs_of

OTHER = "LAINNYA"
MIN_NOTE = 5
MAX_DAYS = 366

# Why a line needs more yarn (the user, 2026-12-23), in the order the screen lists them; the screen
# gets them from here. A code is stored, so one in use is never renamed. The second value answers
# "Kesalahan worker?" beforehand: by nature a worker's mistake, never one, or None: the leader says.
REASONS: dict[str, tuple[str, bool | None]] = {
    "SALAH_RAJUT": ("Salah rajut, dibongkar atau diulang", True),
    "SALAH_UKURAN": ("Salah ukuran atau pola", True),
    "SALAH_WARNA": ("Salah warna benang", True),
    "PANEL_RUSAK": ("Panel rusak atau bolong", None),
    "PERBAIKAN_QC": ("Perbaikan dari QC", None),
    "BENANG_PUTUS": ("Benang putus atau kusut", None),
    "BENANG_CACAT": ("Benang cacat dari gudang", False),
    "MESIN": ("Mesin bermasalah", False),
    "HILANG": ("Benang hilang atau tercecer", None),
    "ESTIMASI_KURANG": ("Estimasi kurang", False),
    OTHER: ("Lainnya", None),
}

# Why a kanban item is scanned a second time or more (the user, 2026-12-24), as the dropdown lists
# them; the same rules as REASONS. The second value is what the screen does next (YarnJob).
SCAN_REASONS: dict[str, tuple[str, str | None]] = {
    "AMBIL_SISA": ("Ambil sisa benang", None),
    "BELUM_DISIMPAN": ("Scan sebelumnya belum disimpan", None),
    "BENANG_KURANG": ("Benang kurang atau rusak, perlu tambahan", "EXTRA"),
    "CEK_DATA": ("Cek data benang saja", None),
    "SALAH_SCAN": ("Salah scan", "CLOSE"),
    OTHER: ("Lainnya", None),
}


def scan_reason_text(code: str | None) -> str | None:
    return SCAN_REASONS[code][0] if code in SCAN_REASONS else code


def reason_text(code: str | None) -> str:
    return REASONS[code][0] if code in REASONS else (code or "")


def yarn_name(raw: str) -> str:
    """Upper case, single spaces: "Night  navy" and "NIGHT NAVY" are one yarn. A barcode scanned
    into the name's box is refused."""
    name = " ".join(raw.split()).upper()
    if re.fullmatch(r"\d{8,}", name):
        raise ApiError(422, "yarn_is_barcode", f"{name} adalah barcode, bukan nama benang")
    return name


def colour_yarns(color: str | None) -> list[str]:
    """The yarns a job most likely needs: its colour split at "/" (NIGHT NAVY/RED PAPRIKA)."""
    names = [" ".join(part.split()).upper() for part in (color or "").split("/")]
    return list(dict.fromkeys(n for n in names if n))


# ---- which job, which line -------------------------------------------------------------------


def _product(session: Session, code: str) -> Product:
    product, sharing = find_product(session, code.strip().upper())
    if product is None:
        message = f"UPC ini dipakai {sharing} kanban" if sharing > 1 else "Barcode tidak terdaftar"
        raise ApiError(404, "item_not_found", message)
    return product


def _line(session: Session, user: SessionUser, code: str | None, product: Product | None) -> Line:
    """The line that takes the yarn: a leader's own; for an admin the one asked, else the job's."""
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


def _line_or_every(session: Session, user: SessionUser, code: str | None) -> Line | None:
    """What a list covers: a leader's own line, for an admin the line asked or None = every line."""
    return _line(session, user, code, None) if code or not user.is_admin else None


def yarn_names(session: Session, user: SessionUser, line_code: str | None) -> list[str]:
    """Names to choose from while typing, so one yarn keeps one name: every name used before and the
    colours of the line's jobs of about now (KANBAN day from a month back to two weeks ahead)."""
    line = _line_or_every(session, user, line_code)
    today = today_local()
    names = set(session.scalars(select(YarnEntry.yarn).distinct()))
    colours = select(Product.color).where(
        Product.kanban_date.between(today - timedelta(days=30), today + timedelta(days=14))
    )
    if line is not None:
        colours = colours.where(Product.line_id == line.id)
    for color in session.scalars(colours.distinct()):
        names.update(colour_yarns(color))
    return sorted(names)


# ---- one batch (until 2026-12-24) ------------------------------------------------------------

_TOTALS = """
SELECT yarn, (array_agg(estimate_g ORDER BY created_at, entry_id))[1] AS estimate_g,
       sum(qty_g)::int AS received_g
FROM yarn_active WHERE batch_id = :b
GROUP BY yarn ORDER BY min(created_at), yarn
"""


def _totals(session: Session, batch_id: uuid.UUID) -> list[dict[str, Any]]:
    """The batch's yarns: estimate, received, and what is left of the estimate."""
    return [
        {
            "yarn": r.yarn,
            "estimate_g": r.estimate_g,
            "received_g": r.received_g,
            "left_g": max(0, r.estimate_g - r.received_g),
        }
        for r in session.execute(text(_TOTALS), {"b": batch_id})
    ]


def _cancelled(c: YarnCancellation | None) -> dict[str, Any] | None:
    return {"reason": c.reason, "actor": c.actor, "at": c.created_at} if c else None


def _batch_view(session: Session, found: YarnBatch) -> dict[str, Any]:
    line = session.get(Line, found.line_id)
    assert line is not None  # foreign key
    rows = session.execute(
        select(YarnEntry, YarnCancellation)
        .outerjoin(YarnCancellation, YarnCancellation.entry_id == YarnEntry.entry_id)
        .where(YarnEntry.batch_id == found.batch_id)
        .order_by(YarnEntry.created_at.desc(), YarnEntry.yarn, YarnEntry.entry_id)
    ).all()
    return {
        "batch_id": found.batch_id,
        "number": found.number,
        "line": line.code,
        "at": found.created_at,
        "yarns": _totals(session, found.batch_id),
        "entries": [
            {
                "entry_id": e.entry_id,
                "yarn": e.yarn,
                "estimate_g": e.estimate_g,
                "qty_g": e.qty_g,
                "actor": e.actor,
                "at": e.created_at,
                "cancelled": _cancelled(c),
            }
            for e, c in rows
        ],
    }


def batch(session: Session, user: SessionUser, batch_id: uuid.UUID) -> dict[str, Any]:
    found = session.get(YarnBatch, batch_id)
    if found is None:
        raise ApiError(404, "batch_not_found", "Batch benang ini tidak ditemukan")
    check_line_access(user, found.line_id)
    return _batch_view(session, found)


# ---- one job ---------------------------------------------------------------------------------


def _job_workers(session: Session, barcode: str) -> list[dict[str, Any]]:
    """Who scanned the job at a line (edits counted), with what, the most pieces first: one of them
    is usually who made the mistake."""
    rows = session.execute(
        text(
            "SELECT o.badge_code AS badge, coalesce(o.nickname, o.name) AS name,"
            f" pr.name AS process, e.part, sum({NET_SCAN_QTY}) AS qty, min(e.scanned_at) AS first"
            " FROM scan_events e JOIN stations s ON s.id = e.station_id"
            " JOIN operators o ON o.badge_code = e.operator_badge"
            " JOIN processes pr ON pr.code = e.process_code"
            " WHERE e.barcode = :b AND e.status = 'ACCEPTED' AND s.default_action IS NULL"
            f" GROUP BY 1, 2, 3, 4 HAVING sum({NET_SCAN_QTY}) > 0 ORDER BY first, badge"
        ),
        {"b": barcode},
    )
    workers: dict[str, dict[str, Any]] = {}
    for r in rows:
        w = workers.setdefault(r.badge, {"badge": r.badge, "name": r.name, "processes": [], "n": 0})
        w["processes"].append(part_label(r.process, r.part))
        w["n"] += int(r.qty)
    return sorted(workers.values(), key=lambda w: -int(w["n"]))


_JOB_RECEIPTS = """
SELECT e.entry_id, e.yarn, e.estimate_g, e.qty_g, l.code AS line, e.actor, e.created_at AS at,
       c.reason AS c_reason, c.actor AS c_actor, c.created_at AS c_at
FROM yarn_entries e
JOIN lines l ON l.id = e.line_id
LEFT JOIN yarn_cancellations c ON c.entry_id = e.entry_id
WHERE e.barcode = :b AND e.kind = 'RECEIPT'
ORDER BY e.created_at DESC, e.yarn, e.entry_id
"""


def _with_cancelled(r: Any) -> dict[str, Any]:
    row = dict(r._mapping)
    reason, actor, at = row.pop("c_reason"), row.pop("c_actor"), row.pop("c_at")
    row["cancelled"] = {"reason": reason, "actor": actor, "at": at} if at else None
    return row


def _job_yarns(
    product: Product, needs: Needs, receipts: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The item's yarns: what it needs (in the BOM's order), what was received at any line, what is
    left. Without a list its colours, whose grams (`estimate_g` None) the leader types; and always
    every other yarn received for it, with the estimate it was received with."""
    received: dict[str, int] = {}
    estimates: dict[str, int] = {}
    for r in receipts:  # newest first
        if r["cancelled"] is None:
            received[r["yarn"]] = received.get(r["yarn"], 0) + r["qty_g"]
            estimates.setdefault(r["yarn"], r["estimate_g"])
    names = list(needs.yarns) or colour_yarns(product.color)
    names += sorted(y for y in received if y not in names)
    rows = []
    for yarn in names:
        estimate = needs.yarns.get(yarn) or estimates.get(yarn)
        have = received.get(yarn, 0)
        rows.append(
            {
                "yarn": yarn,
                "needed": yarn in needs.yarns,
                "estimate_g": estimate,
                "received_g": have,
                "left_g": None if estimate is None else max(0, estimate - have),
            }
        )
    return rows


def _job_receipts(session: Session, barcode: str) -> list[dict[str, Any]]:
    return [_with_cancelled(r) for r in session.execute(text(_JOB_RECEIPTS), {"b": barcode})]


_JOB_SCANS = """
SELECT s.scan_id, row_number() OVER (ORDER BY s.created_at, s.scan_id) AS number, l.code AS line,
       s.actor, s.created_at AS at, r.reason_code, r.note
FROM yarn_scans s
JOIN lines l ON l.id = s.line_id
LEFT JOIN yarn_scan_reasons r ON r.scan_id = s.scan_id
WHERE s.barcode = :b
ORDER BY number DESC
"""


def _so_scanned(session: Session, product: Product) -> int:
    """The other kanban items of its SO scanned already: only told, an SO has many items."""
    if not so_key(product.so_number):
        return 0
    return int(
        session.scalar(
            text(
                "SELECT count(DISTINCT s.barcode) FROM yarn_scans s"
                " JOIN products p ON p.barcode = s.barcode"
                " WHERE so_key(p.so_number) = so_key(:so) AND p.barcode <> :b"
            ),
            {"so": product.so_number, "b": product.barcode},
        )
        or 0
    )


def _job_view(session: Session, product: Product, line: Line, needs: Needs) -> dict[str, Any]:
    photo = None if product.image_url else product_photos.find(session, product)
    receipts = _job_receipts(session, product.barcode)
    yarns = _job_yarns(product, needs, receipts)
    extras = session.execute(
        text(
            "SELECT entry_id, yarn, qty_g, reason_code, created_at AS at FROM yarn_active"
            " WHERE kind = 'EXTRA' AND barcode = :b AND line_id = :l"
            " ORDER BY created_at DESC, entry_id"
        ),
        {"b": product.barcode, "l": line.id},
    )
    return {
        "product": {
            "barcode": product.barcode,
            "product_type": product.product_type,
            "sku": product.sku,
            "so_number": product.so_number,
            "style": product.style,
            "color": product.color,
            "size": product.size,
            "qty": product.qty,
            "account": product.account,
            "stock": product.note,
            "target_date": product.target_date,
            "planned_line": planned_line(session, product),
            "image_thumb_url": product.image_url or (photo["thumb_url"] if photo else None),
        },
        "line": line.code,
        "source": needs.source,
        "problem": needs.problem,
        "yarns": yarns,
        "others": needs.others,
        "receipts": receipts,
        "suggested": [y["yarn"] for y in yarns],
        "workers": _job_workers(session, product.barcode),
        "line_workers": [
            {"badge": w.badge_code, "name": w.nickname or w.name}
            for w in line_workers(session, line.id)
        ],
        "extras": [{**r._mapping, "reason": reason_text(r.reason_code)} for r in extras],
        "scans": [
            {**r._mapping, "reason": scan_reason_text(r.reason_code)}
            for r in session.execute(text(_JOB_SCANS), {"b": product.barcode})
        ],
        "so_scanned": _so_scanned(session, product),
        "scan_reasons": [
            {"code": code, "label": label, "next": then}
            for code, (label, then) in SCAN_REASONS.items()
        ],
    }


def job(session: Session, user: SessionUser, code: str, line_code: str | None) -> dict[str, Any]:
    product = _product(session, code)
    line = _line(session, user, line_code, product)
    return _job_view(session, product, line, needs_of(product))


def _operator(session: Session, badge: str) -> Operator:
    found = session.scalar(
        select(Operator).where(Operator.badge_code == badge.strip(), Operator.active.is_(True))
    )
    if found is None:
        raise ApiError(404, "operator_not_found", f"NIK {badge.strip()} tidak dikenal")
    return found


def worker(session: Session, badge: str) -> dict[str, str]:
    """An ID card scanned (or a NIK typed) in Tambah benang: any active worker."""
    found = _operator(session, badge)
    return {"badge": found.badge_code, "name": found.nickname or found.name}


# ---- writes ----------------------------------------------------------------------------------


def _lock(session: Session, about: str) -> None:
    """One writer per job (or old batch): two receipts at once never both take what is left. Its own
    key: yarn never waits for the scans."""
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"yarn:{about}"})


def _stored(session: Session, entry_id: uuid.UUID, **sent: Any) -> bool:
    """Whether this entry is stored already (a retry after a lost answer). Sent again with anything
    else in it than what is stored, it is refused: the change would be dropped without a word."""
    entry = session.get(YarnEntry, entry_id)
    if entry is None:
        return False
    if any(getattr(entry, field) != value for field, value in sent.items()):
        raise ApiError(
            409,
            "already_saved",
            f"{entry.yarn} {entry.qty_g} g sudah tersimpan. Tutup, lalu cek di daftar",
        )
    return True


def scan(
    session: Session, user: SessionUser, body: YarnScanIn, *, demo: bool = False
) -> dict[str, Any]:
    """A kanban item scanned at the yarn warehouse: kept, whether or not yarn is received after it,
    so a second scan is seen. Returns the item. Commits."""
    product = _product(session, body.barcode)
    line = _line(session, user, body.line, product)
    needs = needs_of(product)  # before the lock: it may read Salesforce
    _lock(session, product.barcode)
    found = session.get(YarnScan, body.scan_id)
    if found is not None and found.barcode != product.barcode:
        raise ApiError(409, "already_saved", "Scan ini sudah tercatat untuk kanban lain")
    if found is None:
        session.add(
            YarnScan(
                scan_id=body.scan_id,
                barcode=product.barcode,
                line_id=line.id,
                demo=demo,
                actor=user.name,
            )
        )
        session.flush()
        changes.record(session, "yarn", line_id=line.id, barcode=product.barcode, what="scan")
    session.commit()
    return _job_view(session, product, line, needs)


def explain_scan(
    session: Session, user: SessionUser, scan_id: uuid.UUID, code: str, note: str | None
) -> dict[str, Any]:
    """Why the item was scanned again. Said once: the same answer again changes nothing, another
    one is refused. Returns the item. Commits."""
    found = session.get(YarnScan, scan_id)
    if found is None:
        raise ApiError(404, "scan_not_found", "Scan ini tidak ditemukan")
    check_line_access(user, found.line_id)
    note = (note or "").strip() or None
    if code not in SCAN_REASONS:
        raise ApiError(422, "bad_reason", "Pilih alasan dari daftar")
    if code == OTHER and len(note or "") < MIN_NOTE:
        raise ApiError(
            422, "note_required", f"Tulis penjelasan untuk Lainnya (minimal {MIN_NOTE} huruf)"
        )
    _lock(session, found.barcode)
    said = session.get(YarnScanReason, scan_id)
    if said is None:
        session.add(YarnScanReason(scan_id=scan_id, reason_code=code, note=note, actor=user.name))
        session.flush()
        changes.record(session, "yarn", line_id=found.line_id, barcode=found.barcode, what="scan")
    elif (said.reason_code, said.note) != (code, note):
        raise ApiError(409, "already_saved", "Alasan scan ini sudah tersimpan")
    session.commit()
    product, line = session.get(Product, found.barcode), session.get(Line, found.line_id)
    assert product is not None and line is not None  # foreign keys
    return _job_view(session, product, line, needs_of(product))


def receive(
    session: Session, user: SessionUser, body: YarnReceiptIn, *, demo: bool = False
) -> dict[str, Any]:
    """The yarns handed over for one kanban item, all or none. The first receipt of a yarn may be
    above what the item needs (a cone is not cut); after it only what is left, the rest is Tambah
    benang. Commits."""
    product = _product(session, body.barcode)
    line = _line(session, user, body.line, product)
    needs = needs_of(product)  # before the lock: it may read Salesforce
    _lock(session, product.barcode)
    have = {
        y["yarn"]: y for y in _job_yarns(product, needs, _job_receipts(session, product.barcode))
    }
    seen: set[str] = set()
    written = False
    for item in body.items:
        yarn = yarn_name(item.yarn)
        if yarn in seen:
            raise ApiError(422, "duplicate_yarn", f"{yarn} ada dua kali")
        seen.add(yarn)
        if _stored(session, item.entry_id, barcode=product.barcode, yarn=yarn, qty_g=item.qty_g):
            continue
        before = have.get(yarn)
        estimate = (before["estimate_g"] if before else None) or item.estimate_g
        if estimate is None:
            raise ApiError(422, "estimate_required", f"{yarn}: isi dulu berapa gram permintaannya")
        if before and before["received_g"] > 0 and item.qty_g > before["left_g"]:
            left = before["left_g"]
            raise ApiError(
                422,
                "over_estimate",
                f"{yarn}: tinggal {left} g dari permintaan; lebihnya dicatat lewat Tambah benang",
                details={"left_g": left},
            )
        session.add(
            YarnEntry(
                entry_id=item.entry_id,
                kind="RECEIPT",
                line_id=line.id,
                barcode=product.barcode,
                yarn=yarn,
                estimate_g=estimate,
                qty_g=item.qty_g,
                demo=demo,
                actor=user.name,
            )
        )
        written = True
    if written:
        session.flush()
        changes.record(session, "yarn", line_id=line.id, barcode=product.barcode, what="receipt")
    session.commit()
    return _job_view(session, product, line, needs)


def add_extra(
    session: Session, user: SessionUser, body: YarnExtraIn, *, demo: bool = False
) -> dict[str, Any]:
    """Tambah benang: more yarn for a job, with a reason and, when it was a worker's mistake, who.
    No limit and no approval (the leader decides). Commits."""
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
    badge = (body.operator_badge or "").strip() or None
    if badge is not None:
        badge = _operator(session, badge).badge_code
    _lock(session, product.barcode)
    entry = {
        "barcode": product.barcode,
        "yarn": yarn,
        "qty_g": body.qty_g,
        "reason_code": body.reason_code,
        "note": note,
        "operator_badge": badge,
    }
    if not _stored(session, body.entry_id, **entry):
        session.add(
            YarnEntry(
                entry_id=body.entry_id,
                kind="EXTRA",
                line_id=line.id,
                demo=demo,
                actor=user.name,
                **entry,
            )
        )
        session.flush()
        changes.record(session, "yarn", line_id=line.id, barcode=product.barcode, what="extra")
    session.commit()
    return _job_view(session, product, line, needs_of(product))


def cancel(session: Session, user: SessionUser, entry_id: uuid.UUID, reason: str) -> dict[str, Any]:
    """Take a wrong entry back, with a reason; it is recorded again as a new one. Cancelling twice
    changes nothing. Commits."""
    entry = session.get(YarnEntry, entry_id)
    if entry is None:
        raise ApiError(404, "entry_not_found", "Catatan benang ini tidak ditemukan")
    check_line_access(user, entry.line_id)
    _lock(session, entry.barcode or str(entry.batch_id))
    found = session.get(YarnBatch, entry.batch_id) if entry.batch_id else None
    if session.get(YarnCancellation, entry_id) is None:
        session.add(YarnCancellation(entry_id=entry_id, reason=reason.strip(), actor=user.name))
        session.flush()
        about = {"batch": found.number} if found else {"barcode": entry.barcode}
        changes.record(session, "yarn", line_id=entry.line_id, what="cancel", **about)
    session.commit()
    return {"entry_id": entry_id, "batch": _batch_view(session, found) if found else None}


def forget_demo_scans(session: Session, barcode: str) -> int:
    """Reset job ini: the demo bar's scans of the job go, so its next scan is the first again (the
    trigger lets only those be deleted). How many. Commits."""
    demo = "SELECT scan_id FROM yarn_scans WHERE barcode = :b AND demo"
    session.execute(
        text(f"DELETE FROM yarn_scan_reasons WHERE scan_id IN ({demo})"), {"b": barcode}
    )
    gone = session.scalars(
        text("DELETE FROM yarn_scans WHERE barcode = :b AND demo RETURNING line_id"), {"b": barcode}
    ).all()
    if gone:
        changes.record(session, "yarn", line_id=gone[0], barcode=barcode, what="scan")
    session.commit()
    return len(gone)


# ---- the lists -------------------------------------------------------------------------------

# A job's yarn (or an old batch's) with a receipt in the period, with its whole totals (the rest
# received today shows the full item, not half of it). One whose receipts were all cancelled stays,
# as cancelled.
_ROWS = """
WITH hit AS (
    SELECT batch_id, barcode, yarn, max(created_at) AS at FROM yarn_entries
    WHERE kind = 'RECEIPT' AND created_at >= :start AND created_at < :end
      AND (CAST(:line AS integer) IS NULL OR line_id = :line)
    GROUP BY batch_id, barcode, yarn
), totals AS (
    SELECT h.batch_id, h.barcode, h.yarn, h.at,
           -- a batch kept its first estimate; a job's follows what it needs, so its latest
           CASE WHEN h.batch_id IS NOT NULL THEN
               (array_agg(e.estimate_g ORDER BY e.created_at, e.entry_id)
                    FILTER (WHERE c.entry_id IS NULL))[1]
           ELSE
               (array_agg(e.estimate_g ORDER BY e.created_at DESC, e.entry_id)
                    FILTER (WHERE c.entry_id IS NULL))[1]
           END AS estimate_g,
           coalesce(sum(e.qty_g) FILTER (WHERE c.entry_id IS NULL), 0)::int AS received_g,
           string_agg(DISTINCT l.code, ', ') AS line
    FROM hit h
    JOIN yarn_entries e ON e.kind = 'RECEIPT' AND e.yarn = h.yarn
         AND (e.batch_id = h.batch_id OR e.barcode = h.barcode)
    JOIN lines l ON l.id = e.line_id
    LEFT JOIN yarn_cancellations c ON c.entry_id = e.entry_id
    GROUP BY h.batch_id, h.barcode, h.yarn, h.at
)
SELECT t.batch_id, b.number, t.barcode, p.so_number, p.style, p.color, p.size, p.qty,
       t.line, t.at, t.yarn, coalesce(t.estimate_g, 0) AS estimate_g, t.received_g,
       greatest(coalesce(t.estimate_g, 0) - t.received_g, 0) AS left_g,
       t.estimate_g IS NULL AS cancelled, n.scans, n.codes, n.notes
FROM totals t
CROSS JOIN LATERAL (
    SELECT count(*)::int AS scans,
           array_agg(r.reason_code ORDER BY s.created_at, s.scan_id) AS codes,
           array_agg(r.note ORDER BY s.created_at, s.scan_id) AS notes
    FROM yarn_scans s LEFT JOIN yarn_scan_reasons r ON r.scan_id = s.scan_id
    WHERE s.barcode = t.barcode
) n
LEFT JOIN yarn_batches b ON b.batch_id = t.batch_id
LEFT JOIN products p ON p.barcode = t.barcode
ORDER BY max(t.at) OVER (PARTITION BY t.batch_id, t.barcode) DESC, t.barcode, t.batch_id, t.yarn
"""

_EXTRAS = """
SELECT e.entry_id, p.barcode, p.so_number, p.style, p.color, p.size, l.code AS line, e.yarn,
       e.qty_g, e.reason_code, e.note, e.operator_badge,
       coalesce(o.nickname, o.name) AS operator_name, e.actor, e.created_at AS at,
       c.reason AS c_reason, c.actor AS c_actor, c.created_at AS c_at
FROM yarn_entries e
JOIN products p ON p.barcode = e.barcode
JOIN lines l ON l.id = e.line_id
LEFT JOIN operators o ON o.badge_code = e.operator_badge
LEFT JOIN yarn_cancellations c ON c.entry_id = e.entry_id
WHERE e.kind = 'EXTRA' AND e.created_at >= :start AND e.created_at < :end
  AND (CAST(:line AS integer) IS NULL OR e.line_id = :line)
ORDER BY e.created_at DESC, e.entry_id
"""


def _row(r: Any) -> dict[str, Any]:
    row = dict(r._mapping)
    codes, notes = row.pop("codes") or [], row.pop("notes") or []
    # The first scan needs no reason; every later one has its place, also while nobody said why.
    row["scan_reasons"] = [
        f"{scan_reason_text(code)}: {note}" if note else scan_reason_text(code)
        for code, note in zip(codes[1:], notes[1:], strict=True)
    ]
    return row


def _extra_row(r: Any) -> dict[str, Any]:
    row = _with_cancelled(r)
    row["reason"] = reason_text(row["reason_code"])
    return row


def listing(
    session: Session, user: SessionUser, day_from: date, day_to: date, line_code: str | None
) -> dict[str, Any]:
    """The screen's two lists for factory days `day_from`..`day_to`: a leader's own line, for an
    admin the line asked or every line."""
    if day_to < day_from:
        raise ApiError(422, "bad_period", "Tanggal akhir sebelum tanggal awal")
    if (day_to - day_from).days + 1 > MAX_DAYS:
        raise ApiError(422, "period_too_long", f"Periode paling lama {MAX_DAYS} hari")
    line = _line_or_every(session, user, line_code)
    choices = select(Line).order_by(Line.id)
    if not user.is_admin:
        choices = choices.where(Line.id == user.line_id)
    params = {
        "start": local_day_bounds(day_from)[0],
        "end": local_day_bounds(day_to)[1],
        "line": line.id if line else None,
    }
    return {
        "rows": [_row(r) for r in session.execute(text(_ROWS), params)],
        "extras": [_extra_row(r) for r in session.execute(text(_EXTRAS), params)],
        "lines": [{"code": x.code, "name": x.name} for x in session.scalars(choices)],
        "reasons": [
            {"code": code, "label": label, "worker": worker_fault}
            for code, (label, worker_fault) in REASONS.items()
        ],
    }
