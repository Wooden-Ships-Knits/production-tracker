"""FCL / AIR and STOCK? on /st5 (the user, 2026-12-22): the product brief and the receipts list
carry the kanban's STOCK? cell and how the SO ships, from Salesforce's Est. Shipment
(app/sf_shipping.py)."""

from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app import sf_shipping
from app.clock import now_utc
from app.config import get_settings
from tests.factories import (
    Stations,
    auth,
    make_operator,
    make_product,
    pair_all,
    reader,
    scan,
    set_progress,
)

WH, SY, BLANK = "2000000001", "2000000002", "2000000003"


@pytest.fixture(autouse=True)
def memory() -> Iterator[None]:
    sf_shipping.reset_for_tests()
    yield
    sf_shipping.reset_for_tests()


@pytest.fixture
def st() -> Stations:
    make_operator("1001", "Operator Satu")
    # The kanban writes the SO as 74124 or as Salesforce does: both are one order.
    make_product(
        WH, qty=4, so_number="74124", channel="Wholesale", account="WH0", note=" ASAP URGENT "
    )
    make_product(SY, qty=2, so_number="#74124", channel="SY", account="SY", note="PRE PRODUCE")
    make_product(BLANK, qty=2, so_number="SO-261119-0074200", channel="Wholesale", account="WH0")
    return pair_all()


def product(client: TestClient, st: Stations, barcode: str) -> dict[str, Any]:
    res = client.get(f"/api/station/products/{barcode}", headers=auth(st["ST5"][1]))
    assert res.status_code == 200, res.text
    brief: dict[str, Any] = res.json()["product"]
    return brief


def test_mode_reads_the_est_shipment_like_the_wholesale_dashboard() -> None:
    assert sf_shipping.mode_of("01-05 FCL") == "FCL"
    assert sf_shipping.mode_of("02-01 air") == "AIR"
    assert sf_shipping.mode_of("01-05 FCL AIR") == "FCL"  # FCL first, as SHIPPING_SQL
    assert sf_shipping.mode_of("11-01") is None
    assert sf_shipping.mode_of(None) is None


def test_a_job_gets_its_so_by_key_and_never_for_sy() -> None:
    sf_shipping.set_for_tests({"74124": "01-05 FCL"})
    assert sf_shipping.of("SO-261119-0074124", "Wholesale") == {
        "shipping": "FCL",
        "est_shipment": "01-05 FCL",
    }
    assert sf_shipping.of("74124", None) == {"shipping": "FCL", "est_shipment": "01-05 FCL"}
    # A Shopify order number may end in the same digits: SY is never Salesforce's.
    assert sf_shipping.of("#74124", "SY") == sf_shipping.NONE
    assert sf_shipping.of("SO-261119-0074200", "Wholesale") == sf_shipping.NONE
    assert sf_shipping.of(None, "Wholesale") == sf_shipping.NONE


def test_a_client_is_the_sos_ship_to_name_and_never_for_sy() -> None:
    sf_shipping.set_for_tests({}, {"74124": "Boutique A"})
    assert sf_shipping.client_of("74124", "Wholesale") == "Boutique A"
    assert sf_shipping.client_of("SO-261119-0074124", None) == "Boutique A"
    assert sf_shipping.client_of("#74124", "SY") is None
    assert sf_shipping.client_of("74200", "Wholesale") is None
    assert sf_shipping.client_of(None, "Wholesale") is None


def test_brief_and_receipts_carry_stock_and_shipping(client: TestClient, st: Stations) -> None:
    sf_shipping.set_for_tests({"74124": "01-05 FCL", "74200": "Fall 27 booking"})
    brief = product(client, st, WH)
    assert (brief["stock"], brief["shipping"], brief["est_shipment"]) == (
        "ASAP URGENT",
        "FCL",
        "01-05 FCL",
    )
    brief = product(client, st, SY)
    assert (brief["stock"], brief["shipping"], brief["est_shipment"]) == ("PRE PRODUCE", None, None)
    # An Est. Shipment that names no mode is still shown as Salesforce names it.
    brief = product(client, st, BLANK)
    assert (brief["stock"], brief["shipping"], brief["est_shipment"]) == (
        None,
        None,
        "Fall 27 booking",
    )

    for barcode in (WH, SY):
        scan(client, st["ST5"], barcode, "SELESAI", qty=1, at=now_utc())
    rows = client.get("/api/station/receipts", headers=auth(st["ST5"][1])).json()
    got = {r["barcode"]: (r["stock"], r["shipping"], r["est_shipment"]) for r in rows}
    assert got == {WH: ("ASAP URGENT", "FCL", "01-05 FCL"), SY: ("PRE PRODUCE", None, None)}


def test_a_failed_read_keeps_the_last_good_one(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        get_settings(), "salesforce_database_url", "postgresql://reader:secret@warehouse/shopify"
    )
    monkeypatch.setattr(
        sf_shipping,
        "_read",
        lambda: sf_shipping.Read(orders={"74124": "02-01 AIR"}, clients={"74124": "Boutique A"}),
    )
    assert sf_shipping.refresh() is True
    assert sf_shipping.refresh() is False  # the same read changes nothing

    def down() -> sf_shipping.Read:
        raise psycopg.OperationalError("connection refused for reader:secret")

    monkeypatch.setattr(sf_shipping, "_read", down)
    assert sf_shipping.refresh() is False
    assert sf_shipping.of("74124", "Wholesale")["shipping"] == "AIR"
    assert sf_shipping.client_of("SO-261119-0074124", "Wholesale") == "Boutique A"
    status = sf_shipping.status()
    assert (status["configured"], status["orders"], status["clients"]) == (True, 1, 1)
    assert status["error"] == "Salesforce tidak bisa dibaca (OperationalError)"
    assert "secret" not in str(status)


def test_not_configured_reads_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    def never() -> sf_shipping.Read:
        raise AssertionError("read without an address")

    monkeypatch.setattr(sf_shipping, "_read", never)
    assert sf_shipping.configured() is False
    assert sf_shipping.refresh() is False


def test_a_process_s_jobs_say_how_they_ship(client: TestClient, st: Stations) -> None:
    """The user, 2026-12-24: "tambahkan informasi lainnya seperti shippingnya, asap, preproduce, sy
    atau wh0 nya", in Dashboard line's list of a process."""
    sf_shipping.set_for_tests({"74124": "01-05 FCL"})
    make_product("2000000004", so_number="74300", channel="Wholesale")  # no ACCOUNT kept
    make_product("2000000005", so_number="74301")
    for barcode in (WH, SY, BLANK, "2000000004", "2000000005"):
        set_progress(barcode, "KNIT", finished=1)
    rows = client.get("/api/v1/wip/LINKING/jobs", headers=reader()).json()["rows"]
    said = {
        r["barcode"]: (r["account"], r["stock"], r["shipping"], r["est_shipment"]) for r in rows
    }
    assert said == {
        WH: ("WH0", "ASAP URGENT", "FCL", "01-05 FCL"),
        SY: ("SY", "PRE PRODUCE", None, None),  # Shopify's order, not Salesforce's
        BLANK: ("WH0", None, None, None),
        "2000000004": ("WH0", None, None, None),
        "2000000005": (None, None, None, None),
    }
