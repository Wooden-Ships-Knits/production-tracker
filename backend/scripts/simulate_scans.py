"""Scan → dashboard latency check (brief: < 1 second).

Logs in as admin, makes a throwaway SIMULATOR station (never scans at a real one), imports a
few SIM products, opens the SSE stream, sends scans and times each one until its `scan` event
arrives, then removes the station and its test scans again. Exits non-zero when the slowest one
takes a second or more. Stations have no admin API (and no "inactive" any more), so the station
is made and removed straight in the database: run it inside the backend container (make simulate).

    python -m scripts.simulate_scans --base http://localhost:8000 --count 20
"""

import argparse
import http.client
import json
import os
import statistics
import sys
import threading
import time
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import text

from app import changes
from app.db import session_factory

CSRF = {"X-Requested-With": "fetch"}


class Client:
    def __init__(self, base: str) -> None:
        parts = urlsplit(base)
        self.host = parts.hostname or "localhost"
        self.port = parts.port or (443 if parts.scheme == "https" else 80)
        self.https = parts.scheme == "https"
        self.cookie = ""

    def connect(self, timeout: float = 10) -> http.client.HTTPConnection:
        cls = http.client.HTTPSConnection if self.https else http.client.HTTPConnection
        return cls(self.host, self.port, timeout=timeout)

    def call(
        self, method: str, path: str, body: Any = None, headers: dict[str, str] | None = None
    ) -> tuple[int, Any]:
        conn = self.connect()
        all_headers = {"Content-Type": "application/json", **CSRF, **(headers or {})}
        if self.cookie:
            all_headers["Cookie"] = self.cookie
        payload: bytes | str | None = body if isinstance(body, bytes) else None
        if payload is None and body is not None:
            payload = json.dumps(body)
        conn.request(method, path, body=payload, headers=all_headers)
        res = conn.getresponse()
        raw = res.read()
        cookie = res.getheader("set-cookie")
        if cookie:
            self.cookie = cookie.split(";", 1)[0]
        conn.close()
        data = json.loads(raw) if raw and raw[:1] in (b"{", b"[") else raw
        return res.status, data


def upload_csv(client: Client, path: str, name: str, text: str) -> Any:
    boundary = uuid.uuid4().hex
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
        f"Content-Type: text/csv\r\n\r\n{text}\r\n--{boundary}--\r\n"
    ).encode()
    status, data = client.call(
        "POST", path, body, {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    )
    if status != 200:
        sys.exit(f"import failed: {status} {data!r}")
    return data


# Everything a run leaves behind: the station, its devices, its scans (append-only, so the trigger
# is off for this one delete, inside the transaction) and the SIM jobs scanned nowhere else.
# Migration 0017 removed an older SIMULATOR the same way.
_REMOVE_SIMULATOR = [
    "CREATE TEMP TABLE sim_stations ON COMMIT DROP AS"
    " SELECT id FROM stations WHERE name = 'SIMULATOR'",
    "CREATE TEMP TABLE sim_barcodes ON COMMIT DROP AS"
    " SELECT DISTINCT e.barcode FROM scan_events e"
    " WHERE e.station_id IN (SELECT id FROM sim_stations) AND NOT EXISTS ("
    "   SELECT 1 FROM scan_events o WHERE o.barcode = e.barcode"
    "   AND o.station_id NOT IN (SELECT id FROM sim_stations))",
    "ALTER TABLE scan_events DISABLE TRIGGER scan_events_append_only",
    "DELETE FROM scan_events WHERE station_id IN (SELECT id FROM sim_stations)",
    "ALTER TABLE scan_events ENABLE TRIGGER scan_events_append_only",
    "DELETE FROM work_lots WHERE station_id IN (SELECT id FROM sim_stations)",
    "DELETE FROM operator_events WHERE station_id IN (SELECT id FROM sim_stations)",
    "DELETE FROM process_progress WHERE barcode IN (SELECT barcode FROM sim_barcodes)",
    "DELETE FROM products p WHERE p.barcode IN (SELECT barcode FROM sim_barcodes)"
    " AND NOT EXISTS (SELECT 1 FROM warehouse_events w WHERE w.barcode = p.barcode)"
    " AND NOT EXISTS (SELECT 1 FROM st5_transfers t WHERE t.barcode = p.barcode)",
    "DELETE FROM stations WHERE id IN (SELECT id FROM sim_stations)",
]


def remove_simulator() -> None:
    with session_factory()() as session:
        for statement in _REMOVE_SIMULATOR:
            session.execute(text(statement))
        changes.record(session, "master", what="station")
        session.commit()


def simulator_station(line: str) -> int:
    """A fresh SIMULATOR station on the line (one left by a run that broke off goes first)."""
    remove_simulator()
    with session_factory()() as session:
        station_id = session.scalar(
            text(
                "INSERT INTO stations (line_id, process_code, name)"
                " SELECT id, 'KNIT', 'SIMULATOR' FROM lines WHERE code = :line RETURNING id"
            ),
            {"line": line},
        )
        if station_id is None:
            sys.exit(f"unknown line {line}")
        changes.record(session, "master", what="station")
        session.commit()
        return int(station_id)


def listen(client: Client, line: str, received: dict[str, float], ready: threading.Event) -> None:
    conn = client.connect(timeout=30)
    conn.request(
        "GET",
        f"/api/v1/stream?line={line}",
        headers={"Cookie": client.cookie, "Accept": "text/event-stream"},
    )
    res = conn.getresponse()
    if res.status != 200:
        print(f"stream refused: {res.status}", file=sys.stderr)
        ready.set()
        return
    ready.set()
    event = ""
    while True:
        line_bytes = res.readline()
        if not line_bytes:
            return
        decoded = line_bytes.decode().rstrip("\n")
        if decoded.startswith("event: "):
            event = decoded[7:]
        elif decoded.startswith("data: ") and event == "scan":
            scan_id = json.loads(decoded[6:])["scan_id"]
            received.setdefault(scan_id, time.perf_counter())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://localhost:8000")
    parser.add_argument("--password", default=os.environ.get("ADMIN_PASSWORD", "admin"))
    parser.add_argument("--line", default="PARWATI")
    parser.add_argument("--count", type=int, default=20)
    args = parser.parse_args()

    client = Client(args.base)
    status, _ = client.call(
        "POST", "/api/auth/login", {"username": "admin", "password": args.password}
    )
    if status != 200:
        sys.exit("admin login failed (check --password / ADMIN_PASSWORD)")

    station_id = simulator_station(args.line)
    try:
        return run(client, args, station_id)
    finally:
        remove_simulator()


def run(client: Client, args: argparse.Namespace, station_id: int) -> int:
    _, claimed = client.call("POST", f"/api/stations/{station_id}/claim")
    token = claimed["device_token"]

    run = f"{int(time.time()) % 100000:05d}"
    barcodes = [f"SIM{run}{i:03d}" for i in range(args.count)]
    # No line on SIM products: they stay out of the line's WIP and summaries.
    rows = "\n".join(f"{b},SWEATER,SIM,SIM,SIMULATED CREW,GREY,S/M,1,SIM,SIM,," for b in barcodes)
    upload_csv(
        client,
        "/api/admin/import/products",
        "sim.csv",
        "barcode,product_type,so_number,product_code,style,color,size,qty,season,collection,"
        f"rep_name,line\n{rows}\n",
    )

    received: dict[str, float] = {}
    ready = threading.Event()
    threading.Thread(target=listen, args=(client, args.line, received, ready), daemon=True).start()
    ready.wait(5)
    time.sleep(0.3)

    sent: dict[str, float] = {}
    for barcode in barcodes:
        scan_id = str(uuid.uuid4())
        sent[scan_id] = time.perf_counter()
        status, body = client.call(
            "POST",
            "/api/scans",
            {
                "scan_id": scan_id,
                "barcode": barcode,
                "station_id": station_id,
                "action": "SELESAI",
                "process_card": "KNITTING",
                "scanned_at": datetime.now(UTC).isoformat(),
                "operator_badge": None,
            },
            {"Authorization": f"Bearer {token}"},
        )
        if status != 200 or body["result"] != "OK":
            print(f"scan {barcode}: {status} {body!r}", file=sys.stderr)
        time.sleep(0.05)

    deadline = time.time() + 5
    while time.time() < deadline and len(received.keys() & sent.keys()) < len(sent):
        time.sleep(0.05)

    latencies = sorted((received[k] - sent[k]) * 1000 for k in sent if k in received)
    missing = len(sent) - len(latencies)
    if not latencies:
        print("no scan events arrived on the stream")
        return 1
    p95 = latencies[max(0, int(len(latencies) * 0.95) - 1)]
    print(
        f"{len(latencies)}/{len(sent)} scans streamed; latency ms: "
        f"p50 {statistics.median(latencies):.0f}, p95 {p95:.0f}, max {latencies[-1]:.0f}"
    )
    if missing or latencies[-1] >= 1000:
        print("FAIL: target is every scan on the dashboard in < 1 s")
        return 1
    print("OK: every scan reached the stream in < 1 s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
