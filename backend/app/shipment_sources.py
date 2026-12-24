"""The two sources of the Shipment screen (spec 2026-12-22-shipment-pivot-design.md;
app/shipment_pivot.py):

- WH0: for now the reps' PROBLEM LIST sheet, tab Shipment Plan (WH0_SHEET_ID; the user, 2026-12-23),
  read with the service account below; without it wholesale-dashboard's GET /api/export/paid-orders
  (the paid open orders PPIC kept, ship by), read with WHOLESALE_API_KEY;
- Shopify: the Drive xlsx LIST SHIPMENT SHOPIFY (SHOPIFY_DRIVE_FILE_ID), sheet MASTER, downloaded
  with the Google service account key at GOOGLE_CREDENTIALS_PATH (drive.readonly; the file is
  shared with it).

Read every SHIPMENT_PIVOT_MINUTES with the broker and kept in memory like shipment_feed (one backend
process): the last good rows, when, and why the latest attempt failed. A failed read keeps the last
good rows. A read that changes what is shown records a change (import, what=shipment_pivot), so the
screen reloads.
"""

import asyncio
import io
import json
import logging
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from typing import Any

from openpyxl import load_workbook

from app import changes
from app.clock import now_utc, today_local
from app.config import get_settings
from app.db import session_factory
from app.importer import kanban_day
from app.master_data import line_code_of
from app.shipment import norm_text, so_key

log = logging.getLogger(__name__)

KEYS = ("wholesale", "shopify")
LABELS = {"wholesale": "WH0", "shopify": "Shopify"}
TIMEOUT_SECONDS = 120
MAX_BYTES = 50 * 1024 * 1024
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly"


class SourceError(Exception):
    """A source could not be read or does not read as expected; the message is for the screen."""


@dataclass
class Snapshot:
    rows: list[dict[str, Any]] = field(default_factory=list)
    read_at: datetime | None = None
    checked_at: datetime | None = None
    error: str | None = None


_lock = threading.Lock()
_state: dict[str, Snapshot] = {k: Snapshot() for k in KEYS}
_background = False  # sync_forever runs: it reads, a request only shows the snapshot


def configured(key: str) -> bool:
    s = get_settings()
    if not s.enable_shipment_sources:  # a laptop on the production database never reads (or writes)
        return False
    if key == "wholesale":
        if s.wh0_sheet_id.strip():
            return bool(s.google_credentials_path.strip())
        return bool(s.wholesale_api_url.strip() and s.wholesale_api_key.strip())
    return bool(s.shopify_drive_file_id.strip() and s.google_credentials_path.strip())


def snapshot(key: str) -> Snapshot:
    with _lock:
        return replace(_state[key], rows=list(_state[key].rows))


# --- WH0 ------------------------------------------------------------------------------------------


def _fetch_wholesale() -> str:
    s = get_settings()
    request = urllib.request.Request(
        s.wholesale_api_url.strip().rstrip("/") + "/api/export/paid-orders",
        headers={"X-API-Key": s.wholesale_api_key.strip(), "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as res:
            data: bytes = res.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise SourceError("Jawaban wholesale-dashboard terlalu besar")
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            raise SourceError("wholesale-dashboard menolak API key (WHOLESALE_API_KEY)") from exc
        raise SourceError(f"wholesale-dashboard menjawab {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise SourceError("wholesale-dashboard tidak bisa dihubungi") from exc
    return data.decode("utf-8")


def _iso(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value)) if value else None
    except ValueError:
        return None


def parse_wholesale(text: str) -> list[dict[str, Any]]:
    """The export's orders: SO, ship date (ship by, else start ship), units. Its order type is not
    read: the status is the kanban's STOCK? (shipment_pivot.stock_status)."""
    try:
        orders = json.loads(text)["orders"]
    except (ValueError, KeyError, TypeError) as exc:
        raise SourceError("Jawaban wholesale-dashboard tidak terbaca") from exc
    if not isinstance(orders, list):
        raise SourceError("Jawaban wholesale-dashboard tidak terbaca")
    rows = []
    for o in orders:
        if not isinstance(o, dict):
            continue
        ship = _iso(o.get("ship_by")) or _iso(o.get("start_ship"))
        so = str(o.get("order_number") or "")
        if ship is None or not so_key(so):  # no SO, or one that would match every job
            continue
        try:
            units = int(o.get("units") or 0)
        except (ValueError, TypeError):
            continue  # one order with a bad quantity never takes the others down
        rows.append(
            {
                "so": so,
                "ship_date": ship,
                "units": units,
            }
        )
    return rows


# --- WH0 from the Shipment Plan sheet ------------------------------------------------------------


def _credentials() -> Any:
    from google.oauth2 import service_account

    try:
        return service_account.Credentials.from_service_account_file(  # type: ignore[no-untyped-call]
            get_settings().google_credentials_path.strip(), scopes=[DRIVE_SCOPE]
        )
    except (OSError, ValueError) as exc:
        raise SourceError(
            "Kunci service account Google tidak terbaca (GOOGLE_CREDENTIALS_PATH)"
        ) from exc


def _fetch_wh0_sheet() -> list[list[Any]]:
    """The tab's cells as the sheet shows them (formatted text), row by row."""
    from google.auth.exceptions import RefreshError
    from google.auth.transport.requests import AuthorizedSession

    s = get_settings()
    tab = s.wh0_sheet_tab.strip()
    cells = urllib.parse.quote(f"'{tab}'!A:Z", safe="")
    url = f"https://sheets.googleapis.com/v4/spreadsheets/{s.wh0_sheet_id.strip()}/values/{cells}"
    creds = _credentials()
    try:
        with AuthorizedSession(creds) as session:  # type: ignore[no-untyped-call]
            res = session.get(
                url, params={"valueRenderOption": "FORMATTED_VALUE"}, timeout=TIMEOUT_SECONDS
            )
    except RefreshError as exc:
        raise SourceError("Key service account Google ditolak") from exc
    except Exception as exc:
        raise SourceError("Google Sheets tidak bisa dihubungi") from exc
    if res.status_code in (403, 404):
        raise SourceError(
            "Sheet WH0 tidak bisa dibuka: bagikan ke service account dialy-report-bot "
            "(atau kuota Google habis)"
        )
    if res.status_code == 400:
        raise SourceError(f"Tab {tab} tidak ada di sheet WH0")
    if res.status_code != 200:
        raise SourceError(f"Google Sheets menjawab {res.status_code}")
    try:
        values = res.json().get("values", [])
    except ValueError as exc:
        raise SourceError("Jawaban Google Sheets tidak terbaca") from exc
    return values if isinstance(values, list) else []


_WEEKDAYS = {
    "MON": 0, "TUE": 1, "WED": 2, "THU": 3, "FRI": 4, "SAT": 5, "SUN": 6,
    "SEN": 0, "SEL": 1, "RAB": 2, "KAM": 3, "JUM": 4, "SAB": 5, "MIN": 6,
}  # fmt: skip


def plan_day(value: Any, near: date) -> date | None:
    """A ship date as the plan writes it, 'Wed, Dec 23,' (no year): the year whose day of the week
    matches, the one nearest `near` (the plan runs back to February: 'Wed, Feb 4' read in December
    is this year's, not next year's); without a matching one the nearest, as kanban_day."""
    day = kanban_day(value, near)
    text_value = str(value or "").upper()
    words = re.findall(r"[A-Z]+", text_value)
    weekday = _WEEKDAYS.get(words[0][:3]) if words else None
    if (
        day is None
        or weekday is None
        or day.weekday() == weekday
        or re.search(r"\d{4}", text_value)
    ):
        return day
    same = []
    for year in (near.year - 1, near.year, near.year + 1):
        try:
            candidate = date(year, day.month, day.day)
        except ValueError:
            continue
        if candidate.weekday() == weekday:
            same.append(candidate)
    return min(same, key=lambda d: abs((d - near).days)) if same else day


def parse_wh0_plan(values: list[list[Any]], today: date) -> list[dict[str, Any]]:
    """Tab Shipment Plan: blocks under a title row (SHIP DATE, SO #, ..., QTY), the ship date in
    SHIP DATE on the block's first row (with SY ORDERS, Shopify's total, not read here), then one
    row per SO. The ship date holds until the next one; a text there that is no date ends it. An
    SO twice on one date is one row, its QTY added up; a QTY that is no number ('#N/A', the lookup
    of an order already released) counts 0, so the order gets no BELUM KANBAN."""
    cols: dict[str, int] = {}
    ship: date | None = None
    units: dict[tuple[date, str], int] = {}
    for row in values:
        cells = [str(v if v is not None else "").strip() for v in row]

        def cell(name: str, cells: list[str] = cells, cols: dict[str, int] = cols) -> str:
            i = cols.get(name, -1)
            return cells[i] if 0 <= i < len(cells) else ""

        titles = [norm_text(c) for c in cells]
        if "SHIP DATE" in titles and "SO #" in titles:
            cols = {"ship": titles.index("SHIP DATE"), "so": titles.index("SO #")}
            if "QTY" in titles:
                cols["qty"] = titles.index("QTY")
            continue
        if not cols:
            continue
        if cell("ship"):
            ship = plan_day(cell("ship"), today)
        so = cell("so")
        if ship is None or not so_key(so).isdigit():  # SY ORDERS, a note, no SO
            continue
        key = (ship, so)
        units[key] = units.get(key, 0) + _qty(cell("qty"))
    if not cols:
        raise SourceError("Judul kolom tab Shipment Plan tidak ditemukan (SHIP DATE, SO #, QTY)")
    return [{"so": so, "ship_date": day, "units": n} for (day, so), n in units.items()]


# --- Shopify --------------------------------------------------------------------------------------


def _fetch_shopify() -> bytes:
    from google.auth.exceptions import RefreshError
    from google.auth.transport.requests import AuthorizedSession

    s = get_settings()
    creds = _credentials()
    url = f"https://www.googleapis.com/drive/v3/files/{s.shopify_drive_file_id.strip()}"
    try:
        with AuthorizedSession(creds) as session:  # type: ignore[no-untyped-call]
            res = session.get(
                url,
                params={"alt": "media", "supportsAllDrives": "true"},
                timeout=TIMEOUT_SECONDS,
                stream=True,
            )
            try:
                if res.status_code in (403, 404):
                    raise SourceError(
                        "File Shopify tidak bisa dibuka: bagikan ke service account "
                        "dialy-report-bot (atau kuota Google habis)"
                    )
                if res.status_code != 200:
                    raise SourceError(f"Google Drive menjawab {res.status_code}")
                too_big = SourceError("File Shopify terlalu besar")
                if int(res.headers.get("Content-Length") or 0) > MAX_BYTES:
                    raise too_big
                data = bytearray()
                for chunk in res.iter_content(chunk_size=1024 * 1024):
                    data.extend(chunk)
                    if len(data) > MAX_BYTES:
                        raise too_big
            finally:
                res.close()
    except SourceError:
        raise
    except RefreshError as exc:
        raise SourceError("Key service account Google ditolak") from exc
    except Exception as exc:
        raise SourceError("Google Drive tidak bisa dihubungi") from exc
    return bytes(data)


_WANTED = {
    "NAME": "order",
    "QTY": "qty",
    "LINEITEM SKU": "sku",
    "LINE": "line",
    "TARGET HARI": "target",
    "ACTUAL SHIP": "ship",
}


def _qty(value: Any) -> int:
    try:
        number = float(str(value).replace(",", "")) if value not in (None, "") else 0.0
    except ValueError:
        return 0
    return int(number) if number > 0 and number.is_integer() else 0


def _order(value: Any) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value or "").strip()


def parse_shopify(data: bytes, today: date) -> list[dict[str, Any]]:
    """Sheet MASTER: one row per Shopify order line with an ACTUAL SHIP, a qty and a SKU."""
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:
        raise SourceError("File Shopify bukan Excel yang terbaca") from exc
    try:
        if "MASTER" not in wb.sheetnames:
            raise SourceError("Sheet MASTER tidak ada di file Shopify")
        rows_iter = wb["MASTER"].iter_rows(values_only=True)
        cols: dict[str, int] = {}
        for _, values in zip(range(10), rows_iter, strict=False):
            titles = [norm_text(v) for v in values]
            if "NAME" in titles and "LINEITEM SKU" in titles:
                for i, t in enumerate(titles):
                    if t in _WANTED:
                        cols.setdefault(_WANTED[t], i)  # the first column with a title wins
                break
        if set(cols) != set(_WANTED.values()):
            raise SourceError(
                "Judul kolom sheet MASTER berubah (Name, Qty, Lineitem sku, LINE, TARGET HARI, "
                "ACTUAL SHIP)"
            )
        out = []
        for values in rows_iter:

            def cell(name: str, values: tuple[Any, ...] = values) -> Any:
                i = cols[name]
                return values[i] if i < len(values) else None

            ship = kanban_day(cell("ship"), today)
            qty, sku = _qty(cell("qty")), norm_text(cell("sku"))
            if ship is None or qty == 0 or not sku:
                continue
            out.append(
                {
                    "order": _order(cell("order")),
                    "qty": qty,
                    "sku": sku,
                    "line": line_code_of(str(cell("line") or "")),
                    "target_day": kanban_day(cell("target"), ship),
                    "ship_date": ship,
                }
            )
    finally:
        wb.close()
    return out


# --- keeping them ---------------------------------------------------------------------------------


def _read(key: str) -> list[dict[str, Any]]:
    if key == "wholesale":
        if get_settings().wh0_sheet_id.strip():
            return parse_wh0_plan(_fetch_wh0_sheet(), today_local())
        return parse_wholesale(_fetch_wholesale())
    return parse_shopify(_fetch_shopify(), today_local())


def refresh(key: str, now: datetime | None = None) -> bool:
    """Read one source once; True when what is shown changed. A bad read keeps the last rows."""
    if not configured(key):
        return False
    now = now or now_utc()
    try:
        rows = _read(key)
    except SourceError as exc:
        with _lock:
            snap = _state[key]
            changed = snap.error != str(exc)
            snap.error, snap.checked_at = str(exc), now
        log.warning("shipment source %s: %s", key, exc)
        return changed
    except Exception as exc:  # a value nobody expected: the screen shows it, the last rows stay
        message = f"Data tidak terbaca: {exc}"
        with _lock:
            snap = _state[key]
            changed = snap.error != message
            snap.error, snap.checked_at = message, now
        log.exception("shipment source %s could not be read", key)
        return changed
    with _lock:
        snap = _state[key]
        changed = rows != snap.rows or snap.error is not None or snap.read_at is None
        snap.rows, snap.read_at, snap.checked_at, snap.error = rows, now, now, None
    return changed


def ensure_read() -> None:
    """A source never tried yet is read now, unless the background task runs (it reads at once)."""
    if _background:
        return
    for key in KEYS:
        if configured(key) and snapshot(key).checked_at is None:
            refresh(key)


def any_configured() -> bool:
    return any(configured(k) for k in KEYS)


def _refresh_and_record() -> None:
    changed = [refresh(key) for key in KEYS]  # each one, whatever the other did
    if any(changed):
        with session_factory()() as session:
            changes.record(session, "import", what="shipment_pivot")
            session.commit()


async def sync_forever() -> None:
    """Background task of the backend (started with the broker)."""
    global _background
    every = max(1, get_settings().shipment_pivot_minutes) * 60
    _background = True
    try:
        while True:
            try:
                await asyncio.to_thread(_refresh_and_record)
            except Exception:
                log.exception("could not read the shipment sources")
            await asyncio.sleep(every)
    finally:
        _background = False


def set_for_tests(key: str, rows: list[dict[str, Any]]) -> None:
    with _lock:
        _state[key] = Snapshot(rows=rows, read_at=now_utc(), checked_at=now_utc())


def reset_for_tests() -> None:
    global _state, _background
    _background = False
    with _lock:
        _state = {k: Snapshot() for k in KEYS}
