"""The parts of a process as the detail of its pieces (the user, 2026-12-24: "aku ingin semua
proses2 sub part itu muncul semua as detailed data dari mainnya"): every part of the job's style
there, one not scanned yet too, on Dashboard line's jobs of a process, in Detail and in Status
Barang."""

from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from app.progress import Counts, part_details
from tests.factories import Stations, auth, login, make_product, reader, scan, t

JOB = "1000000021"
NEXT = "1000000022"  # the same style, only its badan depan begun
DAY = "2026-12-07"  # the day of tests.factories.t


def brief(rows: list[dict[str, Any]]) -> list[tuple[Any, ...]]:
    return [(r["part"], r["started_qty"], r["finished_qty"], r["done_qty"]) for r in rows]


@pytest.fixture
def jobs(client: TestClient, st: Stations) -> Stations:
    """Five sweaters: badan depan all done, badan belakang 2 done and 1 in work; the style has a
    lengan too (scanned for NEXT once)."""
    for barcode in (JOB, NEXT):
        make_product(barcode, qty=5, style="Merry Crew")
        with get_engine().begin() as conn:
            conn.execute(
                sa.text("UPDATE products SET target_date = :d WHERE barcode = :b"),
                {"d": DAY, "b": barcode},
            )

    def knit(barcode: str, card: str, action: str, qty: int, at: int) -> None:
        res = scan(client, st["RAJUT"], barcode, action, qty=qty, at=t(at), card=card)
        assert res["result"] == "OK", res

    knit(JOB, "RAJUT-BDN DPN", "MULAI", 5, 0)
    knit(JOB, "RAJUT-BDN DPN", "SELESAI", 5, 10)
    knit(JOB, "RAJUT-BDN BLKNG", "MULAI", 3, 20)
    knit(JOB, "RAJUT-BDN BLKNG", "SELESAI", 2, 30)
    knit(NEXT, "RAJUT-LENGAN", "MULAI", 1, 40)
    return st


def test_every_part_of_the_style_is_listed() -> None:
    lanes = {"Badan depan": Counts(5, 5), "Lengan": Counts(3, 1), "Kerah": Counts(2, 2)}
    required = {"Badan depan", "Badan belakang", "Lengan"}
    rows = part_details(lanes, required, qty=5, done=0)
    # Kerah was taken off the style's list by the admin: it counts for nothing, so it is no detail.
    assert brief(rows) == [
        ("Badan depan", 5, 5, 5),
        ("Badan belakang", 0, 0, 0),
        ("Lengan", 3, 1, 1),
    ]
    assert [r["reached_qty"] for r in rows] == [5, 0, 3]


def test_the_parts_come_in_the_order_of_the_cards() -> None:
    """As the floor names them, not by the alphabet; a part no card there names comes after."""
    required = {"Aksen", "Ribs", "Kerah", "Lengan", "Badan belakang", "Badan depan"}
    assert [r["part"] for r in part_details({}, required, qty=1, done=0)] == [
        "Badan depan",
        "Badan belakang",
        "Lengan",
        "Kerah",
        "Ribs",
        "Aksen",
    ]


def test_without_a_list_the_parts_scanned_so_far() -> None:
    rows = part_details({"Lengan": Counts(2, 0)}, (), qty=5, done=0)
    assert brief(rows) == [("Lengan", 2, 0, 0)]


def test_a_process_without_parts_has_no_detail() -> None:
    assert part_details({"": Counts(3, 2)}, (), qty=5, done=2) == []
    assert part_details({}, (), qty=5, done=0) == []


def test_a_whole_card_scanned_beside_the_parts_is_listed_last() -> None:
    lanes = {"": Counts(2, 1), "Badan depan": Counts(5, 4)}
    assert brief(part_details(lanes, {"Badan depan"}, qty=5, done=4)) == [
        ("Badan depan", 5, 4, 4),
        ("", 2, 1, 1),
    ]
    empty = {"": Counts(0, 0), "Badan depan": Counts(5, 4)}  # an edit took its pieces back
    assert [r["part"] for r in part_details(empty, {"Badan depan"}, qty=5, done=4)] == [
        "Badan depan"
    ]


def test_a_job_knit_with_the_whole_card_alone_has_no_detail() -> None:
    """KNITTING counts whole garments: the parts of its style are not missing."""
    assert part_details({"": Counts(3, 0)}, {"Badan depan"}, qty=5, done=0) == []


def test_pieces_already_further_have_passed_every_part() -> None:
    """Two pieces were linked though their badan belakang was never scanned: as the process itself
    counts them (done), they are not missing."""
    rows = part_details({}, {"Badan belakang"}, qty=5, done=2)
    assert brief(rows) == [("Badan belakang", 0, 0, 2)]
    assert rows[0]["reached_qty"] == 2


def test_the_jobs_of_a_process_with_their_parts(client: TestClient, jobs: Stations) -> None:
    body = client.get("/api/v1/wip/KNIT/jobs", headers=reader()).json()
    rows = body["rows"]
    assert body["parts"] == ["Badan depan", "Badan belakang", "Lengan"]  # the list's columns
    by_job = {r["barcode"]: brief(r["by_part"]) for r in rows}
    assert by_job[JOB] == [
        ("Badan depan", 5, 5, 5),
        ("Badan belakang", 3, 2, 2),
        ("Lengan", 0, 0, 0),  # of its style, not begun for this job
    ]
    assert by_job[NEXT] == [
        ("Badan depan", 0, 0, 0),
        ("Badan belakang", 0, 0, 0),
        ("Lengan", 1, 0, 0),
    ]


def test_a_job_says_how_many_garments_have_every_part(client: TestClient, st: Stations) -> None:
    make_product(JOB, qty=5)
    for card, qty in (("RAJUT-BDN DPN", 4), ("RAJUT-LENGAN", 2)):
        scan(client, st["RAJUT"], JOB, "SELESAI", qty=qty, at=t(qty), card=card)
    [row] = client.get("/api/v1/wip/KNIT/jobs", headers=reader()).json()["rows"]
    assert (row["done_qty"], row["qty"]) == (2, 5)


def test_a_process_whose_cards_name_no_part(client: TestClient, jobs: Stations) -> None:
    scan(client, jobs["LINKING"], JOB, "MULAI", qty=1, at=t(50))
    body = client.get("/api/v1/wip/LINKING/jobs", headers=reader()).json()
    assert [(r["barcode"], r["by_part"]) for r in body["rows"]] == [(JOB, [])]
    assert body["parts"] == []


def test_detail_has_the_parts_under_their_process(client: TestClient, jobs: Stations) -> None:
    login(client)
    for url in (f"/api/log/job/{JOB}", f"/api/v1/items/{JOB}"):
        steps = {s["process_code"]: s for s in client.get(url).json()["steps"]}
        assert brief(steps["KNIT"]["by_part"]) == [
            ("Badan depan", 5, 5, 5),
            ("Badan belakang", 3, 2, 2),
            ("Lengan", 0, 0, 0),
        ]
        assert steps["LINKING"]["by_part"] == []


def test_status_barang_lists_a_part_still_missing(client: TestClient, jobs: Stations) -> None:
    def working() -> list[tuple[Any, ...]]:
        body = client.get(f"/api/v1/report/kanban-today?day={DAY}", headers=reader()).json()
        job = next(r for r in body["rows"] if r["barcode"] == JOB)
        return [(w["label"], w["part"], w["started"], w["finished"]) for w in job["working"]]

    assert working() == [
        ("KNIT", "Badan depan", 5, 5),
        ("KNIT", "Badan belakang", 3, 2),
        ("KNIT", "Lengan", 0, 0),
    ]
    # LINKING begun: of KNIT only the parts that are behind the pieces begun there. The piece being
    # linked has passed KNIT, whether its lengan was scanned or not.
    scan(client, jobs["LINKING"], JOB, "MULAI", qty=1, at=t(50))
    assert working() == [
        ("KNIT", "Badan belakang", 3, 2),
        ("KNIT", "Lengan", 1, 1),
        ("LINKING", None, 1, 0),
    ]


def test_the_brief_says_how_far_each_part_is(client: TestClient, jobs: Stations) -> None:
    """The Produk box of /scan (the user, 2026-12-25: "status barcode baru yaitu knit badan
    belakang, badan depan dll"): the same detail as a job's Detail."""
    res = client.get(f"/api/station/products/{JOB}", headers=auth(jobs["RAJUT"][1]))
    assert res.status_code == 200, res.text
    product = res.json()["product"]
    steps = {s["process_code"]: s for s in product["steps"]}
    assert brief(steps["KNIT"]["by_part"]) == [
        ("Badan depan", 5, 5, 5),
        ("Badan belakang", 3, 2, 2),
        ("Lengan", 0, 0, 0),  # of its style, not begun for this job
    ]
    assert steps["LINKING"]["by_part"] == []
    assert ("Sedang rajut", 5) in [(s["label"], s["pcs"]) for s in product["stages"]]


def test_the_brief_marks_a_part_whose_scan_was_edited(client: TestClient, jobs: Stations) -> None:
    """The user, 2026-12-25: "kasih informasi kalau itu diedit scannya": the parts line of /scan
    says which part had a scan edited, with the latest edit's reason (pieces taken back, or added
    by an edit); a demo's Reset is not an edit of the floor's."""
    import uuid

    from tests.factories import CSRF

    def scan_of(part: str, action: str) -> str:
        with get_engine().connect() as conn:
            return str(
                conn.scalar(
                    sa.text(
                        "SELECT scan_id FROM scan_events WHERE barcode = :b AND part = :p"
                        " AND action = :a"
                    ),
                    {"b": JOB, "p": part, "a": action},
                )
            )

    def correct(scan_id: str, reason: str, **body: Any) -> None:
        payload = {"correction_id": str(uuid.uuid4()), "reason": reason, **body}
        res = client.post(f"/api/scans/{scan_id}/correct", json=payload, headers=CSRF)
        assert res.status_code == 200, res.text

    def edited() -> dict[str, str | None]:
        res = client.get(f"/api/station/products/{JOB}", headers=auth(jobs["RAJUT"][1]))
        steps = {s["process_code"]: s for s in res.json()["product"]["steps"]}
        return {p["part"]: p["edited"] for p in steps["KNIT"]["by_part"]}

    assert edited() == {"Badan depan": None, "Badan belakang": None, "Lengan": None}
    login(client)
    blkng = scan_of("Badan belakang", "SELESAI")
    correct(blkng, "Qty salah", kind="QTY", qty=1)
    assert edited()["Badan belakang"] == "Qty salah"
    correct(blkng, "Kurang satu", kind="QTY", qty=2)  # counted again: a new event made by the edit
    correct(scan_of("Badan depan", "SELESAI"), "Reset demo", kind="CANCEL")
    assert edited() == {"Badan depan": None, "Badan belakang": "Kurang satu", "Lengan": None}
