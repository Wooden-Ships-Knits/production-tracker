"""Shipment sources (spec 2026-12-22-shipment-pivot-design.md): parsing, last good read kept."""

import io
import json
import urllib.request
from collections.abc import Iterator
from datetime import date

import pytest
from openpyxl import Workbook

from app import shipment_sources as src
from tests.factories import changes

TODAY = date(2026, 12, 22)


@pytest.fixture(autouse=True)
def _fresh() -> Iterator[None]:
    src.reset_for_tests()
    yield
    src.reset_for_tests()


def workbook(rows: list[list[object]], sheet: str = "MASTER") -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = sheet
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


HEADER: list[object] = [
    "",
    "Name",
    "Qty",
    "Lineitem name",
    "Lineitem sku",
    "LINE",
    "TARGET HARI",
    "ACTUAL SHIP",
    "DONE SHIPPING",
]


def test_master_is_read_under_its_title_rows() -> None:
    data = workbook(
        [
            ["MASTER", "", "NOTE:"],
            ["", "", "", "", "", "", "UNTUK PRINT PO"],
            HEADER,
            [
                "",
                304008,
                1,
                "RIHANNA",
                "K57C1W709-ALMOND BUTTER-M/L",
                "ASTIN",
                "SENIN, 21 DES",
                "SENIN, 21 DES",
                "#N/A",
            ],
            [
                "",
                304009,
                2,
                "ERYN",
                "k57c3w838-black-m/l ",
                "RUPIASIH",
                "SENIN, 21 DES",
                "SELASA, 22 DES",
                "",
            ],
            [
                "",
                304010,
                1,
                "ERYN",
                "K57C3W838-BLACK-M/L",
                "SRI",
                "SENIN, 21 DES",
                "",
                "",
            ],  # no ACTUAL SHIP
        ]
    )
    rows = src.parse_shopify(data, TODAY)
    assert rows == [
        {
            "order": "304008",
            "qty": 1,
            "sku": "K57C1W709-ALMOND BUTTER-M/L",
            "line": "ASTIN",
            "target_day": date(2026, 12, 21),
            "ship_date": date(2026, 12, 21),
        },
        {
            "order": "304009",
            "qty": 2,
            "sku": "K57C3W838-BLACK-M/L",
            "line": "RUPI",
            "target_day": date(2026, 12, 21),
            "ship_date": date(2026, 12, 22),
        },
    ]


def test_a_workbook_without_master_is_an_error() -> None:
    with pytest.raises(src.SourceError, match="MASTER"):
        src.parse_shopify(workbook([HEADER], sheet="Sheet1"), TODAY)


def test_wholesale_orders_take_ship_by_else_start_ship() -> None:
    text = json.dumps(
        {
            "orders": [
                {
                    "order_number": "SO-261119-0074124",
                    "order_type": "PREPRODUCE",
                    "ship_by": "2026-12-21",
                    "start_ship": "2026-12-01",
                    "account_name": "Shop",
                    "units": 18,
                },
                {
                    "order_number": "SO-261119-0074125",
                    "order_type": None,
                    "ship_by": None,
                    "start_ship": "2026-12-23",
                    "account_name": "Shop",
                    "units": 4,
                },
                {
                    "order_number": "SO-261119-0074126",
                    "order_type": "X",
                    "ship_by": None,
                    "start_ship": None,
                    "account_name": "Shop",
                    "units": 4,
                },
            ]
        }
    )
    assert src.parse_wholesale(text) == [
        {
            "so": "SO-261119-0074124",
            "ship_date": date(2026, 12, 21),
            "units": 18,
        },
        {"so": "SO-261119-0074125", "ship_date": date(2026, 12, 23), "units": 4},
    ]


def test_bad_wholesale_json_is_an_error() -> None:
    with pytest.raises(src.SourceError):
        src.parse_wholesale("<html>")


def test_a_failed_read_keeps_the_last_good_rows(monkeypatch: pytest.MonkeyPatch) -> None:
    good = json.dumps(
        {
            "orders": [
                {
                    "order_number": "SO-1",
                    "order_type": "A",
                    "ship_by": "2026-12-21",
                    "start_ship": None,
                    "account_name": "",
                    "units": 1,
                }
            ]
        }
    )
    monkeypatch.setattr(src, "configured", lambda key: True)
    monkeypatch.setattr(src, "_fetch_wholesale", lambda: good)
    assert src.refresh("wholesale") is True

    def boom() -> str:
        raise src.SourceError("wholesale-dashboard tidak bisa dihubungi")

    monkeypatch.setattr(src, "_fetch_wholesale", boom)
    assert src.refresh("wholesale") is True  # the error is news
    snap = src.snapshot("wholesale")
    assert [r["so"] for r in snap.rows] == ["SO-1"]
    assert snap.error == "wholesale-dashboard tidak bisa dihubungi"
    assert snap.read_at is not None


def _order(so: object, units: object = 1) -> dict[str, object]:
    return {"order_number": so, "order_type": "A", "ship_by": "2026-12-21", "units": units}


def test_one_malformed_order_skips_only_itself() -> None:
    text = json.dumps(
        {
            "orders": [
                _order("SO-1", "12.5"),
                "not an order",
                _order("SO-2", [3]),
                _order("   ", 4),
                _order("SO-3", 7),
            ]
        }
    )
    assert [(r["so"], r["units"]) for r in src.parse_wholesale(text)] == [("SO-3", 7)]


def test_orders_must_be_a_list() -> None:
    for text in ('{"orders": null}', '{"orders": {"a": 1}}', "[]"):
        with pytest.raises(src.SourceError):
            src.parse_wholesale(text)


def test_an_unexpected_failure_is_kept_as_the_error_not_raised(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(src, "configured", lambda key: True)
    monkeypatch.setattr(src, "_fetch_wholesale", lambda: json.dumps({"orders": [_order("SO-1")]}))
    assert src.refresh("wholesale") is True
    monkeypatch.setattr(src, "_fetch_wholesale", lambda: json.dumps({"orders": None}))
    assert src.refresh("wholesale") is True
    snap = src.snapshot("wholesale")
    assert [r["so"] for r in snap.rows] == ["SO-1"]
    assert snap.error is not None and snap.checked_at is not None

    def undecodable() -> str:
        raise UnicodeDecodeError("utf-8", b"\xff", 0, 1, "invalid start byte")

    monkeypatch.setattr(src, "_fetch_wholesale", undecodable)
    src.refresh("wholesale")  # does not raise
    assert src.snapshot("wholesale").error is not None


def test_a_read_that_changes_what_is_shown_records_one_change(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rows = [{"so": "SO-1", "ship_date": TODAY, "units": 1}]
    monkeypatch.setattr(src, "configured", lambda key: True)
    monkeypatch.setattr(src, "_read", lambda key: list(rows) if key == "wholesale" else [])
    src._refresh_and_record()
    src._refresh_and_record()  # the same rows: nothing new
    kept = [c for c in changes("import") if c["keys"].get("what") == "shipment_pivot"]
    assert len(kept) == 1


def test_every_source_is_refreshed_even_when_one_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    def read(key: str) -> list[dict[str, object]]:
        if key == "wholesale":
            raise RuntimeError("boom")
        return []

    monkeypatch.setattr(src, "configured", lambda key: True)
    monkeypatch.setattr(src, "_read", read)
    src._refresh_and_record()
    assert src.snapshot("shopify").read_at is not None
    assert src.snapshot("wholesale").checked_at is not None


def test_the_first_column_with_a_title_wins() -> None:
    header: list[object] = [*HEADER, "LINE"]
    row: list[object] = ["", "1001", 5, "x", "SKU-1", "VERA", "", date(2026, 12, 20), "", "RUPI"]
    rows = src.parse_shopify(workbook([header, row]), TODAY)
    assert rows[0]["line"] == "VERA"


def test_a_running_background_task_means_no_read_in_a_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr(src, "configured", lambda key: True)

    def refresh(key: str, now: object = None) -> bool:
        calls.append(key)
        return False

    monkeypatch.setattr(src, "refresh", refresh)
    monkeypatch.setattr(src, "_background", True)
    src.ensure_read()
    assert calls == []
    monkeypatch.setattr(src, "_background", False)
    src.ensure_read()
    assert calls == list(src.KEYS)


def test_the_switch_turns_every_source_off(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import get_settings

    monkeypatch.setenv("WHOLESALE_API_URL", "http://x")
    monkeypatch.setenv("WHOLESALE_API_KEY", "k")
    get_settings.cache_clear()
    try:
        assert src.any_configured()
        monkeypatch.setenv("ENABLE_SHIPMENT_SOURCES", "false")
        get_settings.cache_clear()
        assert not src.any_configured()
        assert src.refresh("wholesale") is False
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_a_too_big_wholesale_answer_is_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    class Res(io.BytesIO):
        def __enter__(self) -> "Res":
            return self

    monkeypatch.setattr(src, "MAX_BYTES", 4)
    monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **k: Res(b"12345678"))
    monkeypatch.setenv("WHOLESALE_API_URL", "http://x")
    monkeypatch.setenv("WHOLESALE_API_KEY", "k")
    from app.config import get_settings

    get_settings.cache_clear()
    try:
        with pytest.raises(src.SourceError, match="terlalu besar"):
            src._fetch_wholesale()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


# --- WH0 from the Shipment Plan sheet (the user, 2026-12-23) ------------------------------------

PLAN_TITLES: list[object] = [
    "SHIP DATE",
    "SO #",
    "Account Name",
    "Contact Shipping",
    "Payment Date",
    "LT",
    "QTY",
]


def test_the_shipment_plan_gives_each_so_its_block_s_ship_date() -> None:
    values: list[list[object]] = [
        ["Source", "Daily Shipment Plan"],
        [],
        PLAN_TITLES,
        ["Mon, Dec 21, ", "", "SY ORDERS", "", "", "", "242"],
        [],
        ["", "SO-261119-0074127", "TOKO A", "Kontak A", "Fri, Dec 18 ", "2", "18"],
        ["", "SO-261119-0074129", "X", "Y", "Fri, Dec 18 ", "2", "1,200"],
        [],
        PLAN_TITLES,
        ["Wed, Dec 23, "],
        ["", "", "SY ORDERS", "", "", "", "51"],
        # an order already released: its lookups say #N/A, it is still on the plan
        ["", "SO-261119-0074128", "TOKO B", "Kontak B", "Mon, Dec 21 ", "#N/A", "#N/A"],
        # the same SO twice on one date is one row
        ["", "SO-261119-0074129", "X", "Y", "", "", "2"],
        ["", "SO-261119-0074129", "X", "Y", "", "", "3"],
    ]
    rows = src.parse_wh0_plan(values, TODAY)
    assert sorted(rows, key=lambda r: (r["ship_date"], r["so"])) == [
        {"so": "SO-261119-0074127", "ship_date": date(2026, 12, 21), "units": 18},
        {"so": "SO-261119-0074129", "ship_date": date(2026, 12, 21), "units": 1200},
        {"so": "SO-261119-0074128", "ship_date": date(2026, 12, 23), "units": 0},
        {"so": "SO-261119-0074129", "ship_date": date(2026, 12, 23), "units": 5},
    ]


def test_a_text_that_is_no_date_ends_the_ship_date() -> None:
    values: list[list[object]] = [
        PLAN_TITLES,
        ["Thu, Sep 10 ", "No shipment due to DHL portal error"],
        ["Belum ada tanggal"],
        ["", "SO-261119-0074127", "A", "", "", "", "4"],
    ]
    assert src.parse_wh0_plan(values, TODAY) == []


def test_the_year_is_the_one_whose_weekday_matches() -> None:
    # Wed, Feb 4 read in December: 2026 (a Wednesday), not the nearer 2027 (a Thursday)
    assert src.plan_day("Wed, Feb 4,", TODAY) == date(2026, 2, 4)
    assert src.plan_day("Wed, Dec 23, ", TODAY) == date(2026, 12, 23)
    assert src.plan_day("Mon, Jan 4", TODAY) == date(2027, 1, 4)
    # a weekday no year near matches: the nearest, as written
    assert src.plan_day("Mon, Dec 23", TODAY) == date(2026, 12, 23)
    assert src.plan_day("SY ORDERS", TODAY) is None


def test_a_plan_without_its_titles_is_an_error() -> None:
    with pytest.raises(src.SourceError, match="SHIP DATE"):
        src.parse_wh0_plan([["Wed, Dec 23"], ["", "SO-1", "A"]], TODAY)


def test_the_sheet_is_read_instead_of_the_dashboard_when_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.config import get_settings

    monkeypatch.setenv("WH0_SHEET_ID", "sheet")
    monkeypatch.setenv("GOOGLE_CREDENTIALS_PATH", "/run/credentials/key.json")
    get_settings.cache_clear()
    try:
        assert src.configured("wholesale")
        monkeypatch.setattr(
            src, "_fetch_wholesale", lambda: pytest.fail("the dashboard is not read")
        )
        monkeypatch.setattr(
            src,
            "_fetch_wh0_sheet",
            lambda: [
                PLAN_TITLES,
                ["Wed, Dec 23"],
                ["", "SO-261119-0074128", "A", "", "", "", "24"],
            ],
        )
        assert src.refresh("wholesale") is True
        assert [r["so"] for r in src.snapshot("wholesale").rows] == ["SO-261119-0074128"]
        monkeypatch.setenv("GOOGLE_CREDENTIALS_PATH", "")
        get_settings.cache_clear()
        assert not src.configured("wholesale")  # the sheet needs the service account key
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
