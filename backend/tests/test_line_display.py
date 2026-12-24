"""Layar TV (the user, 2026-12-22): every line's receipts and target per hour of today, and the
week's jobs per client (app/line_display.py)."""

from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import sf_shipping
from app.clock import now_utc
from app.db import get_engine
from app.line_display import (
    SHOPIFY,
    client_of,
    client_orders,
    job_line,
    line_codes_of,
    line_display,
    on_lines,
    week_of,
)
from tests.factories import (
    CSRF,
    USER_PASSWORD,
    Stations,
    login,
    make_operator,
    make_product,
    make_user,
    reader,
    scan,
    set_progress,
    t,
)
from tests.test_andon import queues
from tests.test_st5_hourly import DAY, VERA, capacity_of, hour, put_cells, receive, report, wita

TUESDAY = date(2026, 12, 8)  # DAY's week: Monday 7 to Sunday 13 December


@pytest.fixture
def gudang(client: TestClient) -> TestClient:
    make_user("gudang", "warehouse", line_code=None)
    make_operator("1001", "Operator Satu")
    return login(client, "gudang", USER_PASSWORD)


@pytest.fixture(autouse=True)
def salesforce() -> Iterator[None]:
    sf_shipping.reset_for_tests()
    yield
    sf_shipping.reset_for_tests()


def line_of(body: dict[str, Any], code: str) -> dict[str, Any]:
    found: dict[str, Any] = next(x for x in body["lines"] if x["line"] == code)
    return found


def at_hour(body: dict[str, Any], line: dict[str, Any], key: str, h: int) -> Any:
    return line[key][[x["hour"] for x in body["hours"]].index(h)]


def test_each_line_has_its_receipts_and_target_per_hour(gudang: TestClient) -> None:
    put_cells(gudang, DAY, "VERA", **VERA)
    receive(gudang, 3, wita(DAY, 9, 10))
    receive(gudang, 2, wita(DAY, 10, 5))
    receive(gudang, 4, wita(DAY, 9, 20), kanban_line="IMA")
    receive(gudang, 2, wita(DAY, 9, 30), kanban_line="VERA - SRI")  # a tandem: 1 each
    capacity = capacity_of(gudang, DAY, "VERA")

    body = report(DAY, wita(DAY, 10, 30))
    vera, ima, sri = (line_of(body, code) for code in ("VERA", "IMA", "SRI"))
    hours = [x["hour"] for x in body["hours"]]
    assert len(vera["by_hour"]) == len(vera["hour_targets"]) == len(hours)
    assert at_hour(body, vera, "by_hour", 9) == 4  # 3 + half of the tandem's 2
    assert at_hour(body, vera, "by_hour", 10) == 2  # the running hour so far
    assert at_hour(body, vera, "by_hour", 8) == 0
    assert at_hour(body, vera, "by_hour", 11) is None  # still to come
    assert at_hour(body, sri, "by_hour", 9) == 1
    assert at_hour(body, ima, "by_hour", 9) == 4
    # VERA's capacity over its 7 work hours: none in the lunch break or after 15.00.
    assert at_hour(body, vera, "hour_targets", 7) == pytest.approx(capacity / 7)
    assert at_hour(body, vera, "hour_targets", 12) == 0
    assert at_hour(body, vera, "hour_targets", 16) == 0
    assert sum(vera["hour_targets"]) == pytest.approx(capacity)
    # A line not filled in has no target, its receipts still count.
    assert set(ima["hour_targets"]) == {None}

    past = report(DAY, wita(TUESDAY, 9, 0))
    assert None not in line_of(past, "VERA")["by_hour"]  # a day gone by is complete


def test_a_job_s_client() -> None:
    sf_shipping.set_for_tests({}, {"74124": "Boutique A"})
    assert client_of("SO-261119-0074124", "Wholesale", "WH0") == ("Boutique A", "salesforce")
    assert client_of("#74124", "SY", "SY") == (SHOPIFY, "sy")
    assert client_of("SO-261119-0074200", "Wholesale", "WH0") == ("SO 74200", "so")
    assert client_of("SO-261119-0074200", "Wholesale", "SAMPLE WH0") == ("SAMPLE WH0", "account")
    assert client_of(None, "Wholesale", "WH0") == ("Tanpa SO", "none")


def due(barcode: str, day: date) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE products SET target_date = :d WHERE barcode = :b"),
            {"d": day, "b": barcode},
        )


def job(
    barcode: str,
    day: date,
    qty: int,
    *,
    received: int = 0,
    so_number: str,
    channel: str = "Wholesale",
    account: str = "WH0",
) -> None:
    """A kanban job due on `day`, `received` pieces of it at ST5 (wholesale unless said)."""
    make_product(barcode, qty=qty, so_number=so_number, channel=channel, account=account)
    due(barcode, day)
    if received:
        set_progress(barcode, "ST5", started=received, finished=received)


def test_the_week_s_orders_per_client(client: TestClient) -> None:
    sf_shipping.set_for_tests({}, {"74124": "Boutique A", "74125": "BOUTIQUE A "})
    # Boutique A: two SOs, one job due Monday short by 2, one due Thursday done.
    job("3000000001", DAY, 5, received=3, so_number="SO-261119-0074124")
    job("3000000002", date(2026, 12, 10), 4, received=4, so_number="74125")
    # An SO Salesforce does not know, due Friday, not started.
    job("3000000003", date(2026, 12, 11), 6, so_number="SO-261119-0074200")
    # Shopify: every SY job is one client, done.
    job("3000000004", DAY, 1, received=1, so_number="#265964", channel="SY", account="SY")
    job("3000000005", TUESDAY, 1, received=1, so_number="#265965", channel="SY", account="SY")
    # Not this week, and no HARI: not counted.
    job("3000000006", date(2026, 12, 14), 9, so_number="74124")
    make_product("3000000007", qty=9, so_number="74124")

    with Session(get_engine()) as session:
        body = client_orders(session, TUESDAY)
    assert (body["week_from"], body["week_to"]) == week_of(TUESDAY) == (DAY, date(2026, 12, 13))
    assert [(r["client"], r["kind"]) for r in body["rows"]] == [
        ("Boutique A", "salesforce"),  # open, due Monday (late)
        ("SO 74200", "so"),  # open, due Friday
        (SHOPIFY, "sy"),  # done
    ]
    boutique, unknown, shopify = body["rows"]
    assert {k: boutique[k] for k in ("sos", "jobs", "qty", "received", "left", "late")} == {
        "sos": 2,
        "jobs": 2,
        "qty": 9,
        "received": 7,
        "left": 2,
        "late": 2,
    }
    assert boutique["next_due"] == DAY and boutique["pct"] == pytest.approx(7 / 9)
    assert (unknown["late"], unknown["next_due"], unknown["pct"]) == (0, date(2026, 12, 11), 0)
    assert shopify["done"] and shopify["next_due"] is None and shopify["pct"] == 1
    # Inside a client, each style of an SO: open first; and where the pieces not received are.
    style = "MERRY CREW CHUNKY"
    assert [(i["so"], i["style"], i["done"], i["late"]) for i in boutique["items"]] == [
        ("SO 74124", style, False, 2),
        ("SO 74125", style, True, 0),
    ]
    assert stages(boutique) == stages(boutique["items"][0]) == [("Belum mulai", 2)]
    assert boutique["items"][1]["stages"] == []
    assert stages(unknown) == [("Belum mulai", 6)]
    # Shopify: a style over its orders (a piece each), not one row per order.
    assert shopify["stages"] == [] and shopify["sos"] == 2
    assert [(i["so"], i["style"], i["sos"], i["qty"]) for i in shopify["items"]] == [
        (None, style, 2, 2)
    ]

    assert body["total"] == {
        "clients": 3,
        "done_clients": 1,
        "jobs": 5,
        "qty": 17,
        "received": 9,
        "left": 8,
        "late": 2,
        "pct": pytest.approx(9 / 17),
    }
    assert body["salesforce"]["configured"] is False


def test_a_style_is_one_row_per_line(client: TestClient) -> None:
    """A Shopify style is knitted by several lines: one row per line, each saying which."""
    for barcode, line in (("3000000061", "VERA"), ("3000000062", "IMA"), ("3000000063", "VERA")):
        make_product(barcode, so_number=f"#26{barcode[-4:]}", channel="SY", account="SY",
                     line=None, kanban_line=line)  # fmt: skip
        due(barcode, DAY)
    with Session(get_engine()) as session:
        shopify = client_orders(session, DAY)["rows"][0]
    assert [
        (i["so"], i["sos"], i["qty"], [x["path"] for x in i["lines"]]) for i in shopify["items"]
    ] == [
        (None, 2, 2, [["VERA"]]),
        (None, 1, 1, [["IMA"]]),
    ]


def stages(row: dict[str, Any]) -> list[tuple[str, int]]:
    return [(x["label"], x["pcs"]) for x in row["stages"]]


def test_where_the_pieces_of_an_order_are(client: TestClient) -> None:
    """The user, 2026-12-22: "sedang rajut / antri linking". KNIT 10 started, 8 finished; LINKING
    5 started, 3 finished; QC (the step sent to ST5) 2 started, 1 finished; nothing received."""
    job("3000000021", DAY, 10, so_number="74400")
    set_progress("3000000021", "KNIT", started=10, finished=8)
    set_progress("3000000021", "LINKING", started=5, finished=3)
    set_progress("3000000021", "QC", started=2, finished=1)
    job("3000000022", DAY, 4, received=1, so_number="74400")  # 1 received, 3 not started
    with Session(get_engine()) as session:
        row = client_orders(session, DAY)["rows"][0]
    order = row["items"][0]
    # The furthest first. STAMP is optional and nobody scanned it: what left KNIT waits for LINKING.
    assert stages(order) == [
        ("Menunggu ST5", 1),
        ("Sedang QC", 1),
        ("Antri finishing", 1),
        ("Sedang linking", 2),
        ("Antri linking", 3),
        ("Sedang rajut", 2),
        ("Belum mulai", 3),
    ]
    assert [x["kind"] for x in order["stages"]][:2] == ["to_st5", "work"]
    # Every piece is somewhere: the places and the received add up to the qty.
    assert sum(pcs for _, pcs in stages(order)) + order["received"] == order["qty"] == 14


def test_a_job_s_line_is_its_plan_until_another_line_scans_it() -> None:
    codes = {"PARWATI", "IMA", "ASTIN", "RUPI"}
    assert job_line("IMA", [], codes) == (("IMA",), False)
    assert job_line("IMA", ["IMA"], codes) == (("IMA",), False)
    # IMA full, PARWATI takes it (then RUPI): planned, then each other line as it first scanned.
    assert job_line("IMA", ["IMA", "PARWATI", "RUPI"], codes) == (("IMA", "PARWATI", "RUPI"), True)
    assert job_line("IMA", ["PARWATI"], codes) == (("IMA", "PARWATI"), True)
    # A LINE text the line stands for is no move, as Kapasitas line reads it.
    assert job_line("ASTIN (1 LINE)", ["ASTIN"], codes) == (("ASTIN (1 LINE)",), False)
    assert job_line("ASTIN - RUPI", ["RUPI", "ASTIN"], codes) == (("ASTIN - RUPI",), False)
    assert job_line("BALI", ["BALI"], codes) == (("BALI",), False)  # a line outside, as written
    # No plan: the lines that scanned it.
    assert job_line(None, ["PARWATI"], codes) == (("PARWATI",), False)
    assert job_line(" ", ["IMA", "PARWATI"], codes) == (("IMA", "PARWATI"), True)
    assert job_line(None, [], codes) == ((), False)


def test_which_line_works_on_an_order(client: TestClient, st: Stations) -> None:
    """The user, 2026-12-22: "tambahkan line mana yang sedang mengerjakan SO tersebut, dan jika ada
    perpindahan line, ditunjukkan"."""
    # SO 74500: one job planned and scanned at PARWATI, one planned for IMA that PARWATI took.
    make_product("3000000031", qty=4, so_number="74500")
    due("3000000031", DAY)
    scan(client, st["RAJUT"], "3000000031", "MULAI", at=t(0), qty=4)
    make_product("3000000032", qty=6, so_number="74500", line=None, kanban_line="IMA")
    due("3000000032", DAY)
    scan(client, st["RAJUT"], "3000000032", "MULAI", at=t(1), qty=6, extra={"other_line_ok": True})
    # SO 74501: planned for IMA, nothing scanned yet; ST5 receiving it is no line.
    make_product("3000000033", qty=2, so_number="74501", line=None, kanban_line="IMA")
    due("3000000033", DAY)
    scan(client, st["ST5"], "3000000033", "SELESAI", at=t(2), qty=1, badge=None)

    with Session(get_engine()) as session:
        rows = client_orders(session, DAY)["rows"]
    lines: dict[str, list[Any]] = {}
    for r in rows:
        for o in r["items"]:
            lines.setdefault(o["so"], []).extend(o["lines"])  # a row per style and line
    # Each line with its own pieces: which line knits what.
    assert [
        (x["path"], x["moved"], x["qty"], [(st["label"], st["pcs"]) for st in x["stages"]])
        for x in lines["SO 74500"]
    ] == [
        (["IMA", "PARWATI"], True, 6, [("Sedang rajut", 6)]),
        (["PARWATI"], False, 4, [("Sedang rajut", 4)]),
    ]
    assert [(x["path"], x["moved"], x["received"]) for x in lines["SO 74501"]] == [
        (["IMA"], False, 1)
    ]


def test_styles_a_line_works_on_come_first(client: TestClient) -> None:
    """Open styles a line works on (a piece past Belum mulai) first, then the other open ones (the
    most pieces left first), those done last; a job without a line too."""
    job("3000000041", DAY, 9, so_number="74600")  # PARWATI, not started, the most pieces
    make_product("3000000042", qty=2, so_number="74600", style="B", line=None, kanban_line="IMA")
    due("3000000042", DAY)
    set_progress("3000000042", "ST5", started=2, finished=2)  # IMA, all received
    make_product("3000000043", qty=3, so_number="74600", style="C", line=None, kanban_line="RINCE")
    due("3000000043", DAY)
    set_progress("3000000043", "KNIT", started=1, finished=0)  # RINCE, knitting
    make_product("3000000044", qty=1, so_number="74600", style="D", line=None)  # no LINE
    due("3000000044", DAY)
    with Session(get_engine()) as session:
        items = client_orders(session, DAY)["rows"][0]["items"]
    assert [(i["style"], [x["path"] for x in i["lines"]], i["done"]) for i in items] == [
        ("C", [["RINCE"]], False),
        ("MERRY CREW CHUNKY", [["PARWATI"]], False),
        ("D", [[]], False),
        ("B", [["IMA"]], True),
    ]


def test_each_style_of_an_so_with_its_line(client: TestClient, st: Stations) -> None:
    """The user, 2026-12-22: "tampilkan per style nya saja": the kanban plans a line per style, so
    SO 73428's BALLET is ASTIN's, MAUI V SELMA's. A style a line works on comes first."""
    for barcode, style, line, qty in (
        ("3000000051", "BALLET 3/4 SLEEVE TOP COTTON", "ASTIN", 7),
        ("3000000052", "MAUI V CHUNKY COTTON", "SELMA", 7),
        ("3000000053", "MAUI  V CHUNKY COTTON ", "SELMA", 3),  # the same style, written loosely
    ):
        make_product(barcode, qty=qty, so_number="SO-260821-0073428", style=style, line=None,
                     kanban_line=line)  # fmt: skip
        due(barcode, DAY)
    set_progress("3000000052", "KNIT", started=4, finished=0)
    with Session(get_engine()) as session:
        row = client_orders(session, DAY)["rows"][0]
    assert row["client"] == "SO 73428" and row["sos"] == 1
    assert [
        (i["so"], i["style"], i["qty"], [x["path"] for x in i["lines"]], stages(i))
        for i in row["items"]
    ] == [
        ("SO 73428", "MAUI V CHUNKY COTTON", 10, [["SELMA"]],
         [("Sedang rajut", 4), ("Belum mulai", 6)]),
        ("SO 73428", "BALLET 3/4 SLEEVE TOP COTTON", 7, [["ASTIN"]], [("Belum mulai", 7)]),
    ]  # fmt: skip


def test_received_never_passes_the_job_s_qty(client: TestClient) -> None:
    job("3000000011", DAY, 2, received=3, so_number="74300")
    with Session(get_engine()) as session:
        row = client_orders(session, DAY)["rows"][0]
    assert (row["qty"], row["received"], row["pct"], row["done"]) == (2, 2, 1, True)


def test_the_tv_reads_it_with_a_read_key(client: TestClient) -> None:
    assert client.get("/api/v1/report/line-display").status_code == 401
    res = client.get("/api/v1/report/line-display", headers=reader())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["hourly"]["today"] is True
    assert {"by_hour", "hour_targets"} <= set(body["hourly"]["lines"][0])
    assert body["clients"]["rows"] == []
    assert body["lines"] is None and body["line_choices"][0] == "VERA"
    # The TV's lines travel as `line`, repeated.
    res = client.get(
        "/api/v1/report/line-display", params=[("line", "IMA"), ("line", "VERA")], headers=reader()
    )
    assert res.json()["lines"] == ["VERA", "IMA"]  # in Kapasitas line's order
    assert [x["line"] for x in res.json()["hourly"]["lines"]] == ["VERA", "IMA"]


def test_the_deadlines_above_the_board_are_settings(client: TestClient) -> None:
    """The user, 2026-12-23: Target tutup box 15.00 and Target DHL/shipment 16.30 on top of
    Output per line; an admin changes them on Pengaturan."""
    body = client.get("/api/v1/report/line-display", headers=reader()).json()
    assert (body["box_close_at"], body["shipment_at"]) == ("15:00", "16:30")
    admin = login(client)
    res = admin.patch(
        "/api/admin/settings", json={"box_close_at": "14:30", "shipment_at": "17:00"}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    body = client.get("/api/v1/report/line-display", headers=reader()).json()
    assert (body["box_close_at"], body["shipment_at"]) == ("14:30", "17:00")
    for bad in ({"box_close_at": "15.00"}, {"shipment_at": "25:00"}):
        assert admin.patch("/api/admin/settings", json=bad, headers=CSRF).status_code == 422


def test_a_tv_shows_only_its_lines(gudang: TestClient) -> None:
    """The user, 2026-12-23: Pengaturan on Layar TV sets which lines this TV shows, and the cards
    and the board count those lines only."""
    put_cells(gudang, DAY, "VERA", **VERA)
    receive(gudang, 3, wita(DAY, 9, 10))
    receive(gudang, 4, wita(DAY, 9, 20), kanban_line="IMA")
    receive(gudang, 2, wita(DAY, 9, 30), kanban_line="VERA - SRI")  # a tandem: 1 each
    now = wita(DAY, 10, 30)
    with Session(get_engine()) as session:
        every = line_display(session, now)
        tv = line_display(session, now, ["sri", " vera ", "BALI"])  # BALI: no line of the sheet
        choices = every["line_choices"]
        assert line_display(session, now, ["BALI"])["lines"] is None  # nothing known: every line
        assert line_display(session, now, choices)["lines"] is None  # all of them: every line
    assert tv["lines"] == ["VERA", "SRI"] and tv["line_choices"] == choices
    assert every["lines"] is None and len(every["hourly"]["lines"]) == len(choices)
    assert [x["line"] for x in tv["hourly"]["lines"]] == ["VERA", "SRI"]
    assert (every["hourly"]["received"], tv["hourly"]["received"]) == (9, 5)  # not IMA's 4
    assert [hour(tv["hourly"], 9)["actual"], hour(every["hourly"], 9)["actual"]] == [5, 9]
    assert tv["hourly"]["no_capacity"] == [{"line": "SRI", "received": 1}]
    assert tv["hourly"]["target_day"] == every["hourly"]["target_day"]  # VERA's, the one filled


def test_a_tv_s_orders_are_the_jobs_of_its_lines(client: TestClient, st: Stations) -> None:
    """A job is on a line's TV when one of its lines is that line: a kanban text as the lines of
    Kapasitas line it stands for, a job another line took on both lines' TVs, no line on none."""
    for barcode, line, so in (
        ("3000000061", "ASTIN (1 LINE)", "74701"),
        ("3000000062", "ASTIN - RUPI", "74702"),
        ("3000000063", "IMA", "74703"),
        ("3000000064", None, "74704"),
        ("3000000065", "IMA", "74705"),
    ):
        make_product(barcode, qty=2, so_number=so, channel="Wholesale", account="WH0", line=None,
                     kanban_line=line)  # fmt: skip
        due(barcode, DAY)
    scan(client, st["RAJUT"], "3000000065", "MULAI", at=t(0), qty=2, extra={"other_line_ok": True})

    def clients(lines: list[str] | None) -> list[str]:
        with Session(get_engine()) as session:
            return sorted(r["client"] for r in client_orders(session, DAY, lines)["rows"])

    assert clients(None) == [f"SO 7470{n}" for n in range(1, 6)]
    assert clients(["ASTIN"]) == ["SO 74701", "SO 74702"]
    assert clients(["RUPI"]) == ["SO 74702"]
    assert clients(["IMA"]) == ["SO 74703", "SO 74705"]
    assert clients(["PARWATI"]) == ["SO 74705"]  # PARWATI took it from IMA
    with Session(get_engine()) as session:
        total = client_orders(session, DAY, ["IMA"])["total"]
    assert (total["clients"], total["qty"]) == (2, 4)


def test_the_queue_per_process_of_the_tv_s_lines(client: TestClient) -> None:
    """Antrean per proses on Layar TV (the user, 2026-12-24): Dashboard line's card over the lines
    the TV shows. A job counts on the lines its kanban line stands for, a tandem once on both, one
    without a line on none; the bottleneck is that of those jobs."""
    queues()  # PARWATI: KNIT 6 not started, LINKING 5, ST5 9; Q-QC, no line: QC 4
    make_product("Q-IMA", qty=7, line=None, kanban_line="IMA (1 LINE)")
    set_progress("Q-IMA", "LINKING", finished=6)  # 1 not started, 6 wait for finishing
    make_product("Q-TANDEM", qty=3, line=None, kanban_line="IMA - PARWATI")
    set_progress("Q-TANDEM", "KNIT", finished=3)  # 3 wait for linking, on both lines
    every = client.get("/api/v1/wip", headers=reader()).json()["processes"]
    assert client.get("/api/v1/report/line-display", headers=reader()).json()["queue"] == every

    def waiting(lines: list[str]) -> tuple[dict[str, int], str | None]:
        with Session(get_engine()) as session:
            procs = line_display(session, now_utc(), lines)["queue"]
        return (
            {p["process_code"]: p["waiting_qty"] for p in procs if p["waiting_qty"]},
            next((p["process_code"] for p in procs if p["is_bottleneck"]), None),
        )

    assert waiting(["IMA"]) == ({"KNIT": 1, "LINKING": 3, "FIN": 6}, "FIN")
    assert waiting(["PARWATI"]) == ({"KNIT": 6, "LINKING": 8, "ST5": 9}, "LINKING")
    both = ({"KNIT": 7, "LINKING": 8, "FIN": 6, "ST5": 9}, "LINKING")
    assert waiting(["IMA", "PARWATI"]) == both
    assert waiting(["VERA"]) == ({}, None)


def test_line_codes_of() -> None:
    sheet = {"VERA", "IMA", "PARWATI", "ASTIN", "RUPI"}
    assert line_codes_of("ASTIN (1 LINE)", sheet) == ["ASTIN"]
    assert line_codes_of("ASTIN - RUPI", sheet) == ["ASTIN", "RUPI"]
    assert line_codes_of("bali", sheet) == ["BALI"]  # a line outside the list, as written


def test_on_lines() -> None:
    sheet = {"VERA", "IMA", "PARWATI", "ASTIN", "RUPI"}
    assert on_lines(("ASTIN (1 LINE)",), {"ASTIN"}, sheet)
    assert on_lines(("ASTIN - RUPI",), {"RUPI"}, sheet)
    assert on_lines(("RUPIASIH",), {"RUPI"}, sheet)
    assert on_lines(("IMA", "PARWATI"), {"PARWATI"}, sheet)
    assert not on_lines(("BALI",), {"VERA"}, sheet)
    assert not on_lines((), {"VERA"}, sheet)
