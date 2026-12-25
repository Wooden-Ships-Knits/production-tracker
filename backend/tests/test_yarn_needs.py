"""Which yarn a kanban item needs (app/yarn_needs.py): from its kanban row's BOM columns, else from
Salesforce's BOM of its SKU."""

from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app import yarn_needs
from app.config import get_settings
from app.db import get_engine
from app.models import Product


def product(qty: int = 2, sku: str | None = "SKU1", **cells: str) -> Product:
    titles = {title.replace("_", " "): value for title, value in cells.items()}
    return Product(barcode="1", product_type="SWEATER", qty=qty, sku=sku, kanban_cells=titles)


@pytest.fixture
def salesforce(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, Any]]:
    """A Salesforce copy that answers `rows` (or fails with `error`), and how often it was read."""
    state: dict[str, Any] = {"rows": [], "error": None, "reads": 0}

    def read(skus: list[str]) -> dict[str, list[dict[str, Any]]]:
        state["reads"] += 1
        if state["error"]:
            raise state["error"]
        return {sku: list(state["rows"]) for sku in skus}

    monkeypatch.setattr(get_settings(), "salesforce_database_url", "postgresql://x")
    monkeypatch.setattr(yarn_needs, "_read", read)
    yarn_needs.forget()
    yield state
    yarn_needs.forget()


@pytest.mark.parametrize(
    ("name", "total"),
    [
        ("PRODUCT: BOM{} GAVE/EXTRA", "BOM{}TTL"),
        ("PRODUCT: BOM{}", "BOM{}LINETTL"),
        ("BOM {}", "BOM {} TOTAL"),
    ],
)
def test_the_kanban_rows_own_columns(name: str, total: str) -> None:
    cells = {
        "QTY": "2",
        name.format(2): "YST  red",
        total.format(2): "0,1",
        name.format(1): "yca navy",
        total.format(1): "0.2455",
        name.format(3): "YCA NAVY",
        total.format(3): "0.1",
        name.format(4): "XBP BUTTON",
        total.format(4): "10",
        name.format(5): "#N/A",
        name.format(6): "0",
    }
    needs = yarn_needs.needs_of(product(2, "SKU1", **cells))
    assert needs.yarns == {"YCA NAVY": 346, "YST RED": 100}  # two slots of one yarn added up
    assert list(needs.yarns) == ["YCA NAVY", "YST RED"]
    assert needs.others == [{"name": "XBP BUTTON", "qty": 10.0}]
    assert (needs.source, needs.problem) == ("KANBAN", None)


def test_a_qty_changed_since_takes_its_share() -> None:
    needs = yarn_needs.needs_of(product(qty=3, QTY="2", BOM1="YCA NAVY", BOM1TTL="0.4"))
    assert needs.yarns == {"YCA NAVY": 600}


def test_a_yarn_without_its_qty_is_named_not_guessed() -> None:
    needs = yarn_needs.needs_of(product(QTY="2", BOM1="YCA NAVY", BOM2="YST RED", BOM2TTL="0.1"))
    assert needs.yarns == {"YCA NAVY": None, "YST RED": 100}
    assert needs.problem == "Ada benang tanpa jumlah di daftar bahan"


def test_a_list_without_yarn_says_so() -> None:
    needs = yarn_needs.needs_of(product(QTY="2", BOM1="ZIP 20CM", BOM1TTL="2"))
    assert (needs.yarns, needs.source) == ({}, "KANBAN")
    assert needs.problem == "Daftar bahan barang ini tidak berisi benang"


def test_salesforce_gives_one_garments_yarn(salesforce: dict[str, Any]) -> None:
    salesforce["rows"] = [
        {"id": "new", "bom1__c": None},  # the newest product of this SKU has no BOM
        {"bom1__c": "YCA NAVY", "bom1qty__c": 0.2, "bom2__c": "XBP BUTTON", "bom2qty__c": 5},
        {"bom1__c": "YOLD", "bom1qty__c": 9},
    ]
    needs = yarn_needs.needs_of(product(qty=3))
    assert (needs.yarns, needs.source) == ({"YCA NAVY": 600}, "SALESFORCE")
    assert needs.others == [{"name": "XBP BUTTON", "qty": 15.0}]
    yarn_needs.needs_of(product(qty=1))
    assert salesforce["reads"] == 1  # kept for the next item of the SKU
    # The kanban's own columns come first, without a read.
    assert yarn_needs.needs_of(product(sku="SKU2", BOM1="YCA X", BOM1TTL="1")).source == "KANBAN"
    assert salesforce["reads"] == 1


def test_why_there_is_no_list(salesforce: dict[str, Any]) -> None:
    assert (
        yarn_needs.needs_of(product()).problem == "SKU SKU1 belum punya daftar benang di Salesforce"
    )
    assert yarn_needs.needs_of(product(sku=None)).problem == "Barang ini belum punya SKU di kanban"
    salesforce["error"] = psycopg.OperationalError("password=secret")
    for _ in range(2):
        needs = yarn_needs.needs_of(product(sku="SKU3"))
        assert (needs.source, needs.problem) == (None, yarn_needs.UNREADABLE)
    assert salesforce["reads"] == 2  # after a failure the next scan does not wait again


def test_a_page_of_items_is_one_read(salesforce: dict[str, Any]) -> None:
    salesforce["rows"] = [{"bom1__c": "YCA NAVY", "bom1qty__c": 0.2}]
    page = [
        product(),
        product(sku="SKU2"),
        product(sku=None),
        product(sku="SKU3", BOM1="YCA X", BOM1TTL="1"),  # its kanban has the list
    ]
    yarn_needs.read_ahead(page)
    assert [list(yarn_needs.needs_of(p).yarns) for p in page] == [
        ["YCA NAVY"],
        ["YCA NAVY"],
        [],
        ["YCA X"],
    ]
    yarn_needs.read_ahead(page)
    assert salesforce["reads"] == 1
    # Salesforce down: one wait for the whole page, not one per item.
    salesforce["error"] = psycopg.OperationalError("password=secret")
    more = [product(sku=f"NEW{n}") for n in range(5)]
    yarn_needs.read_ahead(more)
    yarn_needs.read_ahead(more)
    assert {yarn_needs.needs_of(p).problem for p in more} == {yarn_needs.UNREADABLE}
    assert salesforce["reads"] == 2


def test_the_query_reads_the_copy(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """The real SQL, on tables shaped like web-apps' copy (made in the test database)."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "CREATE SCHEMA salesforce;"
                " CREATE TABLE salesforce.product (id text, sku__c text, createddate timestamptz,"
                " _deleted_at timestamptz);"
                " CREATE TABLE salesforce.product_detail (kugo2p__referenceproduct__c text,"
                " bom1__c text, bom1qty__c numeric, _deleted_at timestamptz);"
                " INSERT INTO salesforce.product VALUES ('a', ' SKU1', '2026-01-01', NULL),"
                " ('b', 'SKU1', '2026-05-01', NULL), ('c', 'SKU1', '2026-09-01', now());"
                " INSERT INTO salesforce.product_detail VALUES ('a', 'YOLD', 1, NULL),"
                " ('b', 'YCA NAVY', 0.215, NULL), ('b', 'YGONE', 1, now()), ('c', 'YGONE', 1, NULL)"
            )
        )
    try:
        address = get_engine().url.render_as_string(hide_password=False)
        monkeypatch.setattr(get_settings(), "salesforce_database_url", address)
        yarn_needs.forget()
        page = [product(qty=2), product(sku="NONE")]
        yarn_needs.read_ahead(page)
        assert [yarn_needs.needs_of(p).yarns for p in page] == [{"YCA NAVY": 430}, {}]
    finally:
        yarn_needs.forget()
        with get_engine().begin() as conn:
            conn.execute(sa.text("DROP SCHEMA salesforce CASCADE"))
