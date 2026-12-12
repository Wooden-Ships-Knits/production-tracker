"""Process cards: what the line's cards resolve to."""

from fastapi.testclient import TestClient

from tests.factories import Stations, make_product, scan, t


def test_cards_from_the_board_are_known(client: TestClient, st: Stations) -> None:
    """The cards on the line's board (photo 10 Dec 2026) resolve to their process and part."""
    make_product("4000000004", qty=1)
    rajut = st["RAJUT"]
    knit = scan(client, rajut, "4000000004", "MULAI", at=t(0), qty=1, card="Repair Rajut - Lengan")
    assert knit["result"] == "OK", knit
    assert knit["process"] == {"code": "KNIT", "label": "KNIT", "part": "Repair lengan"}
    make_product("4000000005", qty=1)
    qc = scan(client, rajut, "4000000005", "MULAI", at=t(0), qty=1, card="QC PREE")
    assert qc["process"]["code"] == "QC" and qc["process"]["part"] == "Pre", qc
    make_product("4000000006", qty=1)
    fin = scan(client, rajut, "4000000006", "MULAI", at=t(0), qty=1, card="Cuci")
    assert fin["process"]["code"] == "FIN" and fin["process"]["part"] == "Cuci", fin
    # Stamp and Att. header are their own processes (spec 2026-12-11-excel-flow-design.md §3).
    stamp = scan(client, rajut, "4000000006", "MULAI", at=t(1), qty=1, card="Stamp")
    assert stamp["process"] == {"code": "STAMP", "label": "STAMP", "part": None}, stamp
