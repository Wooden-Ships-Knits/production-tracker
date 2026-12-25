"""Log transaksi (spec 2026-12-18-transaction-log-design.md): every transaction of the lines and ST5
in a period, and every edit of one, for whoever is logged in: an admin every line and ST5, a line
leader their own line, the warehouse account ST5.

Nothing is copied: the rows are read from scan_events (scans at the lines, receipts at ST5, the
scans the server refused) and st5_sent (Kirim ke ST5, after its edits), and the edits from the
append-only rows each edit already leaves: scan_corrections and the ACCEPTED events an edit adds
(detail.corrects) for a production scan, warehouse_events UNRECEIVE and those added events for a
receipt, st5_transfer_corrections for a send. The rows of one edit share its correction_id; before
and after are worked out by replaying the edits of the same transaction in time order.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.deps import ENV_ADMIN, SessionUser
from app.errors import ApiError
from app.models import Line
from app.summary import NET_SCAN_QTY, RECEIPT_EDITS_CTE, item_detail, local_day_bounds

# The warehouse as a place of the log (its stations receive every line's goods).
ST5 = "ST5"
# The longest period one request reads: every row of it is sent to the page.
MAX_DAYS = 62


@dataclass(frozen=True)
class Scope:
    """What an account sees. `lines`: the line stations and the sends (of `line_id` alone when
    set); `warehouse`: the warehouse stations."""

    lines: bool
    warehouse: bool
    line_id: int | None

    def params(self) -> dict[str, Any]:
        return {"lines": self.lines, "warehouse": self.warehouse, "line": self.line_id}


# A scan's station is in the scope (`s` the stations alias).
_STATION_SCOPE = (
    "((s.default_action IS NULL AND :lines"
    " AND (CAST(:line AS integer) IS NULL OR s.line_id = :line))"
    " OR (s.default_action = 'SELESAI' AND :warehouse))"
)
# A send is in the scope (`t` the st5_sent / st5_transfers alias).
_TRANSFER_SCOPE = "(:lines AND (CAST(:line AS integer) IS NULL OR t.line_id = :line))"


def scope_of(session: Session, user: SessionUser, place: str | None) -> Scope:
    """The account's scope; an admin narrows it with `place` (a line code, or ST5)."""
    if user.role == "warehouse":
        return Scope(lines=False, warehouse=True, line_id=None)
    if user.role == "leader":
        if user.line_id is None:
            raise ApiError(403, "no_line", "Akun leader ini belum punya line")
        return Scope(lines=True, warehouse=False, line_id=user.line_id)
    if not place:
        return Scope(lines=True, warehouse=True, line_id=None)
    if place.strip().upper() == ST5:
        return Scope(lines=False, warehouse=True, line_id=None)
    line_id = session.scalar(text("SELECT id FROM lines WHERE code = :c"), {"c": place.strip()})
    if line_id is None:
        raise ApiError(422, "unknown_place", f"Line {place} tidak dikenal")
    return Scope(lines=True, warehouse=False, line_id=int(line_id))


def places(session: Session, user: SessionUser) -> list[str]:
    """The choices of the Tempat filter: an admin every line with stations and ST5, a leader their
    line, the warehouse ST5."""
    if user.role == "warehouse":
        return [ST5]
    if user.role == "leader":
        line = session.get(Line, user.line_id) if user.line_id is not None else None
        return [line.code] if line else []
    codes = session.scalars(
        text(
            "SELECT DISTINCT l.code FROM lines l JOIN stations s ON s.line_id = l.id"
            " WHERE s.default_action IS NULL ORDER BY l.code"
        )
    ).all()
    return [*codes, ST5]


def period(day_from: date, day_to: date) -> tuple[datetime, datetime]:
    """UTC bounds of the factory days from `day_from` to `day_to`, both included."""
    if day_to < day_from:
        raise ApiError(422, "bad_period", "Tanggal sampai harus sesudah tanggal dari")
    if (day_to - day_from).days + 1 > MAX_DAYS:
        raise ApiError(422, "period_too_long", f"Periode paling lama {MAX_DAYS} hari")
    return local_day_bounds(day_from)[0], local_day_bounds(day_to)[1]


# ---- transactions ----------------------------------------------------------------------------

# Per scan, the edits made to it (distinct correction ids). A receipt's edits are its root's
# (RECEIPT_EDITS_CTE folds the pieces an edit added into the receipt it corrects); a production
# scan's added pieces are their own row, as in Daftar Produksi, so they count for the scan edited.
_EDIT_PARTS_CTE = """
edit_parts AS (
    SELECT c.scan_id AS target, CAST(c.correction_id AS text) AS cid, c.kind,
           c.qty AS taken, 0 AS added, CAST(NULL AS text) AS to_barcode,
           CAST(NULL AS text) AS to_badge, CAST(NULL AS text) AS to_process,
           CAST(NULL AS text) AS to_part, CAST(NULL AS text) AS to_action,
           c.reason, c.actor, c.created_at AS at
    FROM scan_corrections c
    UNION ALL
    SELECT coalesce(o.root, w.scan_id), CAST(w.event_id AS text), NULL,
           w.qty, 0, NULL, NULL, NULL, NULL, NULL, w.reason, w.actor, w.created_at
    FROM warehouse_events w LEFT JOIN receipt_of o ON o.scan_id = w.scan_id
    WHERE w.kind = 'UNRECEIVE' AND w.scan_id IS NOT NULL
    UNION ALL
    SELECT CASE WHEN ps.default_action IS NULL THEN par.scan_id
                ELSE coalesce(o.root, par.scan_id) END,
           a.detail ->> 'correction_id', NULL, 0, a.qty, a.barcode,
           a.operator_badge, a.process_code, a.part, a.action,
           a.detail ->> 'reason', a.detail ->> 'actor', a.received_at
    FROM scan_events a
    JOIN scan_events par ON par.scan_id = CAST(a.detail ->> 'corrects' AS uuid)
    JOIN stations ps ON ps.id = par.station_id
    LEFT JOIN receipt_of o ON o.scan_id = par.scan_id
    WHERE a.source = 'admin' AND a.status = 'ACCEPTED' AND a.detail ? 'corrects'
),
edit_count AS (SELECT target, count(DISTINCT cid) AS n FROM edit_parts GROUP BY target)
"""

# The job and the scan's process and worker; `e` a scan, `p` its product.
_JOB_COLUMNS = """
coalesce(nullif(trim(e.detail ->> 'so_number'), ''), p.so_number) AS so_number,
p.style, p.color, p.size, p.account, p.note AS stock,
coalesce(pl.code, nullif(btrim(p.kanban_line), '')) AS job_line,
e.process_code, coalesce(rs.label, pr.name) AS process_label, e.part, e.action,
e.operator_badge, coalesce(o.nickname, o.name) AS operator_name
"""
_JOB_JOINS = """
LEFT JOIN products p ON p.barcode = e.barcode
LEFT JOIN lines pl ON pl.id = p.line_id
LEFT JOIN processes pr ON pr.code = e.process_code
LEFT JOIN route_steps rs ON rs.product_type = p.product_type AND rs.process_code = e.process_code
LEFT JOIN operators o ON o.id = e.operator_id
"""

# In the period asked, the one transaction asked (`target`) or every one of a job (`barcode`),
# whatever their date.
_IN_PERIOD = (
    "((CAST(:target AS uuid) IS NULL AND CAST(:barcode AS text) IS NULL"
    " AND {at} >= :start AND {at} < :end)"
    " OR {id} = CAST(:target AS uuid) OR {barcode} = CAST(:barcode AS text))"
)

_SCANS_SQL = (
    "WITH RECURSIVE "
    + RECEIPT_EDITS_CTE
    + ","
    + _EDIT_PARTS_CTE
    + """,
sent AS (SELECT scan_id, sum(qty) AS qty FROM st5_sent GROUP BY scan_id)
SELECT e.scan_id, e.status, e.reject_reason, e.detail -> 'response' ->> 'reason' AS response_reason,
       e.barcode, e.scanned_at, e.qty AS original_qty, e.warnings, e.source,
       e.detail ->> 'reason' AS made_by_edit, e.detail ->> 'confirmed_by' AS confirmed_by,
       s.name AS station, s.default_action IS NOT NULL AS at_warehouse, sl.code AS station_line,
       """
    + NET_SCAN_QTY
    + """ AS line_qty,
       e.qty + coalesce(d.added, 0) - coalesce(d.taken, 0) AS receipt_qty,
       coalesce(ec.n, 0) AS edits, coalesce(sn.qty, 0) AS sent, fr.decision,
       EXISTS (SELECT 1 FROM scan_corrections mc WHERE mc.scan_id = e.scan_id)
       AND NOT EXISTS (SELECT 1 FROM scan_corrections mc WHERE mc.scan_id = e.scan_id
                       AND mc.kind = 'CANCEL') AS moved,
       """
    + _JOB_COLUMNS
    + """
FROM scan_events e
JOIN stations s ON s.id = e.station_id
LEFT JOIN lines sl ON sl.id = s.line_id
"""
    + _JOB_JOINS
    + """
LEFT JOIN receipt_edits d ON d.root = e.scan_id
LEFT JOIN edit_count ec ON ec.target = e.scan_id
LEFT JOIN sent sn ON sn.scan_id = e.scan_id
LEFT JOIN scan_flag_resolutions fr ON fr.scan_id = e.scan_id
WHERE """
    + _IN_PERIOD.format(at="e.scanned_at", id="e.scan_id", barcode="e.barcode")
    + """
  AND """
    + _STATION_SCOPE
    + """
  AND (e.status IN ('ACCEPTED', 'REJECTED')
       OR (e.status = 'FLAGGED' AND (fr.decision IS NULL OR fr.decision <> 'ACCEPT')))
  AND (s.default_action IS NULL OR e.scan_id NOT IN (SELECT scan_id FROM receipt_of))
"""
)

_TRANSFERS_SQL = (
    """
SELECT t.transfer_id, t.barcode, t.sent_at, t.qty, t.original_qty,
       coalesce(u.name, CASE WHEN t.sent_by = :env_admin THEN :env_admin_name END, t.sent_by)
       AS sent_by, l.code AS line,
       (SELECT count(*) FROM st5_transfer_corrections c WHERE c.transfer_id = t.transfer_id)
         AS edits,
       -- Ubah qty goes up to the pieces of its scan not sent yet (transfers.unsent_qty).
       e.qty
         - coalesce((SELECT sum(sc.qty) FROM scan_corrections sc WHERE sc.scan_id = t.scan_id), 0)
         - coalesce((SELECT sum(s2.qty) FROM st5_sent s2 WHERE s2.scan_id = t.scan_id), 0)
         AS scan_left,
       -- A send a Ganti barcode made: why.
       mc.reason AS made_by_edit,
       """
    + _JOB_COLUMNS
    + """
FROM st5_sent t
JOIN st5_transfers tt ON tt.transfer_id = t.transfer_id
JOIN scan_events e ON e.scan_id = t.scan_id
LEFT JOIN st5_transfer_corrections mc ON mc.correction_id = tt.correction_id
LEFT JOIN users u ON u.username = t.sent_by
LEFT JOIN lines l ON l.id = t.line_id
"""
    + _JOB_JOINS
    + """
WHERE """
    + _IN_PERIOD.format(at="t.sent_at", id="t.transfer_id", barcode="t.barcode")
    + " AND "
    + _TRANSFER_SCOPE
)

# Receipts held at ST5 (a tag received again) and the decision on them, for the log: held when
# scanned, decided when resolved (Terima counts it as a new receipt, Buang drops it).
_FLAGS_SQL = (
    """
SELECT e.scan_id, e.scanned_at, e.barcode, e.qty AS original_qty,
       e.detail -> 'response' ->> 'reason' AS response_reason,
       e.detail ->> 'confirmed_by' AS confirmed_by,
       s.name AS station, fr.decision, fr.qty AS decided_qty, fr.resolved_at,
       fr.accepted_scan_id,
       """
    + _JOB_COLUMNS
    + """
FROM scan_events e
JOIN stations s ON s.id = e.station_id
"""
    + _JOB_JOINS
    + """
LEFT JOIN scan_flag_resolutions fr ON fr.scan_id = e.scan_id
WHERE e.status = 'FLAGGED' AND s.default_action = 'SELESAI' AND :warehouse
  AND ((CAST(:target AS uuid) IS NULL
        AND ((e.scanned_at >= :start AND e.scanned_at < :end)
             OR (fr.resolved_at >= :start AND fr.resolved_at < :end)))
       OR e.scan_id = CAST(:target AS uuid) OR fr.accepted_scan_id = CAST(:target AS uuid))
"""
)


def _job(r: Any) -> dict[str, Any]:
    return {
        "barcode": r.barcode,
        "so_number": r.so_number,
        "style": r.style,
        "color": r.color,
        "size": r.size,
        "account": r.account,
        "stock": r.stock,
        "job_line": r.job_line,
        "process_code": r.process_code,
        "process_label": r.process_label,
        "part": r.part,
        "action": r.action,
        "operator_badge": r.operator_badge,
        "operator_name": r.operator_name,
    }


def _scan_row(r: Any, user: SessionUser) -> dict[str, Any]:
    base = {
        "id": r.scan_id,
        "at": r.scanned_at,
        "place": ST5 if r.at_warehouse else r.station_line,
        "station": r.station,
        **_job(r),
        "original_qty": int(r.original_qty or 0),
        "by": r.confirmed_by,
        "edits": int(r.edits),
        "reason": None,
        "note": None,
        "from_edit": False,
    }
    if r.status == "REJECTED":
        return {
            **base,
            "kind": "rejected",
            "qty": int(r.original_qty or 0),
            "status": "rejected",
            "reason": r.response_reason or r.reject_reason,
            "can_edit": False,
        }
    if r.at_warehouse:
        if r.status == "FLAGGED":
            discarded = r.decision is not None
            return {
                **base,
                "kind": "receipt",
                "qty": int(r.original_qty or 0),
                "status": "discarded" if discarded else "held",
                "reason": r.response_reason,
                "can_edit": False,
            }
        qty = int(r.receipt_qty or 0)
        return {
            **base,
            "kind": "receipt",
            "qty": qty,
            "status": "ok" if qty > 0 else "cancelled",
            "can_edit": qty > 0 and user.role in ("admin", "warehouse"),
        }
    qty = int(r.line_qty or 0)
    made_by_edit = r.source == "admin" and r.made_by_edit
    return {
        **base,
        "kind": "scan",
        "qty": qty,
        "status": "ok" if qty > 0 else "replaced" if r.moved else "cancelled",
        "note": f"Hasil koreksi: {r.made_by_edit}" if made_by_edit else None,
        "from_edit": bool(made_by_edit),
        "can_edit": qty > 0
        and user.role in ("admin", "leader")
        and "RESUMED" not in (r.warnings or [])
        and int(r.sent) <= 0,
    }


def _transfer_row(r: Any, user: SessionUser) -> dict[str, Any]:
    qty = int(r.qty or 0)
    return {
        "id": r.transfer_id,
        "kind": "transfer",
        "at": r.sent_at,
        "place": r.line,
        "station": None,
        **_job(r),
        "qty": qty,
        "original_qty": int(r.original_qty or 0),
        "status": "ok" if qty > 0 else "cancelled",
        "reason": None,
        "note": f"Hasil koreksi: {r.made_by_edit}" if r.made_by_edit else None,
        "by": r.sent_by,
        "edits": int(r.edits),
        "from_edit": r.made_by_edit is not None,
        "can_edit": qty > 0 and user.role in ("admin", "leader"),
        "max_qty": qty + max(0, int(r.scan_left or 0)),
    }


def _rows(
    session: Session,
    user: SessionUser,
    scope: Scope,
    bounds: tuple[datetime, datetime] | None,
    target: uuid.UUID | None = None,
    barcode: str | None = None,
) -> list[dict[str, Any]]:
    """The transactions of the scope in the period (`bounds`), the one asked (`target`) or every
    one of a job (`barcode`)."""
    params = {**_params(scope, bounds, target), "barcode": barcode}
    rows = [_scan_row(r, user) for r in session.execute(text(_SCANS_SQL), params)]
    if scope.lines:
        rows += [_transfer_row(r, user) for r in session.execute(text(_TRANSFERS_SQL), params)]
    rows.sort(key=lambda r: r["at"], reverse=True)
    return rows


def _params(
    scope: Scope, bounds: tuple[datetime, datetime] | None, target: uuid.UUID | None
) -> dict[str, Any]:
    start, end = bounds if bounds else (None, None)
    return {
        **scope.params(),
        "start": start,
        "end": end,
        "target": str(target) if target else None,
        # The env admin has no users row: a send of theirs shows their name, as their edits do.
        "env_admin": ENV_ADMIN.username,
        "env_admin_name": ENV_ADMIN.name,
    }


def transactions(
    session: Session, user: SessionUser, day_from: date, day_to: date, place: str | None = None
) -> dict[str, Any]:
    """Every transaction of the account's scope in the period, newest first."""
    scope = scope_of(session, user, place)
    rows = _rows(session, user, scope, period(day_from, day_to))
    return {
        "from": day_from,
        "to": day_to,
        "place": place or None,
        "places": places(session, user),
        "rows": rows,
    }


def job(session: Session, user: SessionUser, barcode: str) -> dict[str, Any]:
    """Detail of one job (the user, 2026-12-19): what it is and how far each step of its route
    is, as Status Barang shows to every account, and its transactions of the account's scope
    (whatever their date, newest first), as Data transaksi shows them: with their pieces now and
    first, their edits and their state, so the edited ones lead to their timeline."""
    detail = item_detail(session, barcode.strip().upper())
    if detail is None:
        raise ApiError(404, "item_not_found", "Barcode tidak terdaftar")
    scope = scope_of(session, user, None)
    rows = _rows(session, user, scope, None, barcode=detail["item"]["barcode"])
    return {"item": detail["item"], "steps": detail["steps"], "transactions": rows}


# ---- edits -----------------------------------------------------------------------------------

_SCAN_EDITS_SQL = (
    "WITH RECURSIVE "
    + RECEIPT_EDITS_CTE
    + ","
    + _EDIT_PARTS_CTE
    + """
SELECT x.cid, x.target, x.kind, x.taken, x.added, x.to_barcode, x.reason, x.actor, x.at,
       x.to_badge, x.to_part, x.to_action, coalesce(o2.nickname, o2.name) AS to_operator_name,
       coalesce(rs2.label, pr2.name) AS to_process_label,
       e.barcode, e.qty AS original_qty, e.scanned_at AS target_at,
       s.name AS station, s.default_action IS NOT NULL AS at_warehouse, sl.code AS station_line,
       """
    + _JOB_COLUMNS
    + """
FROM edit_parts x
JOIN scan_events e ON e.scan_id = x.target
JOIN stations s ON s.id = e.station_id
LEFT JOIN lines sl ON sl.id = s.line_id
"""
    + _JOB_JOINS
    + """
LEFT JOIN operators o2 ON o2.badge_code = x.to_badge
LEFT JOIN processes pr2 ON pr2.code = x.to_process
LEFT JOIN route_steps rs2 ON rs2.product_type = p.product_type AND rs2.process_code = x.to_process
WHERE """
    + _STATION_SCOPE
    + """
  AND (CAST(:target AS uuid) IS NULL OR x.target = CAST(:target AS uuid))
  AND (CAST(:since AS timestamptz) IS NULL OR e.scanned_at >= CAST(:since AS timestamptz))
"""
)

_TRANSFER_EDITS_SQL = (
    """
SELECT CAST(c.correction_id AS text) AS cid, c.transfer_id AS target, c.kind,
       greatest(c.qty, 0) AS taken, greatest(-c.qty, 0) AS added, c.to_barcode, c.reason, c.actor,
       c.created_at AS at, t.barcode, t.qty AS original_qty, t.sent_at AS target_at,
       l.code AS line,
       """
    + _JOB_COLUMNS
    + """
FROM st5_transfer_corrections c
JOIN st5_transfers t ON t.transfer_id = c.transfer_id
JOIN scan_events e ON e.scan_id = t.scan_id
LEFT JOIN lines l ON l.id = t.line_id
"""
    + _JOB_JOINS
    + """
WHERE """
    + _TRANSFER_SCOPE
    + """
  AND (CAST(:target AS uuid) IS NULL OR c.transfer_id = CAST(:target AS uuid))
"""
)


# Edits that count every piece again elsewhere (another job, worker, process card or MULAI /
# SELESAI): the edited row keeps none, the pieces are the edit's new row.
_MOVES = ("BARCODE", "WORKER", "PROCESS", "ACTION")


def _process(label: str | None, part: str | None) -> str | None:
    return f"{label} · {part}" if label and part else label


def _change(stored: str | None, old: Any, new: Any) -> dict[str, str | None]:
    """What a WORKER, PROCESS or ACTION edit changed, in words: from the edited scan to the scan
    it added (`new`, None when none was added)."""
    if new is None or stored not in ("WORKER", "PROCESS", "ACTION"):
        return {"change_from": None, "change_to": None}
    if stored == "WORKER":
        return {
            "change_from": old.operator_name or old.operator_badge,
            "change_to": getattr(new, "to_operator_name", None) or new.to_badge,
        }
    if stored == "PROCESS":
        return {
            "change_from": _process(old.process_label, old.part),
            "change_to": _process(new.to_process_label, new.to_part),
        }
    return {"change_from": old.action, "change_to": new.to_action}


def _edits_of(parts: list[tuple[str, Any]]) -> list[dict[str, Any]]:
    """The edits made of these rows (each part: the kind of transaction and an edit_parts row),
    with before and after from replaying each transaction's edits in time order."""
    by_cid: dict[str, list[tuple[str, Any]]] = defaultdict(list)
    for kind, part in parts:
        by_cid[part.cid].append((kind, part))
    per_target: dict[Any, list[dict[str, Any]]] = defaultdict(list)
    for cid, group in by_cid.items():
        kind, first = group[0]
        taken = sum(int(p.taken or 0) for _, p in group)
        added_here = sum(
            int(p.added or 0) for _, p in group if p.to_barcode in (None, first.barcode)
        )
        moved = [p for _, p in group if p.to_barcode not in (None, first.barcode)]
        stored = next((p.kind for _, p in group if p.kind), None)
        edit = {
            "id": cid,
            "at": min(p.at for _, p in group),
            "actor": next((p.actor for _, p in group if p.actor), None),
            "reason": next((p.reason for _, p in group if p.reason), None),
            "target_kind": kind,
            "target_id": first.target,
            "target_at": first.target_at,
            "place": ST5
            if kind == "receipt"
            else first.line
            if kind == "transfer"
            else first.station_line,
            "station": None if kind == "transfer" else first.station,
            **_job(first),
            "to_barcode": moved[0].to_barcode if moved else None,
            **_change(stored, first, next((p for _, p in group if p.added), None)),
            "_stored": stored,
            "_taken": taken,
            "_added": added_here,
            "_original": int(first.original_qty or 0),
        }
        per_target[first.target].append(edit)
    out: list[dict[str, Any]] = []
    for edits in per_target.values():
        edits.sort(key=lambda e: e["at"])
        net = edits[0]["_original"]
        for edit in edits:
            before = net
            if edit["to_barcode"]:
                after, kind = 0, "BARCODE"
            else:
                after = before - edit["_taken"] + edit["_added"]
                kind = edit["_stored"] or ("CANCEL" if after <= 0 else "QTY")
            if edit["_stored"] in _MOVES:
                after, kind = 0, edit["_stored"]
            # A production scan keeps the pieces an edit added as their own row (Daftar Produksi):
            # its own qty only goes down; a receipt and a send carry them.
            scan = edit["target_kind"] == "scan"
            net = before - edit["_taken"] if scan else after
            # Every piece taken back and counted again on a row of its own (a change of worker,
            # process, action, job or a higher qty): that row stands for this one.
            again = bool(edit["to_barcode"] or edit["_added"] or edit["_stored"] in _MOVES)
            edit.update(kind=kind, before=before, after=after, replaced=scan and net <= 0 and again)
            for key in ("_stored", "_taken", "_added", "_original"):
                del edit[key]
            out.append(edit)
    return out


def edits(
    session: Session,
    user: SessionUser,
    day_from: date | None,
    day_to: date | None,
    place: str | None = None,
    target: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Every edit of the account's scope made in the period (or every edit of one transaction,
    `target`), newest first, with what it changed."""
    scope = scope_of(session, user, place)
    params = {**scope.params(), "target": str(target) if target else None, "since": None}
    parts: list[tuple[str, Any]] = [
        ("receipt" if r.at_warehouse else "scan", r)
        for r in session.execute(text(_SCAN_EDITS_SQL), params)
    ]
    if scope.lines:
        parts += [("transfer", r) for r in session.execute(text(_TRANSFER_EDITS_SQL), params)]
    rows = _edits_of(parts)
    if target is None:
        if day_from is None or day_to is None:
            raise ApiError(422, "bad_period", "Pilih periode")
        start, end = period(day_from, day_to)
        rows = [r for r in rows if start <= r["at"] < end]
    rows.sort(key=lambda r: r["at"], reverse=True)
    return {"rows": rows}


def with_edits(
    session: Session, line_id: int, rows: list[dict[str, Any]], since: datetime
) -> list[dict[str, Any]]:
    """Sudah Dikonfirmasi (Daftar Produksi; the user, 2026-12-25: "aku ingin ada informasi asalnya
    itu darimana. contoh dari iluh ke esin nanti ada informasi sebelum dan sesudah editnya"):
    each of the line's scans since `since` gets `edit`, what changed it, before and after, as the
    log works it out: the latest edit that took pieces from it (lower qty, cancelled, moved to
    another worker / process / action / job, counted again at a higher qty), else the edit that
    made it (`edit_id`, its detail.correction_id: pieces added, the moved row), else None.
    `replaced`: the edit counted every piece again on another row, which the list shows in this
    one's place (the user, 2026-12-25: "saat edit tidak menambah baris baru")."""
    params = {**Scope(lines=True, warehouse=False, line_id=line_id).params()}
    params.update(target=None, since=since)
    edits = _edits_of([("scan", r) for r in session.execute(text(_SCAN_EDITS_SQL), params)])
    edits.sort(key=lambda e: e["at"])
    took = {  # the latest wins
        str(e["target_id"]): e for e in edits if e["after"] < e["before"] or e["replaced"]
    }
    by_id = {e["id"]: e for e in edits}

    def shown(e: dict[str, Any], made: bool) -> dict[str, Any]:
        keys = (
            "kind",
            "before",
            "after",
            "change_from",
            "change_to",
            "to_barcode",
            "reason",
            "replaced",
        )
        return {**{k: e[k] for k in keys}, "from_barcode": e["barcode"], "made": made}

    for row in rows:
        own = took.get(str(row["scan_id"]))
        made = by_id.get(row.pop("edit_id", None) or "")
        row["edit"] = shown(own, False) if own else shown(made, True) if made else None
    return rows


# ---- the log -----------------------------------------------------------------------------------

# What a transaction's own event is called, by the kind of row.
_CREATED = {"scan": "scan", "transfer": "transfer", "receipt": "receipt", "rejected": "rejected"}


def _event(
    event: str,
    key: str,
    at: datetime,
    target_kind: str,
    target_id: Any,
    row: dict[str, Any],
    **extra: Any,
) -> dict[str, Any]:
    out = {
        "id": f"{event}:{key}",
        "event": event,
        "at": at,
        "target_kind": target_kind,
        "target_id": target_id,
        "place": row.get("place"),
        "station": row.get("station"),
        **{k: row.get(k) for k in _JOB_KEYS},
        "actor": None,
        "qty": None,
        "before": None,
        "after": None,
        "edit_kind": None,
        "to_barcode": None,
        "change_from": None,
        "change_to": None,
        "reason": None,
    }
    out.update(extra)
    return out


_JOB_KEYS = (
    "barcode",
    "so_number",
    "style",
    "color",
    "size",
    "job_line",
    "process_label",
    "part",
    "action",
    "operator_badge",
    "operator_name",
)


def events(
    session: Session,
    user: SessionUser,
    day_from: date | None,
    day_to: date | None,
    place: str | None = None,
    target: uuid.UUID | None = None,
) -> dict[str, Any]:
    """The log (audit trail): every event of the account's scope in the period, newest first, or
    every event of one transaction (`target`, whatever its date). Read only: each event is a row
    nobody can change (scan_events, st5_transfers, the correction tables are append-only), and
    an edit is an event of its own with what it changed, never a change of an earlier event."""
    scope = scope_of(session, user, place)
    if target is None:
        if day_from is None or day_to is None:
            raise ApiError(422, "bad_period", "Pilih periode")
        bounds: tuple[datetime, datetime] | None = period(day_from, day_to)
    else:
        bounds = None
    out: list[dict[str, Any]] = []
    flags = (
        list(session.execute(text(_FLAGS_SQL), _params(scope, bounds, target)))
        if scope.warehouse
        else []
    )
    # A receipt Terima made of a held tag is told by the decision event, not as a new receipt.
    from_flag = {r.accepted_scan_id for r in flags if r.accepted_scan_id is not None}
    # The transactions that were ever edited: only those get Riwayat in the log.
    edited: set[Any] = set()
    for row in _rows(session, user, scope, bounds, target):
        if row["edits"] > 0:
            edited.add(row["id"])
        if row["id"] in from_flag:
            continue
        # Pieces an edit added are part of that edit; a held receipt is told by its flag events.
        if row["from_edit"] or row["status"] in ("held", "discarded"):
            continue
        kind = row["kind"]
        out.append(
            _event(
                _CREATED[kind],
                str(row["id"]),
                row["at"],
                "scan" if kind == "rejected" else kind,
                row["id"],
                row,
                actor=row["by"],
                qty=row["original_qty"],
                reason=row["reason"],
            )
        )
    for r in flags:
        receipt = r.accepted_scan_id or r.scan_id
        row = {"place": ST5, "station": r.station, **_job(r)}
        in_period = bounds is None or bounds[0] <= r.scanned_at < bounds[1]
        if in_period:
            out.append(
                _event(
                    "held",
                    str(r.scan_id),
                    r.scanned_at,
                    "receipt",
                    receipt,
                    row,
                    actor=r.confirmed_by,
                    qty=int(r.original_qty or 0),
                    reason=r.response_reason,
                )
            )
        decided = r.resolved_at is not None and (
            bounds is None or bounds[0] <= r.resolved_at < bounds[1]
        )
        if decided:
            out.append(
                _event(
                    "held_accepted" if r.decision == "ACCEPT" else "held_discarded",
                    str(r.scan_id),
                    r.resolved_at,
                    "receipt",
                    receipt,
                    row,
                    qty=int(r.decided_qty or 0),
                )
            )
    for e in edits(session, user, day_from, day_to, place, target)["rows"]:
        out.append(
            _event(
                "edit",
                e["id"],
                e["at"],
                e["target_kind"],
                e["target_id"],
                e,
                actor=e["actor"],
                before=e["before"],
                after=e["after"],
                edit_kind=e["kind"],
                to_barcode=e["to_barcode"],
                change_from=e["change_from"],
                change_to=e["change_to"],
                reason=e["reason"],
            )
        )
    edited |= {e["target_id"] for e in out if e["event"] == "edit"}
    for e in out:
        e["edited"] = e["target_id"] in edited
    out.sort(key=lambda e: e["at"], reverse=True)
    return {"rows": out}
