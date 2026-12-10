"""Menit/pcs and Total menit in Daftar Produksi: the work time a SELESAI finished."""

from fastapi.testclient import TestClient

from tests.factories import Stations, make_product, scan, t


def test_selesai_carries_the_time_of_the_lot_it_closes(client: TestClient, st: Stations) -> None:
    make_product("4000000001", qty=4)
    rajut = st["RAJUT"]
    started = scan(client, rajut, "4000000001", "MULAI", at=t(0), qty=4)
    assert started["work"] is None
    done = scan(client, rajut, "4000000001", "SELESAI", at=t(90), qty=4)
    assert done["work"] == {"seconds": 90 * 60, "pieces": 4}


def test_part_of_a_lot_waits_for_the_rest(client: TestClient, st: Stations) -> None:
    make_product("4000000002", qty=8)
    rajut = st["RAJUT"]
    scan(client, rajut, "4000000002", "MULAI", at=t(0), qty=8)
    part = scan(client, rajut, "4000000002", "SELESAI", at=t(60), qty=5)
    assert part["result"] == "OK", part
    assert part["work"] is None  # the lot of 8 is still open
    rest = scan(client, rajut, "4000000002", "SELESAI", at=t(90), qty=3)
    assert rest["work"] == {"seconds": 90 * 60, "pieces": 8}  # the whole lot


def test_typed_start_without_mulai_is_timed(client: TestClient, st: Stations) -> None:
    make_product("4000000003", qty=2)
    done = scan(
        client,
        st["RAJUT"],
        "4000000003",
        "SELESAI",
        at=t(30),
        qty=2,
        extra={"started_at": t(0).isoformat()},
    )
    assert done["work"] == {"seconds": 30 * 60, "pieces": 2}
