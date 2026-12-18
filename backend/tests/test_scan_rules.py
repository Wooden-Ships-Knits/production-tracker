"""Scan rules v2 (spec v2 §2-§4): process cards, quantities per process, worker lots, resume."""

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from tests.factories import SWATCH, SWEATER, Stations, auth, make_product, scan, t

WITA = ZoneInfo("Asia/Makassar")
EIGHT = "1000000008"  # a sweater bundle of 8 pieces


def wita(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=WITA)


@pytest.fixture
def eight() -> str:
    make_product(EIGHT, qty=8)
    return EIGHT


def progress(barcode: str) -> dict[str, tuple[int, int]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT process_code, started_qty, finished_qty FROM process_progress"
                " WHERE barcode = :b"
            ),
            {"b": barcode},
        ).all()
    return {r.process_code: (r.started_qty, r.finished_qty) for r in rows}


def lots(barcode: str) -> list[Any]:
    with get_engine().connect() as conn:
        return list(
            conn.execute(
                sa.text("SELECT * FROM work_lots WHERE barcode = :b ORDER BY started_at"),
                {"b": barcode},
            ).all()
        )


def rejected(res: dict[str, Any], code: str, reason: str | None = None) -> None:
    assert res["result"] == "REJECTED", res
    assert res["reason_code"] == code, res
    if reason is not None:
        assert res["reason"] == reason


def ok(res: dict[str, Any]) -> dict[str, Any]:
    assert res["result"] == "OK", res
    return res


def set_sequence_mode(mode: str) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text("UPDATE settings SET value = to_jsonb(CAST(:m AS text)) WHERE key = :k"),
            {"m": mode, "k": "sequence_mode"},
        )


def test_mulai_with_a_card_opens_a_lot(client: TestClient, st: Stations, eight: str) -> None:
    res = ok(scan(client, st["RAJUT"], eight, "MULAI", at=t(0), qty=8, card="RAJUT-BDN DPN"))
    assert res["process"] == {"code": "KNIT", "label": "KNIT", "part": "Badan depan"}
    assert res["qty"] == 8
    assert res["warnings"] == []
    assert res["product"]["status_text"] == "KNIT 0/8, 8 dikerjakan"
    assert progress(eight) == {"KNIT": (8, 0)}
    (lot,) = lots(eight)
    assert (lot.open_qty, lot.part, lot.operator_badge) == (8, "Badan depan", "1001")


def test_card_text_is_normalised(client: TestClient, st: Stations, eight: str) -> None:
    res = ok(scan(client, st["LINKING"], eight, "MULAI", at=t(0), card=" rajut - bdn dpn. "))
    assert res["process"]["code"] == "KNIT"


def test_unknown_card_is_rejected(client: TestClient, st: Stations, eight: str) -> None:
    res = scan(client, st["RAJUT"], eight, "MULAI", at=t(0), card="MESIN JAHIT")
    rejected(res, "UNKNOWN_CARD", "Kartu proses MESIN JAHIT tidak dikenal")
    assert progress(eight) == {}


def test_without_a_card_the_station_default_is_used(
    client: TestClient, st: Stations, eight: str
) -> None:
    res = ok(scan(client, st["RAJUT"], eight, "MULAI", at=t(0)))
    assert res["process"]["code"] == "KNIT"
    assert res["qty"] == 8  # default: everything not started yet


def test_every_scan_needs_a_card_even_with_a_station_default(
    client: TestClient, st: Stations, eight: str
) -> None:
    # LINKING has a default process, but the worker still has to scan the process card.
    res = scan(client, st["LINKING"], eight, "MULAI", at=t(0), card=None)
    rejected(res, "NEED_PROCESS", "Scan kartu proses dulu")
    assert res["process"] is None
    rejected(scan(client, st["ST5"], eight, "SELESAI", at=t(1), card=None), "NEED_PROCESS")


def test_selesai_needs_the_card_too(client: TestClient, st: Stations, eight: str) -> None:
    ok(scan(client, st["RAJUT"], eight, "MULAI", at=t(0), qty=5, card="RAJUT-LENGAN"))
    # The open lot no longer fills in the process: SELESAI without a card is rejected.
    rejected(scan(client, st["LINKING"], eight, "SELESAI", at=t(30), card=None), "NEED_PROCESS")
    # Finished at another table with the card scanned: the lot closes.
    res = ok(scan(client, st["LINKING"], eight, "SELESAI", at=t(31), card="RAJUT-LENGAN"))
    assert res["process"] == {"code": "KNIT", "label": "KNIT", "part": "Lengan"}
    assert res["qty"] == 5
    assert progress(eight) == {"KNIT": (5, 5)}
    (lot,) = lots(eight)
    assert lot.open_qty == 0
    assert lot.finished_at == t(31)
    assert lot.work_seconds == 31 * 60


def test_warehouse_receives_part_of_a_bundle(client: TestClient, st: Stations, eight: str) -> None:
    """8 on the kanban, 2 pieces sent: the warehouse receives 2. Receiving the same barcode
    again is held for the ST5 operator (tests/test_scan_flags.py)."""
    gudang = st["ST5"]  # the scan helper sends the GUDANG card with every scan
    rejected(scan(client, gudang, eight, "SELESAI", at=t(0), qty=9), "OVER_QTY")
    first = ok(scan(client, gudang, eight, "SELESAI", at=t(5), qty=2))
    assert first["process"]["code"] == "ST5"
    assert first["product"]["status_text"] == "ST5 2/8"
    assert progress(eight)["ST5"] == (0, 2)


def test_taking_more_than_is_left_is_rejected(client: TestClient, st: Stations, eight: str) -> None:
    ok(scan(client, st["RAJUT"], eight, "MULAI", at=t(0), qty=6))
    res = scan(client, st["SWOTCH"], eight, "MULAI", at=t(1), qty=3, badge="1001")
    rejected(res, "OVER_QTY", "Melebihi qty: 6 dari 8 sudah dimulai di KNIT, sisa 2")
    ok(scan(client, st["SWOTCH"], eight, "MULAI", at=t(2), qty=2))
    assert progress(eight)["KNIT"] == (8, 0)
    assert len(lots(eight)) == 2


def test_qty_must_be_positive(client: TestClient, st: Stations, eight: str) -> None:
    rejected(scan(client, st["RAJUT"], eight, "MULAI", at=t(0), qty=0), "BAD_QTY")


def test_skipping_steps_is_a_warning(client: TestClient, st: Stations, eight: str) -> None:
    res = ok(scan(client, st["FINISHING"], eight, "SELESAI", at=t(0), qty=4, card="FINISHING"))
    assert res["warnings"] == [
        {"code": "SKIPPED_STEPS", "message": "Tahap terlewat: KNIT, LINKING"},
        {"code": "NO_START", "message": "Tanpa MULAI: menit kerja tidak dihitung"},
    ]


def test_strict_mode_rejects_skipping(client: TestClient, st: Stations, eight: str) -> None:
    set_sequence_mode("strict")
    res = scan(client, st["FINISHING"], eight, "SELESAI", at=t(0), qty=4, card="FINISHING")
    rejected(res, "PREVIOUS_NOT_DONE", "Urutan salah: KNIT belum selesai")
    assert progress(eight) == {}


def test_only_pieces_beyond_what_passed_are_skipped(
    client: TestClient, st: Stations, eight: str
) -> None:
    ok(scan(client, st["RAJUT"], eight, "SELESAI", at=t(0), qty=4))
    first = ok(scan(client, st["LINKING"], eight, "SELESAI", at=t(1), qty=4))
    assert [w["code"] for w in first["warnings"]] == ["NO_START"]  # nothing skipped
    more = ok(scan(client, st["LINKING"], eight, "SELESAI", at=t(2), qty=2))
    assert more["warnings"][0] == {"code": "SKIPPED_STEPS", "message": "Tahap terlewat: KNIT"}


def test_optional_step_can_be_skipped(client: TestClient, st: Stations) -> None:
    for i, name in enumerate(["RAJUT", "LINKING", "FINISHING"]):
        ok(scan(client, st[name], SWEATER, "SELESAI", at=t(i)))
    done = ok(scan(client, st["QC"], SWEATER, "SELESAI", at=t(10)))
    assert [w["code"] for w in done["warnings"]] == ["NO_START"]  # EMBRO is not skipped


def test_swatch_starts_at_knit_without_header_steps(client: TestClient, st: Stations) -> None:
    res = ok(scan(client, st["RAJUT"], SWATCH, "MULAI", at=t(0), card="SWOTCH"))
    assert res["warnings"] == []
    assert res["process"] == {"code": "KNIT", "label": "Knit", "part": "Swatch"}


def test_process_not_in_route(client: TestClient, st: Stations) -> None:
    res = scan(client, st["RAJUT"], SWATCH, "SELESAI", at=t(0), card="LINKING")
    rejected(res, "NOT_IN_ROUTE", "LINKING tidak ada di alur SWATCH")


def test_label_depends_on_product_type(client: TestClient, st: Stations) -> None:
    ok(scan(client, st["SWOTCH"], SWATCH, "SELESAI", at=t(0)))
    res = ok(scan(client, st["FINISHING"], SWATCH, "SELESAI", at=t(10)))
    assert res["process"]["label"] == "Finishing"  # FIN for a sweater
    assert res["product"]["status_text"] == "Finishing 1/1"


def test_unknown_barcode_upc_and_format(client: TestClient, st: Stations) -> None:
    make_product("3000000001", upc="8108791480909")
    make_product("3000000002", upc="8108791480909")
    rejected(scan(client, st["RAJUT"], "9999999999", "SELESAI", at=t(0)), "UNKNOWN_BARCODE")
    # A UPC shared by two kanban jobs cannot say which job it is.
    rejected(scan(client, st["RAJUT"], "8108791480909", "SELESAI", at=t(1)), "UPC_AMBIGUOUS")
    rejected(
        scan(client, st["RAJUT"], "12345678901234567890", "SELESAI", at=t(2)), "INVALID_FORMAT"
    )


def test_every_scan_is_logged(client: TestClient, st: Stations, eight: str) -> None:
    ok(scan(client, st["RAJUT"], eight, "MULAI", at=t(0), qty=4))
    scan(client, st["RAJUT"], eight, "MULAI", at=t(1), qty=9)  # OVER_QTY
    scan(client, st["RAJUT"], eight, "MULAI", at=t(2), card="NOPE")  # UNKNOWN_CARD
    ok(scan(client, st["RAJUT"], eight, "SELESAI", at=t(3)))
    with get_engine().connect() as conn:
        counts = dict(
            conn.execute(sa.text("SELECT status, count(*) FROM scan_events GROUP BY 1"))
            .tuples()
            .all()
        )
    assert counts == {"ACCEPTED": 2, "REJECTED": 2}


def test_unknown_operator_is_only_a_warning(client: TestClient, st: Stations) -> None:
    res = ok(scan(client, st["RAJUT"], SWEATER, "MULAI", at=t(0), badge="9999"))
    assert res["warnings"] == [
        {"code": "UNKNOWN_OPERATOR", "message": "ID Karyawan 9999 tidak dikenal"}
    ]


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


def day_marker(client: TestClient, station: tuple[int, str], kind: str, at: datetime) -> Any:
    sid, token = station
    res = client.post(
        f"/api/stations/{sid}/operator-events",
        json={
            "event_id": f"00000000-0000-4000-8000-{int(at.timestamp()):012d}",
            "kind": kind,
            "operator_badge": "1001",
            "at": at.isoformat(),
        },
        headers=auth(token),
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_next_morning_mulai_is_a_resume_and_the_night_is_paused(
    client: TestClient, st: Stations, eight: str
) -> None:
    rajut = st["RAJUT"]
    ok(scan(client, rajut, eight, "MULAI", at=wita(6, 15, 0), card="RAJUT-BDN DPN"))
    day_marker(client, rajut, "LOGOUT", wita(6, 16, 40))  # PULANG card
    login = day_marker(client, rajut, "LOGIN", wita(7, 7, 5))
    (open_lot,) = login["open_lots"]
    assert open_lot["open_qty"] == 8

    resume = ok(scan(client, rajut, eight, "MULAI", at=wita(7, 7, 10), card="RAJUT-BDN DPN"))
    assert [w["code"] for w in resume["warnings"]] == ["RESUMED"]
    assert resume["warnings"][0]["message"] == (
        "Lanjutan dari 06 Dec 15.00: waktu dijeda 06 Dec 16.40 sampai 07 Dec 07.05"
    )
    assert progress(eight) == {"KNIT": (8, 0)}  # nothing new started
    assert len(lots(eight)) == 1

    ok(scan(client, rajut, eight, "SELESAI", at=wita(7, 9, 0), card="RAJUT-BDN DPN"))
    (lot,) = lots(eight)
    # Worked 15.00-16.40 and 07.05-09.00; the night in between is paused.
    assert lot.work_seconds == (100 + 115) * 60
    assert lot.paused_seconds == (14 * 60 + 25) * 60


def test_without_pulang_card_the_pause_starts_at_the_last_scan(
    client: TestClient, st: Stations, eight: str
) -> None:
    rajut = st["RAJUT"]
    ok(scan(client, rajut, eight, "MULAI", at=wita(6, 15, 0)))
    day_marker(client, rajut, "LOGIN", wita(7, 7, 0))
    ok(scan(client, rajut, eight, "SELESAI", at=wita(7, 8, 0)))
    (lot,) = lots(eight)
    assert lot.work_seconds == 60 * 60


def test_leader_typed_start_counts_as_work_when_no_mulai_was_scanned(
    client: TestClient, st: Stations, eight: str
) -> None:
    # SELESAI of 3 pieces nobody scanned MULAI for; the leader typed Jam Mulai 09.10 and the SO.
    extra = {"started_at": t(10).isoformat(), "so_number": " SO-261119-0074999 "}
    res = ok(scan(client, st["RAJUT"], eight, "SELESAI", at=t(40), qty=3, extra=extra))
    (lot,) = lots(eight)
    assert (lot.qty, lot.open_qty, lot.started_at, lot.finished_at) == (3, 0, t(10), t(40))
    assert lot.work_seconds == 30 * 60
    with get_engine().connect() as conn:
        detail = conn.scalar(
            sa.text("SELECT detail FROM scan_events WHERE scan_id = :s"), {"s": res["scan_id"]}
        )
    assert detail["so_number"] == "SO-261119-0074999"
    assert detail["started_at"] == t(10).isoformat()


def test_typed_start_only_covers_pieces_no_mulai_covers(
    client: TestClient, st: Stations, eight: str
) -> None:
    ok(scan(client, st["RAJUT"], eight, "MULAI", at=t(0), qty=2))
    extra = {"started_at": t(20).isoformat()}
    # A typed start never lets a SELESAI finish more than the worker's open MULAI (OVER_STARTED).
    over = scan(client, st["RAJUT"], eight, "SELESAI", at=t(25), qty=5, extra=extra)
    assert over["reason_code"] == "OVER_STARTED"
    ok(scan(client, st["RAJUT"], eight, "SELESAI", at=t(26), qty=2))
    ok(scan(client, st["RAJUT"], eight, "SELESAI", at=t(30), qty=3, extra=extra))
    first, typed = lots(eight)
    assert (first.qty, first.open_qty, first.work_seconds) == (2, 0, 26 * 60)
    assert (typed.qty, typed.started_at, typed.work_seconds) == (3, t(20), 10 * 60)


def test_typed_start_must_be_before_the_finish(
    client: TestClient, st: Stations, eight: str
) -> None:
    extra = {"started_at": t(50).isoformat()}
    res = scan(client, st["RAJUT"], eight, "SELESAI", at=t(40), qty=1, extra=extra)
    reason = "Jam Mulai 07 Dec 09.50 harus sebelum Jam Selesai 07 Dec 09.40"
    rejected(res, "START_AFTER_FINISH", reason)
    assert lots(eight) == []


# ---- swatch processes and cards (spec 2026-12-10-swatch-processes-design.md) --------------------


def test_swatch_cards_record_the_swatch_processes(client: TestClient, st: Stations) -> None:
    started = scan(client, st["QC"], SWATCH, "MULAI", card="SWATCH-STAMP", at=t(0))
    assert started["result"] == "OK", started
    assert started["process"] == {"code": "STAMP", "label": "STAMP", "part": None}
    done = scan(client, st["QC"], SWATCH, "SELESAI", card="swatch - attach header", at=t(10))
    assert (done["result"], done["process"]["code"]) == ("OK", "ATTACH_HEADER")
    assert done["process"]["label"] == "Attach Header"


def test_a_swatch_card_is_refused_for_a_sweater(client: TestClient, st: Stations) -> None:
    res = scan(client, st["QC"], SWEATER, "MULAI", card="SWATCH-QC", at=t(0))
    assert (res["result"], res["reason_code"], res["reason"]) == (
        "REJECTED",
        "CARD_WRONG_TYPE",
        "Kartu SWATCH-QC khusus swatch",
    )
    # Checked before the route: a sweater has no STAMP step, but the card is the mistake.
    stamp = scan(client, st["QC"], SWEATER, "MULAI", card="SWATCH-STAMP", at=t(5))
    assert stamp["reason_code"] == "CARD_WRONG_TYPE"
    # The shared cards still read for every product type.
    assert scan(client, st["QC"], SWEATER, "MULAI", card="QC", at=t(10))["result"] == "OK"
    assert scan(client, st["QC"], SWATCH, "MULAI", card="QC", at=t(15))["result"] == "OK"


def test_the_kiosk_gets_each_cards_product_type(client: TestClient, st: Stations) -> None:
    _, token = st["QC"]
    cards = {c["code"]: c for c in client.get("/api/station/cards", headers=auth(token)).json()}
    assert cards["SWATCH-QC"]["product_type"] == "SWATCH"
    assert cards["QC"]["product_type"] is None
