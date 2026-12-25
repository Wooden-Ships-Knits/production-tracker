"""Demo bar (spec 2026-12-21-demo-bar-design.md): move a job forward without scanning, on staging
and make dev-demo only."""

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_engine
from tests.factories import CSRF, changes, login, make_product, make_user

JOB = "1000000008"


@pytest.fixture(autouse=True)
def _no_marker() -> Iterator[None]:
    """settings is master data, not truncated between tests: the marker must not leak."""
    yield
    with get_engine().begin() as conn:
        conn.execute(sa.text("DELETE FROM settings WHERE key = 'demo_database'"))


@pytest.fixture
def flag(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """DEMO_TOOLS=true for this test."""
    monkeypatch.setenv("DEMO_TOOLS", "true")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def mark() -> None:
    """The database is a demo copy (staging-refresh-db.sh / make dev-demo write it)."""
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO settings (key, value) VALUES ('demo_database', 'true')"
                " ON CONFLICT (key) DO UPDATE SET value = 'true'"
            )
        )


@pytest.fixture
def demo(client: TestClient, flag: None) -> TestClient:
    """Flag on, database marked, the env admin logged in."""
    mark()
    make_product(JOB, qty=5, so_number="SO-261221-0099101", style="DEMO CREW")
    login(client)
    return client


ROUTES: list[tuple[str, str]] = [
    ("GET", "/api/demo/search?q=DEMO"),
    ("GET", f"/api/demo/jobs/{JOB}"),
    ("POST", f"/api/demo/jobs/{JOB}/apply"),
    ("POST", f"/api/demo/jobs/{JOB}/reset"),
    ("GET", "/api/demo/workers/1001"),
]


def call(client: TestClient, method: str, path: str, body: Any = None) -> Any:
    if method == "GET":
        return client.get(path)
    return client.post(path, json=body or {}, headers=CSRF)


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_without_the_flag_every_route_is_404(client: TestClient, method: str, path: str) -> None:
    mark()
    login(client)
    assert call(client, method, path).status_code == 404
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": False}


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_without_the_marker_every_route_is_404(
    client: TestClient, flag: None, method: str, path: str
) -> None:
    """Production's database never has the marker: a DEMO_TOOLS=true there does nothing."""
    login(client)
    assert call(client, method, path).status_code == 404
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": False}


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_a_leader_gets_404(client: TestClient, flag: None, method: str, path: str) -> None:
    mark()
    make_user("leader1")
    login(client, "leader1", "rahasia-123")
    assert call(client, method, path).status_code == 404
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": True}


def test_status_is_enabled_for_an_admin_on_a_marked_database(demo: TestClient) -> None:
    assert demo.get("/api/demo/status").json() == {"enabled": True, "demo": True}


def test_status_without_a_login_on_a_server_without_the_demo(client: TestClient) -> None:
    """Production: the login page shows no MODE DEMO, marker or not."""
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": False}
    mark()
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": False}


def test_status_without_a_login_on_a_demo_server(client: TestClient, flag: None) -> None:
    """The login page shows MODE DEMO from `demo`; the bar itself stays shut without an admin."""
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": False}
    mark()
    assert client.get("/api/demo/status").json() == {"enabled": False, "demo": True}
    assert client.get("/api/demo/search?q=DEMO").status_code in (401, 404)


def test_process_scan_marks_a_demo_scan(demo: TestClient) -> None:
    import uuid

    from app.clock import now_utc
    from app.db import session_factory
    from app.models import ScanEvent, Station
    from app.scans import process_scan
    from app.schemas import ScanRequest
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    with session_factory()() as session:
        station = session.scalars(sa.select(Station).where(Station.name == "RAJUT")).one()
        res = process_scan(
            session,
            station,
            ScanRequest(
                scan_id=uuid.uuid4(),
                barcode=JOB,
                station_id=station.id,
                action="MULAI",
                qty=2,
                process_code="KNIT",
                scanned_at=now_utc(),
                confirmed_at=now_utc(),
                operator_badge="1001",
            ),
            confirmed_by="Admin",
            demo=True,
        )
        assert res["result"] == "OK", res
        event = session.get(ScanEvent, res["scan_id"])
        assert event is not None and event.detail is not None and event.detail["demo"] is True


def test_search_finds_a_job_by_barcode_so_style(demo: TestClient) -> None:
    for q in (JOB, "99101", "demo cr"):
        hits = demo.get("/api/demo/search", params={"q": q}).json()
        assert [h["barcode"] for h in hits] == [JOB], q
    assert demo.get("/api/demo/search", params={"q": "x"}).json() == []  # 2 letters at least


def test_search_finds_jobs_by_line_alone_or_with_other_words(demo: TestClient) -> None:
    """The user, 2026-12-21: "tambahkan search linenya juga". Every word must match a field."""
    make_product("1000000009", qty=3, style="OTHER PULLOVER", line=None, kanban_line="IMA")

    def found(q: str) -> list[str]:
        return [h["barcode"] for h in demo.get("/api/demo/search", params={"q": q}).json()]

    assert found("parwati") == [JOB]
    assert found("ima") == ["1000000009"]  # the kanban LINE text of a line without stations
    assert found("parwati demo") == [JOB]
    assert found("ima demo") == []
    hit = demo.get("/api/demo/search", params={"q": "ima"}).json()[0]
    assert hit["line"] == "IMA"


def test_the_job_view_has_its_steps_up_to_the_send_step(demo: TestClient) -> None:
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    assert (job["barcode"], job["qty"], job["line"], job["state"]) == (
        JOB,
        5,
        "PARWATI",
        "not_started",
    )
    # A sweater: every route step before QC FINAL (the lines send to ST5 after QC).
    steps = [s["process_code"] for s in job["steps"]]
    assert steps == ["KNIT", "STAMP", "LINKING", "FIN", "EMBRO", "QC"]
    assert {(s["started"], s["finished"]) for s in job["steps"]} == {(0, 0)}
    assert (job["sent"], job["received"], job["demo_rows"]) == (0, 0, 0)
    assert demo.get("/api/demo/jobs/0000000000").status_code == 404


def target(job: dict[str, Any], **steps: tuple[int, int]) -> list[dict[str, Any]]:
    """The job's steps as they are, with the given (started, finished) per process."""
    out = []
    for s in job["steps"]:
        started, finished = steps.get(s["process_code"], (s["started"], s["finished"]))
        out.append({"process_code": s["process_code"], "started": started, "finished": finished})
    return out


def apply(client: TestClient, body: dict[str, Any]) -> Any:
    return client.post(f"/api/demo/jobs/{JOB}/apply", json=body, headers=CSRF)


def test_apply_reaches_the_target_through_real_scans(demo: TestClient) -> None:
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    body = {
        "operator_badge": "1001",
        "steps": target(job, KNIT=(5, 5), LINKING=(5, 5), FIN=(5, 5), QC=(5, 3)),
        "sent": 3,
        "received": 2,
    }
    res = apply(demo, body)
    assert res.status_code == 200, res.text
    out = res.json()
    # MULAI + SELESAI at KNIT, LINKING, FIN, QC; one send; one receipt.
    assert out["written"] == 10
    steps = {s["process_code"]: (s["started"], s["finished"]) for s in out["job"]["steps"]}
    assert steps == {
        "KNIT": (5, 5),
        "STAMP": (0, 0),
        "LINKING": (5, 5),
        "FIN": (5, 5),
        "EMBRO": (0, 0),
        "QC": (5, 3),
    }
    assert (out["job"]["sent"], out["job"]["received"], out["job"]["state"]) == (3, 2, "at_qc")
    with get_engine().connect() as conn:
        marked = conn.scalar(sa.text("SELECT count(*) FROM scan_events WHERE detail ? 'demo'"))
        sent_by = conn.scalar(
            sa.text("SELECT string_agg(DISTINCT sent_by, ',') FROM st5_transfers")
        )
    assert (marked, sent_by) == (9, "demo")
    # Every write is on the change feed: 9 scans, 1 send.
    assert len(changes("scan")) == 9 and len(changes("transfer")) == 1
    # The flow from the start: the worker's ID card (LOGIN) before the first scan.
    with get_engine().connect() as conn:
        login = conn.execute(sa.text("SELECT operator_badge, kind, at FROM operator_events")).all()
        first = conn.scalar(sa.text("SELECT min(scanned_at) FROM scan_events"))
    assert [(r.operator_badge, r.kind) for r in login] == [("1001", "LOGIN")]
    assert login[0].at < first


def test_apply_again_right_after_is_not_debounced(demo: TestClient) -> None:
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    first = {"operator_badge": "1001", "steps": target(job, KNIT=(2, 1)), "sent": 0, "received": 0}
    assert apply(demo, first).status_code == 200
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    again = {**first, "steps": target(job, KNIT=(4, 3))}
    res = apply(demo, again)
    assert res.status_code == 200, res.text
    assert res.json()["job"]["steps"][0]["started"] == 4


def test_apply_only_goes_forward_and_writes_nothing_otherwise(demo: TestClient) -> None:
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    ok = {"operator_badge": "1001", "steps": target(job, KNIT=(3, 3)), "sent": 0, "received": 0}
    assert apply(demo, ok).status_code == 200
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    for bad, code in (
        ({**ok, "steps": target(job, KNIT=(2, 2))}, "demo_backwards"),
        ({**ok, "steps": target(job, KNIT=(5, 6))}, "demo_finished_over_started"),
        ({**ok, "steps": target(job, KNIT=(6, 6))}, "demo_over_qty"),
        ({**ok, "steps": target(job), "sent": 1}, "demo_over_finished"),
        ({**ok, "steps": target(job), "received": 6}, "demo_over_qty"),
        ({**ok, "steps": target(job)[1:]}, "demo_bad_steps"),
    ):
        res = apply(demo, bad)
        assert (res.status_code, res.json()["error"]["code"]) == (422, code), res.text
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM scan_events")) == 2


def test_reset_cancels_the_demo_rows_only(demo: TestClient, st: Any) -> None:
    from tests.factories import scan

    # A real scan of the job first (the st fixture pairs the stations and adds operator 1001).
    real = scan(demo, st["RAJUT"], JOB, "MULAI", qty=1)
    assert real["result"] == "OK", real
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    body = {
        "operator_badge": "1001",
        "steps": target(job, KNIT=(5, 5), LINKING=(5, 5), FIN=(5, 5), QC=(5, 5)),
        "sent": 5,
        "received": 5,
    }
    res = apply(demo, body)
    assert res.status_code == 200, res.text
    assert res.json()["job"]["state"] == "received"
    assert demo.get(f"/api/demo/jobs/{JOB}").json()["demo_rows"] == 10

    res = demo.post(f"/api/demo/jobs/{JOB}/reset", headers=CSRF)
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["cancelled"] == 10
    job = out["job"]
    assert (job["demo_rows"], job["sent"], job["received"]) == (0, 0, 0)
    # The real MULAI stays.
    assert {(s["process_code"], s["started"]) for s in job["steps"] if s["started"]} == {
        ("KNIT", 1)
    }
    # Reset again: nothing left to cancel.
    assert demo.post(f"/api/demo/jobs/{JOB}/reset", headers=CSRF).json()["cancelled"] == 0


def test_a_scanned_id_card_names_its_worker(demo: TestClient) -> None:
    """The user, 2026-12-21: "tambahkan juga scan karyawan": an ID card scanned with the panel open
    picks the worker, also one who never scanned at the job's line."""
    from tests.factories import make_operator

    make_operator("2447", "Kerti Ayu")
    assert demo.get("/api/demo/workers/ 2447 ").json() == {"badge": "2447", "name": "Kerti Ayu"}
    res = demo.get("/api/demo/workers/9999")
    assert (res.status_code, res.json()["error"]["code"]) == (404, "demo_unknown_worker")


def test_apply_refuses_a_worker_who_is_not_registered(demo: TestClient) -> None:
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    body = {"operator_badge": "9999", "steps": target(job, KNIT=(1, 0)), "sent": 0, "received": 0}
    res = apply(demo, body)
    assert (res.status_code, res.json()["error"]["code"]) == (422, "demo_unknown_worker")
    with get_engine().connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM scan_events")) == 0


def test_each_step_names_the_process_card_a_worker_scans(demo: TestClient) -> None:
    """The bar's kiosk mode scans these into /scan, one code at a time, like a scanner."""
    cards = {
        s["process_code"]: s["card"] for s in demo.get(f"/api/demo/jobs/{JOB}").json()["steps"]
    }
    assert (cards["KNIT"], cards["LINKING"], cards["QC"]) == ("KNITTING", "LINKING", "QC")


def test_a_kiosk_scan_from_the_bar_is_marked_only_while_the_demo_is_on(
    demo: TestClient, st: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The user, 2026-12-21: the bar scans into the kiosk so Menunggu Konfirmasi fills as with a
    scanner; Reset must still find those scans once confirmed."""
    from tests.factories import scan

    marked = scan(demo, st["RAJUT"], JOB, "MULAI", qty=1, extra={"demo": True})
    plain = scan(demo, st["RAJUT"], JOB, "MULAI", qty=1)
    monkeypatch.setenv("DEMO_TOOLS", "false")
    get_settings.cache_clear()
    ignored = scan(demo, st["RAJUT"], JOB, "MULAI", qty=1, extra={"demo": True})
    with get_engine().connect() as conn:
        demo_ids = set(
            conn.scalars(sa.text("SELECT scan_id::text FROM scan_events WHERE detail ? 'demo'"))
        )
    assert demo_ids == {marked["scan_id"]}
    assert plain["scan_id"] not in demo_ids and ignored["scan_id"] not in demo_ids


def test_reset_cancels_the_leaders_send_of_a_kiosk_demo_scan(demo: TestClient, st: Any) -> None:
    """A scan the bar made through the kiosk is sent with the leader's Kirim ke ST5 (sent_by the
    leader): Reset takes that send back before the scan."""
    from tests.factories import make_transfer, scan

    made = scan(demo, st["QC"], JOB, "SELESAI", qty=2, extra={"demo": True})
    assert made["result"] == "OK", made
    make_transfer(made["scan_id"])
    assert demo.get(f"/api/demo/jobs/{JOB}").json()["demo_rows"] == 2
    out = demo.post(f"/api/demo/jobs/{JOB}/reset", headers=CSRF).json()
    assert out["cancelled"] == 2
    assert (out["job"]["sent"], out["job"]["demo_rows"]) == (0, 0)


def test_reset_cancels_the_demo_extra_yarn_only(demo: TestClient) -> None:
    """Terima benang (spec 2026-12-23): a Tambah benang after the bar's scan goes with Reset; one
    recorded without the bar stays."""

    def add(yarn: str, marked: bool) -> None:
        body = {
            "entry_id": str(uuid.uuid4()),
            "barcode": JOB,
            "yarn": yarn,
            "qty_g": 20,
            "reason_code": "MESIN",
            "demo": marked,
        }
        res = demo.post("/api/yarn/extras", json=body, headers=CSRF)
        assert res.status_code == 200, res.text

    add("NIGHT NAVY", True)
    add("RED PAPRIKA", False)
    assert demo.get(f"/api/demo/jobs/{JOB}").json()["demo_rows"] == 1
    out = demo.post(f"/api/demo/jobs/{JOB}/reset", headers=CSRF).json()
    assert (out["cancelled"], out["job"]["demo_rows"]) == (1, 0)
    job = demo.get(f"/api/yarn/jobs/{JOB}").json()
    assert [y["yarn"] for y in job["extras"]] == ["RED PAPRIKA"]


# ---- Per bagian (the user, 2026-12-25: "atur juga untuk demonya, itu perlu ditambahin juga
# statusnya"): a step whose cards name parts is moved part by part, with each part's own card.


def list_parts(*parts: str, style: str = "DEMO CREW", process: str = "KNIT") -> None:
    """The style's parts at a process (Pengaturan, Bagian per style)."""
    with get_engine().begin() as conn:
        for part in parts:
            conn.execute(
                sa.text(
                    "INSERT INTO style_parts (product_type, style, process_code, part, source)"
                    " VALUES ('SWEATER', norm_text(:s), :c, :p, 'admin')"
                ),
                {"s": style, "c": process, "p": part},
            )


def processing_card(breakdown: str, part: str, *, made: bool = True) -> str:
    """A KNIT card the Dropbox sync made from sheet PROCESSING (kanban_cards.apply)."""
    code = f"KNIT-{breakdown}"
    with get_engine().begin() as conn:
        if made:
            conn.execute(
                sa.text(
                    "INSERT INTO process_cards (code, process_code, part) VALUES (:c, 'KNIT', :p)"
                ),
                {"c": code, "p": part},
            )
        conn.execute(
            sa.text(
                "INSERT INTO kanban_part_cards (process_code, breakdown, code, part, created)"
                " VALUES ('KNIT', :b, :c, :p, :m)"
            ),
            {"b": breakdown, "c": code, "p": part, "m": made},
        )
    return code


def lanes(process_code: str = "KNIT") -> dict[str, tuple[int, int]]:
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT part, started_qty, finished_qty FROM part_progress"
                " WHERE barcode = :b AND process_code = :p"
            ),
            {"b": JOB, "p": process_code},
        ).all()
    return {r.part: (r.started_qty, r.finished_qty) for r in rows}


def knit(job: dict[str, Any]) -> dict[str, Any]:
    step: dict[str, Any] = job["steps"][0]
    assert step["process_code"] == "KNIT"
    return step


def by_part(job: dict[str, Any], **parts: tuple[int, int]) -> list[dict[str, Any]]:
    """target() with KNIT's parts as given (part names with _ for a space)."""
    steps = target(job)
    steps[0]["parts"] = [
        {"part": p["part"], "started": s, "finished": f}
        for p in knit(job)["parts"]
        for s, f in [parts.get(p["part"].replace(" ", "_"), (p["started"], p["finished"]))]
    ]
    return steps


def test_a_step_without_parts_keeps_the_whole_card(demo: TestClient) -> None:
    # Parts only where the kanban's PROCESSING names them (KNIT): QC's list is not split.
    list_parts("CC", process="QC")
    with get_engine().begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO process_cards (code, process_code, part) VALUES ('QC-CC', 'QC', 'CC')"
            )
        )
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    assert {len(s["parts"]) for s in job["steps"]} == {0}
    assert (knit(job)["whole_started"], knit(job)["whole_finished"]) == (0, 0)


def test_knit_is_set_per_part_of_the_style_with_each_parts_card(demo: TestClient) -> None:
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    list_parts("Badan depan", "Badan belakang")
    processing_card("BADAN DEPAN", "Badan depan")
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    # The sync's card first, else the part's shortest card; in the floor's order; on the list, so
    # a part not scanned yet holds the step back.
    assert knit(job)["parts"] == [
        {
            "part": "Badan depan",
            "card": "KNIT-BADAN DEPAN",
            "started": 0,
            "finished": 0,
            "counts": True,
        },
        {
            "part": "Badan belakang",
            "card": "RAJUT-BDN BLKNG",
            "started": 0,
            "finished": 0,
            "counts": True,
        },
    ]
    body = {
        "operator_badge": "1001",
        "steps": by_part(job, Badan_depan=(5, 5), Badan_belakang=(5, 3)),
        "sent": 0,
        "received": 0,
    }
    res = apply(demo, body)
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["written"] == 4  # MULAI + SELESAI per part
    assert lanes() == {"Badan depan": (5, 5), "Badan belakang": (5, 3)}
    # The step is its slowest part, as on the floor.
    assert (knit(out["job"])["started"], knit(out["job"])["finished"]) == (5, 3)
    assert [(p["part"], p["started"], p["finished"]) for p in knit(out["job"])["parts"]] == [
        ("Badan depan", 5, 5),
        ("Badan belakang", 5, 3),
    ]
    with get_engine().connect() as conn:
        rows = conn.execute(
            sa.text("SELECT part, action, qty FROM scan_events ORDER BY scanned_at")
        ).all()
    assert [tuple(r) for r in rows] == [
        ("Badan depan", "MULAI", 5),
        ("Badan depan", "SELESAI", 5),
        ("Badan belakang", "MULAI", 5),
        ("Badan belakang", "SELESAI", 3),
    ]
    # Reset takes every part back.
    res = demo.post(f"/api/demo/jobs/{JOB}/reset", headers=CSRF)
    assert res.json()["cancelled"] == 4
    assert set(lanes().values()) == {(0, 0)}
    assert (knit(res.json()["job"])["started"], knit(res.json()["job"])["finished"]) == (0, 0)


def test_a_style_without_a_list_gets_the_parts_of_processing(demo: TestClient) -> None:
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    processing_card("BADAN DEPAN", "Badan depan")
    processing_card("LENGAN", "Lengan", made=False)  # the admin's own card was kept
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    assert [(p["part"], p["card"], p["counts"]) for p in knit(job)["parts"]] == [
        ("Badan depan", "KNIT-BADAN DEPAN", False),
        ("Lengan", "RAJUT-LENGAN", False),
    ]
    # Only the parts scanned count, as on the floor without a list: Lengan left alone.
    body = {
        "operator_badge": "1001",
        "steps": by_part(job, Badan_depan=(2, 2)),
        "sent": 0,
        "received": 0,
    }
    res = apply(demo, body)
    assert res.status_code == 200, res.text
    assert (knit(res.json()["job"])["started"], knit(res.json()["job"])["finished"]) == (2, 2)
    # The scan taught the style its part, as a scan does.
    with get_engine().connect() as conn:
        learned = conn.scalars(sa.text("SELECT part FROM style_parts")).all()
    assert learned == ["Badan depan"]


def test_a_listed_part_without_a_card_keeps_the_whole_card(demo: TestClient) -> None:
    list_parts("Badan depan", "Saku")  # no card names Saku
    assert knit(demo.get(f"/api/demo/jobs/{JOB}").json())["parts"] == []


def test_the_whole_card_counts_as_every_part(demo: TestClient, st: Any) -> None:
    from tests.factories import scan

    list_parts("Badan depan", "Lengan")
    assert scan(demo, st["RAJUT"], JOB, "MULAI", qty=2, card="KNITTING")["result"] == "OK"
    step = knit(demo.get(f"/api/demo/jobs/{JOB}").json())
    assert (step["whole_started"], step["whole_finished"], step["started"]) == (2, 0, 2)


def test_part_targets_are_checked(demo: TestClient) -> None:
    from tests.factories import make_operator

    make_operator("1001", "Operator Satu")
    list_parts("Badan depan", "Lengan")
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    ok = {
        "operator_badge": "1001",
        "steps": by_part(job, Badan_depan=(3, 3)),
        "sent": 0,
        "received": 0,
    }
    assert apply(demo, ok).status_code == 200
    job = demo.get(f"/api/demo/jobs/{JOB}").json()
    whole = target(job)  # KNIT without its parts
    swapped = by_part(job)
    swapped[0]["parts"].reverse()
    for steps, code, words in (
        (by_part(job, Badan_depan=(2, 2)), "demo_backwards", "KNIT · Badan depan"),
        (by_part(job, Lengan=(2, 3)), "demo_finished_over_started", "KNIT · Lengan"),
        (by_part(job, Lengan=(6, 0)), "demo_over_qty", "KNIT · Lengan"),
        (whole, "demo_bad_steps", "Bagian"),
        (swapped, "demo_bad_steps", "Bagian"),
    ):
        res = apply(demo, {**ok, "steps": steps})
        assert (res.status_code, res.json()["error"]["code"]) == (422, code), res.text
        assert words in res.json()["error"]["message"]
    # Sending more than the slowest part finished: Lengan has none, so QC has nothing to send.
    res = apply(demo, {**ok, "steps": by_part(job), "sent": 1})
    assert res.json()["error"]["code"] == "demo_over_finished"
