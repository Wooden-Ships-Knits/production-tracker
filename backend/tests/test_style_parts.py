"""Parts per style (spec 2026-12-12-style-parts-design.md): learned from part scans, corrected by
the admin, and every part of the style counted when a step is worked out from its lanes."""

from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.db import get_engine
from app.style_parts import backfill_style_parts
from tests.factories import (
    CSRF,
    Stations,
    changes,
    login,
    make_product,
    make_user,
    scan,
    t,
)

JOB_A = "1000000011"
JOB_B = "1000000012"
OTHER = "1000000013"  # another style
STYLE = "MERRY CREW"


def ok(res: dict[str, Any]) -> dict[str, Any]:
    assert res["result"] == "OK", res
    return res


def knit(barcode: str) -> tuple[int, int] | None:
    with get_engine().connect() as conn:
        row = conn.execute(
            sa.text(
                "SELECT started_qty, finished_qty FROM process_progress"
                " WHERE barcode = :b AND process_code = 'KNIT'"
            ),
            {"b": barcode},
        ).one_or_none()
    return (row.started_qty, row.finished_qty) if row else None


def style_parts() -> list[tuple[str, str, str, str, str, bool]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT product_type, style, process_code, part, source, removed FROM style_parts"
                " ORDER BY product_type, style, process_code, part"
            )
        ).all()
    return [tuple(r) for r in rows]


def done(
    client: TestClient, st: Stations, barcode: str, card: str, qty: int, at: float
) -> dict[str, Any]:
    return ok(scan(client, st["RAJUT"], barcode, "SELESAI", qty=qty, at=t(at), card=card))


@pytest.fixture
def jobs(st: Stations) -> Stations:
    """Two 2-pc jobs of MERRY CREW and one of another style."""
    make_product(JOB_A, qty=2, style=STYLE)
    make_product(JOB_B, qty=2, style="  merry   crew ")  # the same style, typed differently
    make_product(OTHER, qty=2, style="DAISY ROLLNECK")
    return st


def admin_patch(client: TestClient, part: str, removed: bool, **keys: str) -> Any:
    body = {"product_type": "SWEATER", "style": STYLE, "process_code": "KNIT", "part": part}
    res = client.patch(
        "/api/admin/style-parts", json={**body, **keys, "removed": removed}, headers=CSRF
    )
    assert res.status_code == 200, res.text
    return res.json()


def admin_add(client: TestClient, part: str, **keys: str) -> Any:
    body = {"product_type": "SWEATER", "style": STYLE, "process_code": "KNIT", "part": part}
    return client.post("/api/admin/style-parts", json={**body, **keys}, headers=CSRF)


# ---- learning ----------------------------------------------------------------------------------


def test_a_part_scan_teaches_the_style(client: TestClient, jobs: Stations) -> None:
    ok(scan(client, jobs["RAJUT"], JOB_B, "MULAI", at=t(0), card="RAJUT-BDN DPN"))
    ok(scan(client, jobs["RAJUT"], JOB_B, "MULAI", at=t(1), card="KNITTING"))  # no part
    assert style_parts() == [("SWEATER", STYLE, "KNIT", "Badan depan", "learned", False)]


def test_the_design_example(client: TestClient, jobs: Stations) -> None:
    """Job A badan depan 2/2 → Knit 2/2; job B scans a sleeve → lengan is learned → job A Knit
    0/2 until its sleeves are knitted. A job of another style is not touched."""
    done(client, jobs, JOB_A, "RAJUT-BDN DPN", 2, 0)
    done(client, jobs, OTHER, "RAJUT-BDN DPN", 2, 1)
    assert knit(JOB_A) == (0, 2)
    done(client, jobs, JOB_B, "RAJUT-LENGAN", 1, 5)
    assert knit(JOB_A) == (0, 0)
    assert knit(JOB_B) == (0, 0)  # lengan 1, badan depan 0
    assert knit(OTHER) == (0, 2)
    # Every part learned is a change (badan depan twice: two styles, then lengan).
    assert [c["keys"]["part"] for c in changes("master")] == ["Badan depan"] * 2 + ["Lengan"]
    assert changes("master")[-1]["keys"] == {
        "what": "style_parts",
        "product_type": "SWEATER",
        "style": STYLE,
        "process_code": "KNIT",
        "part": "Lengan",
        "jobs": 2,
    }
    sleeves = done(client, jobs, JOB_A, "RAJUT-LENGAN", 2, 10)
    assert knit(JOB_A) == (0, 2)
    # The kiosk's brief reads the same step.
    step = next(s for s in sleeves["product"]["steps"] if s["process_code"] == "KNIT")
    assert step["finished_qty"] == 2


def test_the_whole_card_still_finishes_the_step(client: TestClient, jobs: Stations) -> None:
    done(client, jobs, JOB_B, "RAJUT-LENGAN", 1, 0)
    done(client, jobs, JOB_A, "KNITTING", 2, 1)
    assert knit(JOB_A) == (0, 2)


def test_repair_scans_teach_nothing(client: TestClient, jobs: Stations) -> None:
    ok(scan(client, jobs["RAJUT"], JOB_A, "MULAI", at=t(0), card="REPAIR RAJUT-LENGAN"))
    ok(scan(client, jobs["RAJUT"], JOB_A, "SELESAI", at=t(10), card="REPAIR RAJUT-LENGAN"))
    assert style_parts() == []


def test_the_last_step_teaches_nothing(client: TestClient, jobs: Stations) -> None:
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO process_cards (code, process_code, part) VALUES ('ST5-X', 'ST5', 'X')"
            )
        )
    ok(scan(client, jobs["ST5"], JOB_A, "SELESAI", at=t(0), qty=1, card="ST5-X"))
    assert style_parts() == []
    login(client)
    res = admin_add(client, "X", process_code="ST5")
    assert res.status_code == 422, res.text


def test_a_job_without_style_learns_nothing(client: TestClient, st: Stations) -> None:
    make_product(JOB_A, qty=2, style=None)
    done(client, st, JOB_A, "RAJUT-BDN DPN", 2, 0)
    assert style_parts() == []
    assert knit(JOB_A) == (0, 2)


# ---- admin ---------------------------------------------------------------------------------------


def test_removing_a_part_ignores_its_lane_and_recomputes(
    client: TestClient, jobs: Stations
) -> None:
    """A sweater scanned with the swatch card SWOTCH learns "Swatch"; the admin removes it."""
    done(client, jobs, JOB_A, "RAJUT-BDN DPN", 2, 0)
    done(client, jobs, JOB_A, "RAJUT-BDN BLKNG", 2, 1)
    done(client, jobs, JOB_A, "SWOTCH", 1, 2)
    assert knit(JOB_A) == (0, 1)
    login(client)
    before = len(changes("master"))
    saved = admin_patch(client, "Swatch", True, style="merry  crew")
    assert saved["recomputed"] == 1  # the jobs with lanes at KNIT
    assert knit(JOB_A) == (0, 2)
    assert ("SWEATER", STYLE, "KNIT", "Swatch", "learned", True) in style_parts()
    [change] = [c["keys"] for c in changes("master")[before:]]
    assert change["what"] == "style_parts" and change["part"] == "Swatch"
    # Removed stays removed: another SWOTCH scan does not teach it again.
    done(client, jobs, JOB_B, "RAJUT-BDN DPN", 2, 5)
    done(client, jobs, JOB_B, "RAJUT-BDN BLKNG", 2, 6)
    done(client, jobs, JOB_B, "SWOTCH", 1, 7)
    assert ("SWEATER", STYLE, "KNIT", "Swatch", "learned", True) in style_parts()
    assert knit(JOB_B) == (0, 2)
    # Restored: it counts again.
    admin_patch(client, "Swatch", False)
    assert knit(JOB_A) == (0, 1)
    assert knit(JOB_B) == (0, 1)


def test_admin_adds_a_part_before_any_scan(client: TestClient, jobs: Stations) -> None:
    login(client)
    res = admin_add(client, "Lengan", style="  merry crew")
    assert res.status_code == 201, res.text
    assert res.json()["group"]["style"] == STYLE
    assert style_parts() == [("SWEATER", STYLE, "KNIT", "Lengan", "admin", False)]
    done(client, jobs, JOB_A, "RAJUT-BDN DPN", 2, 0)
    assert knit(JOB_A) == (0, 0)  # badan depan 2, lengan 0
    done(client, jobs, JOB_A, "RAJUT-LENGAN", 2, 1)
    assert knit(JOB_A) == (0, 2)
    # Lanes the admin adds to a style already worked on lower it at once.
    added = admin_add(client, "Kerah")
    assert added.status_code == 201, added.text
    assert added.json()["recomputed"] == 1
    assert knit(JOB_A) == (0, 0)


def test_adding_checks_the_part_and_the_step(client: TestClient, jobs: Stations) -> None:
    login(client)
    assert admin_add(client, "Lengan").status_code == 201
    assert admin_add(client, "Lengan").status_code == 409  # already there
    assert admin_add(client, "Saku").status_code == 422  # on no KNIT card
    assert admin_add(client, "Repair lengan").status_code == 422  # a repair card's part
    assert admin_add(client, "Lengan", style="  ").status_code == 422
    assert admin_add(client, "Lengan", product_type="JACKET").status_code == 422
    assert admin_add(client, "Lengan", process_code="ATTACH_HEADER").status_code == 422
    missing = client.patch(
        "/api/admin/style-parts",
        json={
            "product_type": "SWEATER",
            "style": STYLE,
            "process_code": "KNIT",
            "part": "Kerah",
            "removed": True,
        },
        headers=CSRF,
    )
    assert missing.status_code == 404
    # Adding a removed part restores it.
    admin_patch(client, "Lengan", True)
    assert admin_add(client, "Lengan").status_code == 201
    assert style_parts() == [("SWEATER", STYLE, "KNIT", "Lengan", "admin", False)]


def test_list_with_choices(client: TestClient, jobs: Stations) -> None:
    done(client, jobs, JOB_A, "RAJUT-BDN DPN", 2, 0)
    done(client, jobs, JOB_A, "SWOTCH", 1, 1)
    login(client)
    admin_patch(client, "Swatch", True)
    body = client.get("/api/admin/style-parts").json()
    [group] = body["groups"]
    assert (group["product_type"], group["style"], group["process_code"]) == (
        "SWEATER",
        STYLE,
        "KNIT",
    )
    assert (group["process_name"], group["jobs"]) == ("KNIT", 2)
    assert [(p["part"], p["source"], p["removed"]) for p in group["parts"]] == [
        ("Badan depan", "learned", False),
        ("Swatch", "learned", True),
    ]
    assert group["parts"][1]["updated_by"] == "admin"
    choices = {(c["product_type"], c["process_code"]): c["parts"] for c in body["choices"]}
    assert "Lengan" in choices[("SWEATER", "KNIT")]
    assert "Repair lengan" not in choices[("SWEATER", "KNIT")]
    assert "Repair" not in choices[("SWEATER", "FIN")]
    assert ("SWEATER", "ST5") not in choices
    assert ("SWEATER", "LINKING") not in choices  # no card with a part
    assert {"product_type": "SWEATER", "style": "DAISY ROLLNECK"} in body["styles"]


def test_only_the_admin_may_see_or_change_parts(client: TestClient, jobs: Stations) -> None:
    assert client.get("/api/admin/style-parts").status_code == 401
    make_user("parwati")
    make_user("gudang", role="warehouse", line_code=None)
    for username in ("parwati", "gudang"):
        login(client, username, "rahasia-123")
        assert client.get("/api/admin/style-parts").status_code == 403
        assert admin_add(client, "Lengan").status_code == 403
        client.cookies.clear()
    assert style_parts() == []


# ---- migration 0022 ------------------------------------------------------------------------------


def test_backfill_learns_from_the_lanes_and_recomputes(client: TestClient, jobs: Stations) -> None:
    done(client, jobs, JOB_A, "RAJUT-BDN DPN", 2, 0)
    done(client, jobs, JOB_B, "RAJUT-BDN BLKNG", 2, 1)
    done(client, jobs, OTHER, "RAJUT-KERAH", 2, 2)
    ok(scan(client, jobs["FINISHING"], JOB_A, "SELESAI", qty=2, at=t(3), card="CUCI"))
    make_product("1000000014", qty=2, style=None)
    done(client, jobs, "1000000014", "RAJUT-LENGAN", 2, 4)
    with get_engine().begin() as conn:
        # Before 0022: no list, every step as the old rule left it; a lane of a card that moved to
        # another process (FIN "Stamp", before 0021) is no part of FIN.
        conn.execute(sa.text("TRUNCATE style_parts"))
        conn.execute(
            sa.text(
                "UPDATE process_progress SET finished_qty = 2"
                " WHERE barcode IN (:a, :b) AND process_code = 'KNIT'"
            ),
            {"a": JOB_A, "b": JOB_B},
        )
        conn.execute(
            sa.text(
                "INSERT INTO part_progress (barcode, process_code, part, started_qty,"
                " finished_qty, first_at, last_at) VALUES (:b, 'FIN', 'Stamp', 0, 1, :at, :at)"
            ),
            {"b": JOB_A, "at": t(5)},
        )
        backfill_style_parts(conn)
    assert style_parts() == [
        ("SWEATER", "DAISY ROLLNECK", "KNIT", "Kerah", "learned", False),
        ("SWEATER", STYLE, "FIN", "Cuci", "learned", False),
        ("SWEATER", STYLE, "KNIT", "Badan belakang", "learned", False),
        ("SWEATER", STYLE, "KNIT", "Badan depan", "learned", False),
    ]
    assert knit(JOB_A) == (0, 0)
    assert knit(JOB_B) == (0, 0)
    assert knit(OTHER) == (0, 2)
