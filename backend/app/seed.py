"""Demo data for a local walkthrough: `python -m app.seed demo`.

Dummy F27 products (both types), operators 1001-1010, hourly targets, daily plans and a few
hundred scans pushed through the real scan engine, plus one API key printed once. Real data
comes from the admin import instead. Running it twice does nothing the second time.
"""

import random
import sys
import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import now_utc, today_local
from app.db import session_factory
from app.models import ApiKey, DailyPlan, HourlyTarget, Line, Operator, Product, Station
from app.routing import load_route
from app.scans import process_scan
from app.schemas import ScanRequest
from app.security import hash_token, key_prefix, new_api_key

COLLECTIONS = ["ESSENTIALS COTTON", "ESSENTIALS GRASSY", "LUXE", "FALL", "GAME DAY"]
REPS = [f"REP {c}" for c in "ABCDEFG"]
STYLES = [
    "DEMO CREW CHUNKY",
    "DEMO CARDI COTTON",
    "DEMO MOCK NECK CHUNKY",
    "DEMO ROLLNECK CHUNKY",
    "DEMO RAGLAN COTTON",
]
COLORS = ["NIGHT NAVY", "PURE SNOW", "RED GINGER", "KALE GREEN", "ALMOND BUTTER"]
SIZES = ["X/S", "S/M", "M/L", "X/L"]
# Station that scans each process in the demo (seeded stations of line PARWATI).
STATION_FOR = {
    "KNIT": "RAJUT",
    "LINKING": "LINKING",
    "FIN": "FINISHING",
    "EMBRO": "EMBRO",
    "QC": "QC",
    "QC_FINAL": "QC FINAL",
    "ST5": "ST5",
}


def seed_demo() -> None:
    rng = random.Random(27)
    with session_factory()() as session:
        if session.scalar(select(Product.barcode).where(Product.barcode.like("99%")).limit(1)):
            print("Demo data already present, nothing to do.")
            return
        line = session.scalar(select(Line).where(Line.code == "PARWATI"))
        assert line is not None, "run the migrations first"

        for i in range(1, 11):
            badge = str(1000 + i)
            if session.scalar(select(Operator).where(Operator.badge_code == badge)) is None:
                session.add(Operator(badge_code=badge, name=f"Operator {i}", line_id=line.id))

        products: list[Product] = []
        n = 0
        for c_index, collection in enumerate(COLLECTIONS):
            for kind, count in (("SWATCH", 25), ("SWEATER", 15)):
                for _ in range(count):
                    n += 1
                    rep_index = n % len(REPS)
                    so = f"SO-DEMO-{c_index * len(REPS) + rep_index + 1:04d}"
                    products.append(
                        Product(
                            barcode=f"99{n:011d}",
                            product_type=kind,
                            so_number=so,
                            product_code=("SWATCH" if kind == "SWATCH" else "K") + f"DEMO{n:03d}",
                            style=rng.choice(STYLES),
                            color=rng.choice(COLORS),
                            size=None if kind == "SWATCH" else rng.choice(SIZES),
                            qty=1,
                            season="F27",
                            collection=collection,
                            rep_name=REPS[rep_index],
                            line_id=line.id,
                        )
                    )
        session.add_all(products)

        for process, qty in (("KNIT", 40), ("FIN", 35), ("QC_FINAL", 30), ("ST5", 30)):
            session.merge(HourlyTarget(line_id=line.id, process_code=process, qty_per_hour=qty))
        today = today_local()
        for offset in range(-7, 15):
            day = today + timedelta(days=offset)
            if day.weekday() == 6:  # Sunday
                continue
            for kind, qty in (("SWATCH", 12), ("SWEATER", 6)):
                session.merge(
                    DailyPlan(season="F27", product_type=kind, plan_date=day, planned_qty=qty)
                )
        key = new_api_key()
        session.add(
            ApiKey(name="demo dashboard", key_prefix=key_prefix(key), key_hash=hash_token(key))
        )
        session.commit()

        stations = {s.name: s for s in session.scalars(select(Station))}
        scans = _demo_scans(session, products, stations, rng)
        print(f"Demo: {len(products)} products, 10 operators, {scans} scans.")
        print(f"Demo API key (shown once): {key}")


def _demo_scans(
    session: Session, products: list[Product], stations: dict[str, Station], rng: random.Random
) -> int:
    """Walk each product some way along its route over the last 8 hours."""
    start = now_utc() - timedelta(hours=8)
    count = 0
    for product in products:
        route = load_route(session, product.product_type)
        assert route is not None
        line_steps = [s for s in route.steps if s.process_code in STATION_FOR]
        if product.product_type == "SWEATER" and rng.random() > 0.2:
            line_steps = [s for s in line_steps if s.process_code != "EMBRO"]
        if product.product_type == "SWATCH":
            line_steps = [s for s in line_steps if s.process_code != "EMBRO"]
        reach = rng.choice(range(len(line_steps) + 1))
        at = start + timedelta(minutes=rng.randint(0, 120))
        badge = str(rng.randint(1001, 1010))
        for index, step in enumerate(line_steps[:reach]):
            station = stations[STATION_FOR[step.process_code]]
            actions = ["MULAI", "SELESAI"] if rng.random() < 0.4 else ["SELESAI"]
            last = index == reach - 1
            if last and rng.random() < 0.3:
                actions = ["MULAI"]  # still in progress
            for action in actions:
                at += timedelta(minutes=rng.randint(3, 35))
                if at > now_utc():
                    return count
                process_scan(
                    session,
                    station,
                    ScanRequest(
                        scan_id=uuid.uuid4(),
                        barcode=product.barcode,
                        station_id=station.id,
                        action=action,
                        scanned_at=at,
                        operator_badge=badge,
                    ),
                )
                count += 1
    # A few rejected scans so the feed shows reasons too.
    rajut = stations["RAJUT"]
    for barcode in ("8108791480909", "99999999999", products[0].barcode):
        process_scan(
            session,
            rajut,
            ScanRequest(
                scan_id=uuid.uuid4(),
                barcode=barcode,
                station_id=rajut.id,
                action="SELESAI",
                scanned_at=now_utc() - timedelta(minutes=rng.randint(1, 30)),
                operator_badge="1001",
            ),
        )
        count += 1
    return count


if __name__ == "__main__":
    if sys.argv[1:] != ["demo"]:
        sys.exit("usage: python -m app.seed demo")
    seed_demo()
