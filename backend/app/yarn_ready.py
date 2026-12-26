"""Persiapan Benang (the user, 2026-12-25; spec 2026-12-24-yarn-per-kanban-design.md, "Gudang
benang"): what the yarn warehouse does before a line comes, on its own screen with its own account
(role `yarn`, every line).

The list of kanban items with the yarns each needs; the only thing recorded is that an item's yarn
is ready (`yarn_ready`), without grams (the user, 2026-12-25) and without a line: it waits for the
one the job is planned for now, which may have changed since. The mark waits (`yarn_ready_open`)
until something is given for the item on Penerimaan Benang (app/yarn.py), which never waits for a
mark. Opening an item here is no scan of it (`yarn_scans`). A wrong mark is taken back; append-only.
"""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session, selectinload

from app import changes, yarn
from app.deps import SessionUser
from app.errors import ApiError
from app.models import Line, Product, YarnReady, YarnReadyCancellation
from app.schemas import YarnReadyIn
from app.yarn_needs import Needs, kanban_needs, needs_of, read_ahead

GIVEN = "Benang kanban ini sudah diberikan ke line"


def _view(session: Session, product: Product, needs: Needs) -> dict[str, Any]:
    receipts = yarn.job_receipts(session, product.barcode)
    yarns = yarn.job_yarns(product, needs, receipts)
    ready = yarn.ready_of(session, product.barcode)
    line = session.get(Line, product.line_id) if product.line_id else None
    return {
        "product": yarn.product_view(session, product),
        "line": line.code if line else None,
        "source": needs.source,
        "problem": needs.problem,
        "yarns": yarns,
        "others": needs.others,
        "ready": ready,
        "state": _state(
            ready is not None,
            any(r["cancelled"] is None for r in receipts),
            # As the list says it: part given to the item the barcode was before is not all of it.
            any((y["estimate_g"] or 0) > y["received_g"] for y in yarns),
        ),
    }


def _state(ready: bool, received: bool, left: bool) -> str:
    if ready:
        return "ready"
    if not received:
        return "todo"
    return "partial" if left else "taken"


def job(session: Session, code: str) -> dict[str, Any]:
    product = yarn.find_item(session, code)
    return _view(session, product, needs_of(product))


def yarns_of(session: Session, barcodes: list[str]) -> list[dict[str, Any]]:
    """The yarns of a page of the list, which shows them under every row (the user, 2026-12-25).
    A barcode that is no kanban item (any more) is left out."""
    products = session.scalars(
        select(Product)
        .where(Product.barcode.in_(barcodes))
        .options(selectinload(Product.yarn_sheet))
    ).all()
    read_ahead(products)
    receipts = yarn.receipts_of(session, [p.barcode for p in products])
    rows = []
    for product in products:
        needs = needs_of(product)
        rows.append(
            {
                "barcode": product.barcode,
                "problem": needs.problem,
                "yarns": yarn.job_yarns(product, needs, receipts.get(product.barcode, [])),
            }
        )
    return rows


def mark(
    session: Session, user: SessionUser, body: YarnReadyIn, *, demo: bool = False
) -> dict[str, Any]:
    """The item's yarn is ready, for whichever line gets it (chosen when it is given). One mark
    waits at a time. The same id again changes nothing, but one taken back since is refused: it
    would not be marked. Returns the item. Commits."""
    product = yarn.find_item(session, body.barcode)
    needs = needs_of(product)  # before the lock: it may read Salesforce
    yarn.lock_item(session, product.barcode)
    found = session.get(YarnReady, body.ready_id)
    if found is not None and found.barcode != product.barcode:
        raise ApiError(409, "already_saved", "Tanda ini sudah tersimpan untuk kanban lain")
    if session.get(YarnReadyCancellation, body.ready_id) is not None:
        raise ApiError(409, "ready_cancelled", "Tanda siap ini sudah dibatalkan. Tandai lagi")
    if found is None:
        waiting = yarn.ready_of(session, product.barcode)
        if waiting is not None:
            raise ApiError(
                409,
                "already_ready",
                f"Benang kanban ini sudah ditandai siap oleh {waiting['actor']}",
            )
        # Without a list nobody knows whether all of it was given.
        if needs.yarns and _view(session, product, needs)["state"] == "taken":
            raise ApiError(409, "already_taken", GIVEN)
        session.add(
            YarnReady(
                ready_id=body.ready_id,
                barcode=product.barcode,
                actor=user.name,
                demo=demo,
            )
        )
        yarn.remember_needs(session, product, needs)
        session.flush()
        changes.record(
            session,
            "yarn",
            line_id=product.line_id,
            barcode=product.barcode,
            what="ready",
        )
    session.commit()
    return _view(session, product, needs)


def cancel(session: Session, user: SessionUser, ready_id: uuid.UUID) -> dict[str, Any]:
    """Takes the mark back, while the yarn has not been given. Again changes nothing. Returns
    the item. Commits."""
    found = session.get(YarnReady, ready_id)
    if found is None:
        raise ApiError(404, "ready_not_found", "Tanda siap ini tidak ditemukan")
    yarn.lock_item(session, found.barcode)
    if session.get(YarnReadyCancellation, ready_id) is None:
        waiting = yarn.ready_of(session, found.barcode)
        if waiting is None or waiting["ready_id"] != ready_id:
            raise ApiError(409, "already_taken", GIVEN)
        session.add(YarnReadyCancellation(ready_id=ready_id, actor=user.name))
        session.flush()
        product = session.get(Product, found.barcode)
        line_id = product.line_id if product else None
        changes.record(session, "yarn", line_id=line_id, barcode=found.barcode, what="ready")
    session.commit()
    return job(session, found.barcode)


def forget_demo(session: Session, barcode: str) -> int:
    """Reset job ini: the demo bar's marks of the job go (the trigger lets only those be deleted).
    How many were not taken back yet. Commits."""
    demo = "SELECT ready_id FROM yarn_ready WHERE barcode = :b AND demo"
    session.execute(
        text(f"DELETE FROM yarn_ready_items WHERE ready_id IN ({demo})"), {"b": barcode}
    )
    taken_back = session.scalars(
        text(f"DELETE FROM yarn_ready_cancellations WHERE ready_id IN ({demo}) RETURNING ready_id"),
        {"b": barcode},
    ).all()
    gone = session.scalars(
        text("DELETE FROM yarn_ready WHERE barcode = :b AND demo RETURNING ready_id"),
        {"b": barcode},
    ).all()
    if gone:
        product = session.get(Product, barcode)
        line_id = product.line_id if product else None
        changes.record(session, "yarn", line_id=line_id, barcode=barcode, what="ready")
    session.commit()
    return len(gone) - len(taken_back)


# ---- the list --------------------------------------------------------------------------------

# The jobs due in the period whose kanban carries its yarns (`kanban_yarns`; the user, 2026-12-26:
# the others come by themselves once the admin uploads them) or that were given yarn already, and
# every one waiting for its line, whenever it is due.
_JOBS = """
SELECT p.barcode, p.so_number, p.style, p.color, p.size, p.qty, p.account, p.note AS stock,
       p.target_date, coalesce(l.code, p.kanban_line) AS line
FROM products p
LEFT JOIN lines l ON l.id = p.line_id
LEFT JOIN yarn_ready_open r ON r.barcode = p.barcode
WHERE (r.ready_id IS NOT NULL
       OR p.target_date BETWEEN :from AND :to
          AND (EXISTS (SELECT 1 FROM kanban_yarns y WHERE y.barcode = p.barcode)
               OR EXISTS (SELECT 1 FROM yarn_active e
                          WHERE e.barcode = p.barcode AND e.kind = 'RECEIPT')))
  AND (CAST(:line AS integer) IS NULL OR p.line_id = :line)
ORDER BY p.target_date NULLS LAST, p.so_number, p.style, p.color, p.size, p.barcode
"""

# Per yarn of an item: what was handed over with the latest need it was recorded with, and the yarns
# of its list not handed over yet (yarn_item_needs).
_YARNS = """
SELECT e.barcode, e.yarn, sum(e.qty_g)::int AS received_g, max(e.created_at) AS at,
       (array_agg(e.estimate_g ORDER BY e.created_at DESC, e.entry_id))[1] AS estimate_g
FROM yarn_active e WHERE e.kind = 'RECEIPT' AND e.barcode IS NOT NULL
GROUP BY e.barcode, e.yarn
UNION ALL
SELECT n.barcode, n.yarn, 0, NULL, n.estimate_g
FROM yarn_item_needs n
WHERE NOT EXISTS (SELECT 1 FROM yarn_active e
                  WHERE e.barcode = n.barcode AND e.yarn = n.yarn AND e.kind = 'RECEIPT')
"""


def listing(
    session: Session, day_from: date, day_to: date, line_code: str | None
) -> dict[str, Any]:
    """The kanban items due (HARI) in `day_from`..`day_to`, with where their yarn is."""
    if day_to < day_from:
        raise ApiError(422, "bad_period", "Tanggal akhir sebelum tanggal awal")
    if (day_to - day_from).days + 1 > yarn.MAX_DAYS:
        raise ApiError(422, "period_too_long", f"Periode paling lama {yarn.MAX_DAYS} hari")
    line = yarn.find_line(session, line_code) if line_code else None
    open_marks: dict[str, dict[str, Any]] = {}
    for r in session.execute(text(yarn.OPEN_READY)):
        found = dict(r._mapping)
        open_marks[found.pop("barcode")] = found
    handed: dict[str, list[Any]] = {}
    for r in session.execute(text(_YARNS)):
        handed.setdefault(r.barcode, []).append(r)
    params = {"from": day_from, "to": day_to, "line": line.id if line else None}
    jobs = [dict(r._mapping) for r in session.execute(text(_JOBS), params)]
    received = {b for b, rows in handed.items() if any(r.received_g for r in rows)}
    # A yarn nobody handed over yet shows only on the kanban's own list.
    shown = [item["barcode"] for item in jobs if item["barcode"] in received]
    listed = {
        p.barcode: kanban_needs(p)
        for p in session.scalars(
            select(Product)
            .where(Product.barcode.in_(shown))
            .options(selectinload(Product.yarn_sheet))
        )
    }
    rows = []
    for item in jobs:
        barcode = item["barcode"]
        ready = open_marks.get(barcode)
        got = handed.get(barcode, [])
        needed = dict(listed.get(barcode, {}))
        needed.update({r.yarn: needed.get(r.yarn) or r.estimate_g for r in got})
        have = {r.yarn: r.received_g for r in got}
        left = any((grams or 0) > have.get(name, 0) for name, grams in needed.items())
        rows.append(
            {
                **item,
                "state": _state(ready is not None, barcode in received, left),
                "ready": ready,
                "received_g": sum(have.values()),
                "received_at": max((r.at for r in got if r.at), default=None),
            }
        )
    lines = session.scalars(select(Line).order_by(Line.id))
    return {"rows": rows, "lines": [{"code": x.code, "name": x.name} for x in lines]}
