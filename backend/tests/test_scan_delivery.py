"""Delivery guarantees: retries are idempotent, scans of one product are serialized,
double scans are debounced, and offline scans that arrive late are kept without
moving the product backwards."""

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any

import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine, session_factory
from app.models import Station
from app.scans import process_scan
from app.schemas import ScanRequest
from tests.factories import SWEATER, Stations, make_product, scan, t


def count_events(barcode: str | None = None) -> int:
    with get_engine().connect() as conn:
        if barcode is None:
            return int(conn.scalar(sa.text("SELECT count(*) FROM scan_events")) or 0)
        n = conn.scalar(
            sa.text("SELECT count(*) FROM scan_events WHERE barcode = :b"), {"b": barcode}
        )
        return int(n or 0)


def current(barcode: str) -> tuple[str, str]:
    with get_engine().connect() as conn:
        row = conn.execute(
            sa.text(
                "SELECT current_process, current_action FROM product_status WHERE barcode = :b"
            ),
            {"b": barcode},
        ).one()
    return row.current_process, row.current_action


def without_time(body: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in body.items() if k != "server_time"}


def run_in_parallel(requests: list[tuple[int, ScanRequest]]) -> list[dict[str, Any]]:
    """Call the engine from several threads at the same instant, each with its own session."""
    barrier = threading.Barrier(len(requests))

    def run(item: tuple[int, ScanRequest]) -> dict[str, Any]:
        station_id, req = item
        with session_factory()() as session:
            station = session.get(Station, station_id)
            assert station is not None
            barrier.wait()
            return process_scan(session, station, req)

    with ThreadPoolExecutor(len(requests)) as pool:
        return list(pool.map(run, requests))


def request(
    station_id: int, barcode: str, action: str, at: datetime, scan_id: uuid.UUID | None = None
) -> ScanRequest:
    return ScanRequest(
        scan_id=scan_id or uuid.uuid4(),
        barcode=barcode,
        station_id=station_id,
        action=action,  # type: ignore[arg-type]
        scanned_at=at,
        operator_badge="1001",
    )


def test_same_scan_id_twice_returns_the_same_answer(client: TestClient, st: Stations) -> None:
    scan_id = uuid.uuid4()
    first = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0), scan_id=scan_id)
    again = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0), scan_id=scan_id)
    assert without_time(again) == without_time(first)
    assert first["result"] == "OK"
    assert count_events() == 1


def test_same_scan_id_from_five_threads_is_recorded_once(st: Stations) -> None:
    station_id, _ = st["RAJUT"]
    scan_id = uuid.uuid4()
    results = run_in_parallel(
        [(station_id, request(station_id, SWEATER, "MULAI", t(0), scan_id))] * 5
    )
    assert {r["result"] for r in results} == {"OK"}
    assert count_events() == 1


def test_two_knit_stations_at_once_only_one_starts(st: Stations) -> None:
    rajut, _ = st["RAJUT"]
    swotch, _ = st["SWOTCH"]
    results = run_in_parallel(
        [
            (rajut, request(rajut, SWEATER, "MULAI", t(0))),
            (swotch, request(swotch, SWEATER, "MULAI", t(0))),
        ]
    )
    assert sorted(r["reason_code"] or "OK" for r in results) == ["ALREADY_STARTED", "OK"]
    assert count_events() == 2


def test_double_scan_within_five_seconds_is_debounced(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0))
    res = scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0) + timedelta(seconds=3))
    assert res["result"] == "REJECTED"
    assert res["reason_code"] == "DEBOUNCED"
    assert res["reason"] == "Scan ganda diabaikan"


def test_offline_scan_arriving_late_keeps_the_newer_position(
    client: TestClient, st: Stations
) -> None:
    # LINKING (online) starts the product at 09:01 ...
    scan(client, st["LINKING"], SWEATER, "MULAI", at=t(1))
    # ... while RAJUT, offline since 09:00, delivers its KNIT SELESAI afterwards.
    res = scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(0))
    assert res["result"] == "OK"
    assert [w["code"] for w in res["warnings"]] == ["LATE"]
    assert current(SWEATER) == ("LINKING", "MULAI")


def test_late_mulai_on_the_same_step_is_kept(client: TestClient, st: Stations) -> None:
    scan(client, st["RAJUT"], SWEATER, "SELESAI", at=t(5))
    res = scan(client, st["SWOTCH"], SWEATER, "MULAI", at=t(0))
    assert res["result"] == "OK"
    assert [w["code"] for w in res["warnings"]] == ["LATE"]
    assert current(SWEATER) == ("KNIT", "SELESAI")


def test_offline_burst_sent_twice_has_no_duplicates(client: TestClient, st: Stations) -> None:
    barcodes = [f"10000001{i:02d}" for i in range(20)]
    for code in barcodes:
        make_product(code)
    ids = [uuid.uuid4() for _ in barcodes]
    first = [
        scan(client, st["RAJUT"], code, "SELESAI", at=t(i), scan_id=sid)
        for i, (code, sid) in enumerate(zip(barcodes, ids, strict=True))
    ]
    again = [
        scan(client, st["RAJUT"], code, "SELESAI", at=t(i), scan_id=sid)
        for i, (code, sid) in enumerate(zip(barcodes, ids, strict=True))
    ]
    assert [without_time(a) for a in again] == [without_time(f) for f in first]
    assert all(f["result"] == "OK" for f in first)
    assert count_events() == 20
