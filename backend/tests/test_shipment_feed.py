"""Shipment hari ini from the Google Sheet's ST5 Live Feed (app/shipment_feed.py): parsed and
checked, kept in memory, per line and priority and per date basis."""

import re
from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import shipment_feed
from app.config import get_settings
from app.shipment_feed import FeedError, parse
from tests.factories import reader

TODAY = date(2026, 12, 18)
HEAD = (
    "LINE,STYLE,PRIORITY,SHIPMENT TARGET PCS,SETTLED · ST5 LOG / AP COMPLETE,"
    "PENDING PRODUCTION FOR SHIPMENT,SHIP DATE,DATE BASIS,REVIEW,SO,COLOR,SIZE,MASTER WIP,"
    "MASTER STATUS"
)


def feed(*rows: str) -> str:
    return "\n".join([HEAD, *rows]) + "\n"


def row(line: str, priority: str, target: int, done: int, left: int, basis: str = "T") -> str:
    return (
        f'"{line}","ANCHOR CREW","{priority}","{target}","{done}","{left}","Dec 18, 2026",'
        f'"{basis}","WIP","SO-260609-0073074","ALMOND","S/M","{left}","WIP"'
    )


def test_parse_reads_the_order_lines() -> None:
    rows = parse(
        feed(row("IMA", "CONTAINER S27", 2, 0, 2), row("RUPIASIH", "SY", 3, 1, 2, "K")), TODAY
    )
    assert [(r["line"], r["priority"], r["target"], r["done"], r["left"]) for r in rows] == [
        ("IMA", "CONTAINER S27", 2, 0, 2),
        ("RUPI", "SY", 3, 1, 2),  # the sheet's RUPIASIH is line RUPI here
    ]
    assert [r["basis"] for r in rows] == ["actual", "target"]
    assert parse(feed(), TODAY) == []  # nothing ships today


@pytest.mark.parametrize(
    ("text", "message"),
    [
        (feed(row("IMA", "SY", 3, 1, 1)), "target 3 ≠ selesai 1 + sisa 1"),
        (feed(row("IMA", "SY", 3, 1, 2).replace("Dec 18", "Dec 17")), "belum diperbarui"),
        (feed(row("IMA", "SY", 3, 1, 2).replace('"3"', '"x"')), "bukan angka"),
        ("<html></html>", "tidak ditemukan"),
    ],
)
def test_parse_refuses_what_does_not_add_up(text: str, message: str) -> None:
    with pytest.raises(FeedError, match=re.escape(message)):
        parse(text, TODAY)


@pytest.fixture
def sheet(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, Any]]:
    """A configured sheet whose next read is `state["text"]` (or raises `state["error"]`)."""
    state: dict[str, Any] = {"text": feed(), "reads": 0}

    def download(_url: str) -> str:
        state["reads"] += 1
        if state.get("error"):
            raise FeedError(state["error"])
        return str(state["text"])

    monkeypatch.setattr(get_settings(), "shipment_sheet_id", "sheet-id")
    monkeypatch.setattr(shipment_feed, "_download", download)
    monkeypatch.setattr(shipment_feed, "today_local", lambda: TODAY)
    shipment_feed.reset_for_tests()
    yield state
    shipment_feed.reset_for_tests()


def get(client: TestClient, **params: str) -> Any:
    res = client.get("/api/v1/report/shipment-today", params=params, headers=reader())
    assert res.status_code == 200, res.text
    return res.json()


def test_not_configured(client: TestClient) -> None:
    body = get(client)
    assert body["configured"] is False and body["rows"] == [] and body["read_at"] is None


def test_today_per_line_priority_and_basis(client: TestClient, sheet: dict[str, Any]) -> None:
    sheet["text"] = feed(
        row("PARWATI", "CONTAINER S27", 2, 0, 2),
        row("PARWATI", "CONTAINER S27", 3, 3, 0),
        row("PARWATI", "ASAP-SAMPLE", 1, 0, 1, "K"),
        row("DEV", "SY", 4, 1, 3),
    )
    body = get(client)
    assert body["configured"] and body["error"] is None and body["read_at"]
    labels = [p["label"] for p in body["priorities"]]
    assert labels == [
        "1 · Asap Sample",
        "2 · SY",
        "3 · Asap",
        "4 · Preproduce",
        "5 · Pre-container S27",
    ]
    lines = {x["line"]: x for x in body["lines"]}
    # Kapasitas line's lines in their order, every one even without a piece today.
    assert [x["line"] for x in body["lines"]][:2] == ["VERA", "IMA"]
    assert lines["VERA"]["total"] == {"target": 0, "done": 0, "left": 0}
    assert lines["PARWATI"]["cells"][4] == {"target": 5, "done": 3, "left": 2}
    assert lines["PARWATI"]["cells"][0] == {"target": 1, "done": 0, "left": 1}
    assert lines["PARWATI"]["total"] == {"target": 6, "done": 3, "left": 3}
    assert body["total"]["total"] == {"target": 10, "done": 4, "left": 6}
    bases = {b["key"]: b for b in body["bases"]}
    assert (bases["actual"]["target"], bases["target"]["target"]) == (9, 1)
    assert body["rows"][0]["priority"] == "5 · Pre-container S27"
    # One line: its row alone.
    assert [x["line"] for x in get(client, line="DEV")["lines"]] == ["DEV"]


def test_a_bad_read_keeps_the_last_good_one(client: TestClient, sheet: dict[str, Any]) -> None:
    sheet["text"] = feed(row("DEV", "SY", 4, 1, 3))
    assert get(client)["total"]["total"]["target"] == 4
    assert sheet["reads"] == 1  # read once, then served from memory
    sheet["error"] = "Google Sheet tidak bisa dihubungi"
    assert shipment_feed.refresh() is True
    body = get(client)
    assert body["error"] == "Google Sheet tidak bisa dihubungi"
    assert body["total"]["total"]["target"] == 4
    sheet["error"] = None
    sheet["text"] = feed(row("DEV", "SY", 5, 5, 0))
    assert shipment_feed.refresh() is True
    assert shipment_feed.refresh() is False  # the same read again: nothing changed
    body = get(client)
    assert body["error"] is None and body["total"]["total"] == {"target": 5, "done": 5, "left": 0}
