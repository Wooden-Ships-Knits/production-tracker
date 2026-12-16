"""Daily plan vs pieces received (Summary Status F27 lower tables) and the item status list."""

from datetime import UTC, date, datetime
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import (
    SWEATER,
    Stations,
    accept_flag,
    make_product,
    make_transfer,
    reader,
    scan,
    set_progress,
    t,
)


def due(day: date, *codes: str) -> None:
    """The jobs' target day (the kanban's HARI): the daily plan is their pieces on that day."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d WHERE barcode = ANY(:c)"),
            {"d": day, "c": list(codes)},
        )


def swatches(n: int, qty: int = 1) -> list[str]:
    codes = [f"9000000{i:03d}" for i in range(n)]
    for code in codes:
        make_product(code, "SWATCH", collection="LUXE", qty=qty)
    return codes


def received(
    client: TestClient, st: Stations, barcode: str, at: datetime, qty: int | None = None
) -> None:
    res = scan(client, st["ST5"], barcode, "SELESAI", at=at, qty=qty)
    assert res["result"] == "OK", res


def daily(client: TestClient, query: str) -> list[tuple[Any, ...]]:
    res = client.get(f"/api/v1/summary/daily?{query}", headers=reader())
    assert res.status_code == 200, res.text
    return [
        (
            r["date"],
            r["plan_qty"],
            r["cum_plan_qty"],
            r["actual_qty"],
            r["cum_actual_qty"],
            r["ctd_variance_qty"],
            r["running_balance_qty"],
        )
        for r in res.json()["rows"]
    ]


def test_daily_plan_vs_received(client: TestClient, st: Stations) -> None:
    codes = swatches(9)  # + the swatch from the st fixture = 10 F27 swatches
    due(date(2026, 11, 24), *codes[:3])
    due(date(2026, 11, 25), *codes[3:5])
    received(client, st, codes[0], datetime(2026, 11, 24, 2, 0, tzinfo=UTC))  # 10:00 WITA
    received(client, st, codes[1], datetime(2026, 11, 25, 1, 0, tzinfo=UTC))
    received(client, st, codes[2], datetime(2026, 11, 25, 3, 0, tzinfo=UTC))
    rows = daily(client, "product_type=SWATCH&season=F27&from=2026-11-24&to=2026-11-26")
    assert rows == [
        ("2026-11-24", 3, 3, 1, 1, -2, 9),
        ("2026-11-25", 2, 5, 2, 3, -2, 7),
        ("2026-11-26", 0, 5, 0, 3, -2, 7),
    ]


def test_daily_counts_partial_deliveries_as_pieces(client: TestClient, st: Stations) -> None:
    (code,) = swatches(1, qty=8)
    received(client, st, code, datetime(2026, 11, 24, 2, 0, tzinfo=UTC), qty=2)
    # The second delivery of the barcode is held; once accepted it counts on the day scanned.
    again = scan(
        client, st["ST5"], code, "SELESAI", at=datetime(2026, 11, 25, 2, 0, tzinfo=UTC), qty=4
    )
    accept_flag(client, st["ST5"], again)
    rows = daily(client, "product_type=SWATCH&from=2026-11-24&to=2026-11-25")
    assert [(r[0], r[3]) for r in rows] == [("2026-11-24", 2), ("2026-11-25", 4)]


def test_daily_counts_by_factory_date(client: TestClient, st: Stations) -> None:
    codes = swatches(2)
    received(client, st, codes[0], datetime(2026, 11, 24, 15, 30, tzinfo=UTC))  # 23:30 WITA
    received(client, st, codes[1], datetime(2026, 11, 24, 16, 30, tzinfo=UTC))  # 00:30 next day
    rows = daily(client, "product_type=SWATCH&from=2026-11-24&to=2026-11-25")
    assert [(r[0], r[3]) for r in rows] == [("2026-11-24", 1), ("2026-11-25", 1)]


def test_daily_carries_what_happened_before_the_range(client: TestClient, st: Stations) -> None:
    codes = swatches(4)  # 5 swatches with the fixture one
    due(date(2026, 11, 23), codes[1])
    due(date(2026, 11, 24), *codes[2:4])
    received(client, st, codes[0], datetime(2026, 11, 23, 2, 0, tzinfo=UTC))
    rows = daily(client, "product_type=SWATCH&from=2026-11-24&to=2026-11-24")
    assert rows == [("2026-11-24", 2, 3, 0, 1, -2, 4)]


def test_the_plan_follows_the_filters(client: TestClient, st: Stations) -> None:
    # The plan comes from the jobs themselves, so a channel or line narrows it as it narrows the
    # actual (the old daily plan was one number per season and product type).
    make_product("WS-1", "SWATCH", qty=4, channel="Wholesale", account="WH0")
    make_product("SY-1", "SWATCH", qty=3, channel="SY", account="SY")
    make_product("SY-2", "SWATCH", qty=5, channel="SY", account="SY", season="F26")
    due(date(2026, 11, 24), "WS-1", "SY-1", "SY-2")
    days = "from=2026-11-24&to=2026-11-24"
    assert daily(client, f"product_type=SWATCH&{days}")[0][1] == 12
    assert daily(client, f"product_type=SWATCH&channel=SY&{days}")[0][1] == 8
    assert daily(client, f"product_type=SWATCH&season=F27&channel=Wholesale&{days}")[0][1] == 4
    assert daily(client, f"product_type=SWEATER&{days}")[0][1] == 0


def test_daily_needs_a_product_type(client: TestClient) -> None:
    assert client.get("/api/v1/summary/daily", headers=reader()).status_code == 422


def items(client: TestClient, query: str = "") -> dict[str, Any]:
    res = client.get(f"/api/v1/items?{query}", headers=reader())
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def test_item_status_text(client: TestClient) -> None:
    make_product("S-1")
    make_product("W-1", "SWATCH", qty=8)
    set_progress("W-1", "KNIT", started=8, finished=6)
    make_product("S-2")
    set_progress("S-2", "FIN", finished=1)
    by_code = {r["barcode"]: r for r in items(client)["rows"]}
    assert by_code["S-1"]["status_text"] == "Belum mulai"
    assert by_code["W-1"]["status_text"] == "Knit 6/8, 2 dikerjakan"
    assert by_code["W-1"]["status_label"] == "Knit"
    assert by_code["S-2"]["status_text"] == "FIN 1/1"
    assert by_code["S-2"]["line_code"] == "PARWATI"


def test_item_filters(client: TestClient) -> None:
    make_product("S-Q", style="QUEUE CREW")
    make_product("S-W", style="WIP CREW", so_number="SO-1")
    set_progress("S-W", "LINKING", finished=1)
    make_product("S-D", style="DONE CREW")
    set_progress("S-D", "ST5", finished=1)
    make_product("S-P", style="PART CREW", qty=8)
    set_progress("S-P", "ST5", finished=4)
    make_product("W-H", "SWATCH", style="HEADER SWATCH")
    set_progress("W-H", "HDR_PRINT", finished=1)  # header steps only: still queued for Knit

    def codes(query: str) -> set[str]:
        return {r["barcode"] for r in items(client, query)["rows"]}

    assert codes("status=queue") == {"S-Q", "W-H"}
    assert codes("status=wip") == {"S-W", "S-P"}
    assert codes("status=done") == {"S-D"}
    assert codes("status=partial") == {"S-P"}
    assert codes("status=LINKING") == {"S-W"}
    assert codes("search=wip") == {"S-W"}
    assert codes("search=SO-1") == {"S-W"}
    page = items(client, "limit=1")
    assert page["total"] == 5
    assert len(page["rows"]) == 1
    assert {r["barcode"]: r["received_qty"] for r in items(client, "status=partial")["rows"]} == {
        "S-P": 4
    }


def test_items_by_kanban_day(client: TestClient) -> None:
    # Factory Live's Progress by barcode shows this month and the last, by the day the job went
    # to the line (KANBAN); a job without KANBAN is in no range.
    for code, day in (
        ("K-OCT", date(2026, 10, 30)),
        ("K-NOV", date(2026, 11, 2)),
        ("K-DEC", date(2026, 12, 15)),
        ("K-NONE", None),
    ):
        make_product(code)
        with get_engine().begin() as conn:
            conn.execute(
                sa.text(
                    "UPDATE products SET kanban_date = :d, target_date = :t WHERE barcode = :c"
                ),
                {"d": day, "t": date(2026, 12, 20) if day else None, "c": code},
            )

    def codes(query: str) -> set[str]:
        return {r["barcode"] for r in items(client, query)["rows"]}

    assert codes("") == {"K-OCT", "K-NOV", "K-DEC", "K-NONE"}
    assert codes("kanban_from=2026-11-01&kanban_to=2026-12-31") == {"K-NOV", "K-DEC"}
    assert codes("kanban_from=2026-11-01") == {"K-NOV", "K-DEC"}
    assert codes("kanban_to=2026-10-31") == {"K-OCT"}
    page = items(client, "kanban_from=2026-11-01&kanban_to=2026-12-31")
    assert page["total"] == 2
    row = {r["barcode"]: r for r in page["rows"]}["K-NOV"]
    assert (row["kanban_date"], row["target_date"]) == ("2026-11-02", "2026-12-20")
    bad = client.get("/api/v1/items?kanban_from=2026-12-02&kanban_to=2026-12-01", headers=reader())
    assert bad.status_code == 422
    # or by HARI, the day they're due (Factory Live's "Due" date)
    assert codes("target_from=2026-12-20&target_to=2026-12-20") == {"K-OCT", "K-NOV", "K-DEC"}
    assert codes("target_to=2026-12-19") == set()
    bad = client.get("/api/v1/items?target_from=2026-12-02&target_to=2026-12-01", headers=reader())
    assert bad.status_code == 422


def test_summaries_by_kanban_day(client: TestClient, st: Stations) -> None:
    # Factory Live's Target vs actual by month and day: the jobs that went to the line then.
    make_product("9100000001", "SWATCH", collection="LUXE", qty=4)
    make_product("9100000002", "SWATCH", collection="LUXE", qty=3)
    make_product("9100000003", "SWATCH", collection="GAME DAY", qty=5)
    with get_engine().begin() as conn:
        for code, day in (
            ("9100000001", date(2026, 11, 20)),
            ("9100000002", date(2026, 12, 2)),
            ("9100000003", date(2026, 12, 3)),
        ):
            conn.execute(
                sa.text("UPDATE products SET kanban_date = :d WHERE barcode = :c"),
                {"d": day, "c": code},
            )
    due(date(2026, 12, 10), "9100000001", "9100000002", "9100000003")
    received(client, st, "9100000002", datetime(2026, 12, 10, 2, 0, tzinfo=UTC), qty=3)
    dec = "kanban_from=2026-12-01&kanban_to=2026-12-31"

    def get(path: str) -> dict[str, Any]:
        res = client.get(path, headers=reader())
        assert res.status_code == 200, res.text
        body: dict[str, Any] = res.json()
        return body

    every = get("/api/v1/summary/collections?product_type=SWATCH")
    assert every["total"]["total_qty"] >= 12  # with the fixtures' own jobs
    month = get(f"/api/v1/summary/collections?product_type=SWATCH&{dec}")
    assert (month["total"]["total_qty"], month["total"]["done_qty"]) == (8, 3)
    assert month["filters"]["kanban_from"] == "2026-12-01"
    one_day = get(
        "/api/v1/summary/collections?product_type=SWATCH"
        "&kanban_from=2026-12-03&kanban_to=2026-12-03"
    )
    assert [r["key"] for r in one_day["rows"]] == ["GAME DAY"]
    stages = get(f"/api/v1/summary/stages?product_type=SWATCH&{dec}")
    assert stages["total"]["total_qty"] == 8
    due_dec = get(
        "/api/v1/summary/collections?product_type=SWATCH"
        "&target_from=2026-12-10&target_to=2026-12-10"
    )
    assert due_dec["total"]["total_qty"] == 12
    days = get(f"/api/v1/summary/daily?product_type=SWATCH&from=2026-12-10&to=2026-12-10&{dec}")
    assert (days["rows"][0]["plan_qty"], days["rows"][0]["actual_qty"]) == (8, 3)
    bad = client.get(
        "/api/v1/summary/stages?product_type=SWATCH&kanban_from=2026-12-02&kanban_to=2026-12-01",
        headers=reader(),
    )
    assert bad.status_code == 422


def test_item_detail_has_steps_lots_and_timeline(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(30))
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(31))  # nothing left: rejected
    res = client.get(f"/api/v1/items/{SWEATER}", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["item"]["status_text"] == "KNIT 1/1"
    assert body["steps"][0]["process_code"] == "KNIT"
    assert body["steps"][0]["finished_qty"] == 1
    assert body["open_lots"] == []
    events = body["events"]
    assert [(e["action"], e["status"]) for e in events] == [
        ("MULAI", "ACCEPTED"),
        ("SELESAI", "ACCEPTED"),
        ("SELESAI", "REJECTED"),
    ]
    assert events[0]["station_name"] == "RAJUT"
    assert events[0]["operator_name"] == "Operator Satu"
    assert events[2]["reason"] == "Sudah selesai semua di KNIT (1/1)"


def test_items_say_what_the_line_sent_to_st5(client: TestClient, st: Stations) -> None:
    """Kirim ke ST5 per job, for the wholesale dashboard's Progress by barcode: the pieces the
    line sent and when it last sent, and in the detail each send."""
    make_product("1000000008", qty=8)
    first = scan(client, st["QC"], "1000000008", "SELESAI", at=t(0), qty=3)
    later = scan(client, st["QC"], "1000000008", "SELESAI", at=t(10), qty=2)
    make_transfer(first["scan_id"], at=t(20))
    make_transfer(later["scan_id"], at=t(40))
    for query in ("", "status=wip"):  # the page alone, and every product's laterals
        by_code = {r["barcode"]: r for r in items(client, query)["rows"]}
        job = by_code["1000000008"]
        assert (job["sent_qty"], job["received_qty"]) == (5, 0)
        assert datetime.fromisoformat(job["last_sent_at"]) == t(40)
    plain = {r["barcode"]: r for r in items(client)["rows"]}[SWEATER]
    assert (plain["sent_qty"], plain["last_sent_at"]) == (0, None)
    body = client.get("/api/v1/items/1000000008", headers=reader()).json()
    assert body["item"]["sent_qty"] == 5
    assert [
        (datetime.fromisoformat(s["sent_at"]), s["qty"], s["sent_by"], s["line_code"])
        for s in body["transfers"]
    ] == [(t(20), 3, "leader", "PARWATI"), (t(40), 2, "leader", "PARWATI")]
    assert len({s["transfer_id"] for s in body["transfers"]}) == 2
    assert client.get(f"/api/v1/items/{SWEATER}", headers=reader()).json()["transfers"] == []


def test_unknown_item_is_404(client: TestClient) -> None:
    res = client.get("/api/v1/items/NOPE", headers=reader())
    assert res.status_code == 404
