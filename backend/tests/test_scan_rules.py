"""Scan rules (spec §7): sequence, duplicates, routes per product type, rejections."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import auth, make_operator, make_product, pair_all, scan

SWEATER = "1000000001"
SWATCH = "2000000001"
BASE = datetime(2026, 12, 7, 1, 0, tzinfo=UTC)  # 09:00 WITA

Stations = dict[str, tuple[int, str]]


def t(minutes: float) -> datetime:
    return BASE + timedelta(minutes=minutes)


@pytest.fixture
def st() -> Stations:
    make_operator("1001", "Operator Satu")
    make_product(SWEATER, "SWEATER")
    make_product(SWATCH, "SWATCH", style="AMELIA ROLLNECK CARDI CHUNKY")
    return pair_all()


def status_of(barcode: str) -> Any:
    with get_engine().connect() as conn:
        return conn.execute(
            sa.text("SELECT * FROM product_status WHERE barcode = :b"), {"b": barcode}
        ).one_or_none()


def events(barcode: str) -> list[Any]:
    with get_engine().connect() as conn:
        return list(
            conn.execute(
                sa.text("SELECT * FROM scan_events WHERE barcode = :b ORDER BY received_at"),
                {"b": barcode},
            ).all()
        )


def set_sequence_mode(mode: str) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE settings SET value = to_jsonb(CAST(:m AS text)) WHERE key = :k"),
            {"m": mode, "k": "sequence_mode"},
        )


def rejected(res: dict[str, Any], code: str, reason: str | None = None) -> None:
    assert res["result"] == "REJECTED", res
    assert res["reason_code"] == code, res
    if reason is not None:
        assert res["reason"] == reason


def test_first_knit_mulai_is_accepted(client: TestClient, st: Stations) -> None:
    res = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    assert res["result"] == "OK"
    assert res["reason_code"] is None
    assert res["warnings"] == []
    assert res["action"] == "MULAI"
    assert res["process"] == {"code": "KNIT", "label": "KNIT"}
    product = res["product"]
    assert product["style"] == "MERRY CREW CHUNKY"
    assert product["current_process"] == "KNIT"
    assert product["current_label"] == "KNIT"
    assert product["current_action"] == "MULAI"


def test_selesai_after_mulai(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    res = scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(30))
    assert res["result"] == "OK"
    assert res["product"]["current_action"] == "SELESAI"


def test_selesai_without_mulai_is_fine(client: TestClient, st: Stations) -> None:
    assert scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0))["warnings"] == []
    res = scan(client, st["LINKING"], SWEATER, "SELESAI", at=t(10))
    assert res["result"] == "OK"
    assert res["warnings"] == []
    assert res["product"]["current_process"] == "LINKING"


def test_mulai_twice_is_already_started(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    res = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0.1))  # 6 s later: past debounce
    rejected(res, "ALREADY_STARTED", "Sudah MULAI di KNIT")


def test_selesai_twice_is_already_done(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0))
    res = scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0.1))
    rejected(res, "ALREADY_DONE", "Sudah SELESAI di KNIT")


def test_mulai_after_selesai_is_already_done(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0))
    rejected(scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(1)), "ALREADY_DONE")


def test_backward_scan_is_rejected(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0))
    scan(client, st["LINKING"], SWEATER, "SELESAI", at=t(10))
    res = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(20))
    rejected(res, "BACKWARD", "Urutan salah: produk sudah di LINKING")
    assert status_of(SWEATER).current_process == "LINKING"


def test_skipping_steps_is_accepted_with_a_warning(client: TestClient, st: Stations) -> None:
    res = scan(client, st["FINISHING"], SWEATER, "SELESAI", at=t(0))
    assert res["result"] == "OK"
    assert res["warnings"] == [
        {"code": "SKIPPED_STEPS", "message": "Tahap terlewat: KNIT, LINKING"}
    ]
    assert status_of(SWEATER).current_process == "FIN"
    assert events(SWEATER)[0].warnings == ["SKIPPED_STEPS"]


def test_unfinished_step_counts_as_skipped(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    res = scan(client, st["LINKING"], SWEATER, "SELESAI", at=t(10))
    assert res["result"] == "OK"
    assert res["warnings"] == [{"code": "SKIPPED_STEPS", "message": "Tahap terlewat: KNIT"}]


def test_strict_mode_rejects_skipping(client: TestClient, st: Stations) -> None:
    set_sequence_mode("strict")
    res = scan(client, st["FINISHING"], SWEATER, "SELESAI", at=t(0))
    rejected(res, "PREVIOUS_NOT_DONE", "Urutan salah: KNIT belum selesai")
    assert status_of(SWEATER) is None


def test_optional_step_can_be_skipped(client: TestClient, st: Stations) -> None:
    for i, name in enumerate(["RAJUT", "LINKING", "FINISHING"]):
        scan(client, st[name], SWEATER, "SELESAI", at=t(i))
    res = scan(client, st["QC"], SWEATER, "SELESAI", at=t(10))
    assert res["result"] == "OK"
    assert res["warnings"] == []


def test_swatch_starts_at_knit_without_header_steps(client: TestClient, st: Stations) -> None:
    res = scan(client, st["SWOTCH"], SWATCH, "MULAI", at=t(0))
    assert res["result"] == "OK"
    assert res["warnings"] == []
    assert res["process"] == {"code": "KNIT", "label": "Knit"}


def test_process_not_in_route_is_rejected(client: TestClient, st: Stations) -> None:
    res = scan(client, st["LINKING"], SWATCH, "SELESAI", at=t(0))
    rejected(res, "NOT_IN_ROUTE", "LINKING tidak ada di alur SWATCH")
    assert res["product"]["style"] == "AMELIA ROLLNECK CARDI CHUNKY"


def test_label_depends_on_product_type(client: TestClient, st: Stations) -> None:
    scan(client, st["SWOTCH"], SWATCH, "SELESAI", at=t(0))
    res = scan(client, st["FINISHING"], SWATCH, "SELESAI", at=t(10))
    assert res["process"] == {"code": "FIN", "label": "Attach Header"}
    assert res["product"]["current_label"] == "Attach Header"


def test_unknown_barcode_is_rejected_and_logged(client: TestClient, st: Stations) -> None:
    res = scan(client, st["RAJUT"], "9999999999", "SELESAI", at=t(0))
    rejected(res, "UNKNOWN_BARCODE", "Barcode tidak terdaftar")
    assert res["product"] is None
    rows = events("9999999999")
    assert len(rows) == 1
    assert rows[0].status == "REJECTED"
    assert rows[0].reject_reason == "UNKNOWN_BARCODE"


def test_upc_barcode_gets_a_hint(client: TestClient, st: Stations) -> None:
    make_product("3000000001", upc="8108791480909")
    res = scan(client, st["RAJUT"], "8108791480909", "SELESAI", at=t(0))
    rejected(res, "UPC_NOT_ALLOWED", "Ini barcode UPC — scan barcode produksi")


@pytest.mark.parametrize("barcode", ["12345678901234567890", "AB", "1234 5678"])
def test_invalid_format_is_rejected(client: TestClient, st: Stations, barcode: str) -> None:
    rejected(scan(client, st["RAJUT"], barcode, "SELESAI", at=t(0)), "INVALID_FORMAT")


def test_last_step_selesai_marks_done(client: TestClient, st: Stations) -> None:
    names = ["RAJUT", "LINKING", "FINISHING", "QC", "QC FINAL"]
    for i, name in enumerate(names):
        assert scan(client, st[name], SWEATER, "SELESAI", at=t(i))["warnings"] == []
    assert status_of(SWEATER).done_at is None
    res = scan(client, st["ST5"], SWEATER, "SELESAI", at=t(10))
    assert res["result"] == "OK"
    assert res["product"]["current_label"] == "ST5"
    assert status_of(SWEATER).done_at == t(10)


def test_every_scan_is_logged(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(1))  # ALREADY_STARTED
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(2))
    scan(client, st["LINKING"], SWATCH, "SELESAI", at=t(3))  # NOT_IN_ROUTE
    scan(client, st["LINKING"], SWEATER, "SELESAI", at=t(4))
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(5))  # ALREADY_DONE
    with get_engine().connect() as conn:
        rows = conn.execute(sa.text("SELECT status, count(*) FROM scan_events GROUP BY 1"))
        counts = dict(rows.tuples().all())
    assert counts == {"ACCEPTED": 3, "REJECTED": 3}


def test_operator_is_recorded(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0), badge="1001")
    row = events(SWEATER)[0]
    assert row.operator_id is not None
    assert row.operator_badge == "1001"


def test_unknown_operator_is_only_a_warning(client: TestClient, st: Stations) -> None:
    res = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0), badge="9999")
    assert res["result"] == "OK"
    assert res["warnings"] == [{"code": "UNKNOWN_OPERATOR", "message": "NIK 9999 tidak dikenal"}]
    row = events(SWEATER)[0]
    assert row.operator_id is None
    assert row.operator_badge == "9999"


def test_station_must_match_its_token(client: TestClient, st: Stations) -> None:
    _, token = st["RAJUT"]
    other, _ = st["LINKING"]
    res = client.post(
        "/api/scans",
        json={
            "scan_id": "00000000-0000-4000-8000-000000000001",
            "barcode": SWEATER,
            "station_id": other,
            "action": "MULAI",
            "scanned_at": t(0).isoformat(),
        },
        headers=auth(token),
    )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "station_mismatch"


def test_event_keeps_a_qty_snapshot(client: TestClient, st: Stations) -> None:
    make_product("1000000007", qty=7)
    scan(client, st["RAJUT"], "1000000007", "SELESAI", at=t(0))
    assert events("1000000007")[0].qty == 7
