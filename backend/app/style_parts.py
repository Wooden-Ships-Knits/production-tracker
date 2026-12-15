"""Parts per style (spec 2026-12-12-style-parts-design.md): the parts (lanes) a style has at a
process, so a step is finished only once every one of them is (`progress.garments`).

Learned from the scans: an accepted part scan below the route's last step, no repair, adds
(product type, style, process, part) as 'learned'. The admin sees the lists and corrects them: adds
a part from the cards of that process ('admin'), removes one (kept as `removed`, so it is not
learned again) or restores it. Whenever a list changes, the step of every job of that style is
worked out again from its lanes, in the same transaction, and a `master` change is recorded.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from app import changes
from app.clock import now_utc
from app.models import Product
from app.progress import refresh_step, required_parts, style_lock
from app.shipment import norm_text

# The steps below the route's last one where a card with a part (no repair) records a process:
# the parts the admin may add, per product type and process.
_CHOICES_SQL = """
SELECT r.product_type, r.process_code, pr.name AS process_name,
       array_agg(DISTINCT c.part ORDER BY c.part) AS parts
FROM route_steps r
JOIN processes pr ON pr.code = r.process_code
JOIN process_cards c ON c.process_code = r.process_code
     AND (c.product_type IS NULL OR c.product_type = r.product_type)
WHERE r.seq < (SELECT max(x.seq) FROM route_steps x WHERE x.product_type = r.product_type)
  AND c.part IS NOT NULL AND c.part <> '' AND c.code NOT LIKE 'REPAIR%'
GROUP BY r.product_type, r.process_code, pr.name, r.seq
ORDER BY r.product_type, r.seq
"""


def recompute(session: Session, product_type: str, style: str, process_code: str) -> int:
    """Work the step out again for every job of the style that has lanes there; returns how many.
    The caller holds the style lock (exclusive)."""
    barcodes = session.scalars(
        text(
            "SELECT DISTINCT l.barcode FROM part_progress l"
            " JOIN products p ON p.barcode = l.barcode"
            " WHERE p.product_type = :t AND norm_text(p.style) = norm_text(:s)"
            " AND l.process_code = :p ORDER BY l.barcode"
        ),
        {"t": product_type, "s": style, "p": process_code},
    ).all()
    required = required_parts(session, product_type, style, process_code)
    for barcode in barcodes:
        refresh_step(session, barcode, process_code, required)
    return len(barcodes)


def _changed(
    session: Session, product_type: str, style: str, process_code: str, part: str, jobs: int
) -> None:
    changes.record(
        session,
        "master",
        what="style_parts",
        product_type=product_type,
        style=style,
        process_code=process_code,
        part=part,
        jobs=jobs,
    )


def learn(session: Session, product: Product, process_code: str, part: str | None) -> bool:
    """A part scan of a job below the last step (no repair; the caller checks both): its part
    becomes one of the style's parts at that process unless the style has it already (also
    removed). Returns whether it was new; then the caller adds the scan to its lane and calls
    `learned`. Holds the style lock exclusively from here to the commit when it is new."""
    style = norm_text(product.style)
    if not style or not part:
        return False
    key = {"t": product.product_type, "s": style, "p": process_code, "part": part}
    known = session.scalar(
        text(
            "SELECT 1 FROM style_parts WHERE product_type = :t AND style = :s"
            " AND process_code = :p AND part = :part"
        ),
        key,
    )
    if known:
        return False
    style_lock(session, product.product_type, style, process_code, shared=False)
    inserted = session.scalar(
        text(
            "INSERT INTO style_parts (product_type, style, process_code, part, source)"
            " VALUES (:t, :s, :p, :part, 'learned') ON CONFLICT DO NOTHING RETURNING 1"
        ),
        key,
    )
    return bool(inserted)


def learned(session: Session, product: Product, process_code: str, part: str) -> None:
    """After a scan taught its style a new part: every job of the style counts it."""
    style = norm_text(product.style)
    jobs = recompute(session, product.product_type, style, process_code)
    _changed(session, product.product_type, style, process_code, part, jobs)


class PartError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def choices(session: Session) -> list[dict[str, Any]]:
    """Per product type and step (route order, not the last step): the parts on its cards."""
    return [
        {
            "product_type": r.product_type,
            "process_code": r.process_code,
            "process_name": r.process_name,
            "parts": list(r.parts),
        }
        for r in session.execute(text(_CHOICES_SQL)).all()
    ]


def set_part(
    session: Session,
    *,
    product_type: str,
    style: str,
    process_code: str,
    part: str,
    removed: bool | None,
    actor: str,
) -> tuple[str, int]:
    """The admin's change: `removed` None = add (a removed part is restored), True = remove, False =
    restore. Works out the style's jobs again and records the change; the caller commits.
    Returns the stored style and how many jobs were worked out again. Raises PartError."""
    product_type = product_type.strip().upper()
    style = norm_text(style)
    part = part.strip()
    if not style:
        raise PartError(422, "no_style", "Style harus diisi")
    if removed is None:
        allowed = next(
            (
                c["parts"]
                for c in choices(session)
                if (c["product_type"], c["process_code"]) == (product_type, process_code)
            ),
            None,
        )
        if allowed is None:
            raise PartError(
                422,
                "no_parts_here",
                f"Proses {process_code} tidak punya bagian di alur {product_type}"
                " (atau tahap terakhir)",
            )
        if part not in allowed:
            raise PartError(
                422, "unknown_part", f"Bagian {part} tidak ada di kartu proses {process_code}"
            )
    style_lock(session, product_type, style, process_code, shared=False)
    key = {"t": product_type, "s": style, "p": process_code, "part": part}
    row = session.execute(
        text(
            "SELECT removed FROM style_parts WHERE product_type = :t AND style = :s"
            " AND process_code = :p AND part = :part"
        ),
        key,
    ).one_or_none()
    now: datetime = now_utc()
    if removed is None and row is None:
        session.execute(
            text(
                "INSERT INTO style_parts (product_type, style, process_code, part, source,"
                " updated_at, updated_by) VALUES (:t, :s, :p, :part, 'admin', :at, :by)"
            ),
            {**key, "at": now, "by": actor},
        )
    elif row is None:
        raise PartError(404, "part_not_found", f"Bagian {part} tidak ada di style {style}")
    elif removed is None and not row.removed:
        raise PartError(409, "part_exists", f"Bagian {part} sudah ada di style {style}")
    else:
        session.execute(
            text(
                "UPDATE style_parts SET removed = :removed, updated_at = :at, updated_by = :by"
                " WHERE product_type = :t AND style = :s AND process_code = :p AND part = :part"
            ),
            {**key, "removed": bool(removed), "at": now, "by": actor},
        )
    jobs = recompute(session, product_type, style, process_code)
    _changed(session, product_type, style, process_code, part, jobs)
    return style, jobs


def groups(
    session: Session,
    *,
    product_type: str | None = None,
    style: str | None = None,
    process_code: str | None = None,
) -> list[dict[str, Any]]:
    """Per style and process: its parts (source, removed, who changed them last) and how many jobs
    of the style there are. Optionally one style at one process."""
    rows = session.execute(
        text(
            # Jobs per style counted once: a count per list row normalised every product's style
            # again (18 s on production's 21k products and 600 rows).
            "WITH jobs AS (SELECT product_type, norm_text(style) AS style, count(*) AS n"
            " FROM products"
            " WHERE (CAST(:t AS text) IS NULL OR product_type = :t)"
            " AND (CAST(:s AS text) IS NULL OR norm_text(style) = :s)"
            " GROUP BY 1, 2)"
            " SELECT s.product_type, s.style, s.process_code, pr.name AS process_name, s.part,"
            " s.source, s.removed, s.updated_at, s.updated_by, coalesce(j.n, 0) AS jobs"
            " FROM style_parts s JOIN processes pr ON pr.code = s.process_code"
            " LEFT JOIN jobs j ON j.product_type = s.product_type AND j.style = s.style"
            " LEFT JOIN route_steps r"
            "  ON r.product_type = s.product_type AND r.process_code = s.process_code"
            " WHERE (CAST(:t AS text) IS NULL OR s.product_type = :t)"
            " AND (CAST(:s AS text) IS NULL OR s.style = :s)"
            " AND (CAST(:p AS text) IS NULL OR s.process_code = :p)"
            " ORDER BY s.product_type, s.style, r.seq NULLS LAST, s.process_code, s.part"
        ),
        {"t": product_type, "s": style, "p": process_code},
    ).all()
    out: dict[tuple[str, str, str], dict[str, Any]] = {}
    for r in rows:
        group = out.setdefault(
            (r.product_type, r.style, r.process_code),
            {
                "product_type": r.product_type,
                "style": r.style,
                "process_code": r.process_code,
                "process_name": r.process_name,
                "jobs": int(r.jobs),
                "parts": [],
            },
        )
        group["parts"].append(
            {
                "part": r.part,
                "source": r.source,
                "removed": r.removed,
                "updated_at": r.updated_at,
                "updated_by": r.updated_by,
            }
        )
    return list(out.values())


def required_by_style(session: Session) -> dict[tuple[str, str, str], frozenset[str]]:
    """Every list at once (reports replaying many jobs): (product type, style, process) → parts
    not removed. A key that is missing has no list."""
    out: dict[tuple[str, str, str], set[str]] = {}
    for r in session.execute(
        text("SELECT product_type, style, process_code, part FROM style_parts WHERE NOT removed")
    ).all():
        out.setdefault((r.product_type, r.style, r.process_code), set()).add(r.part)
    return {key: frozenset(parts) for key, parts in out.items()}


def known_styles(session: Session) -> list[dict[str, str]]:
    """Every style of the kanban jobs, per product type (to add parts before any scan)."""
    rows = session.execute(
        text(
            "SELECT DISTINCT product_type, norm_text(style) AS style FROM products"
            " WHERE norm_text(style) <> '' ORDER BY product_type, style"
        )
    ).all()
    return [{"product_type": r.product_type, "style": r.style} for r in rows]


def backfill_style_parts(conn: Connection) -> None:
    """Migration 0022: learn every style's parts from the lanes already counted (named parts below
    the route's last step, from a card that still belongs to the process and is no repair, as
    0021's backfill), then work the step of those styles' jobs out again."""
    conn.execute(
        text(
            """
            INSERT INTO style_parts (product_type, style, process_code, part, source)
            SELECT DISTINCT p.product_type, norm_text(p.style), l.process_code, l.part, 'learned'
            FROM part_progress l
            JOIN products p ON p.barcode = l.barcode
            JOIN route_steps r
              ON r.product_type = p.product_type AND r.process_code = l.process_code
            WHERE l.part <> '' AND norm_text(p.style) <> ''
              AND r.seq < (SELECT max(x.seq) FROM route_steps x
                           WHERE x.product_type = p.product_type)
              AND EXISTS (SELECT 1 FROM process_cards c
                          WHERE c.process_code = l.process_code AND c.part = l.part
                            AND c.code NOT LIKE 'REPAIR%')
            ON CONFLICT DO NOTHING
            """
        )
    )
    keys = conn.execute(
        text("SELECT DISTINCT product_type, style, process_code FROM style_parts")
    ).all()
    session = Session(bind=conn)
    for k in keys:
        recompute(session, k.product_type, k.style, k.process_code)
    session.flush()
    session.close()
