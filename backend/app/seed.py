"""Demo data for a local walkthrough: `python -m app.seed demo`.

Dummy F27 products (both types, SY and Wholesale) with a kanban target day (HARI, the daily plan)
from a week ago to two weeks ahead, operators 1001-1010, hourly targets and a few hundred
confirmed scans pushed through the real scan engine: process cards,
quantities, warehouse deliveries in parts (e.g. 6/8) and one worker's unfinished work from
yesterday (paused overnight). Plus one API key printed once, and a login for the line leader of
PARWATI (username and password below). Real data comes from the admin import instead. Running it
twice does nothing the second time.
"""

import random
import sys
import uuid
from collections.abc import Iterable
from datetime import datetime, time, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import app_tz, now_utc, today_local
from app.db import session_factory
from app.importer import channel_of
from app.models import (
    ApiKey,
    HourlyTarget,
    Line,
    Operator,
    OperatorEvent,
    Order,
    Product,
    Station,
    User,
)
from app.routing import load_route
from app.scans import process_scan
from app.schemas import ScanRequest
from app.security import hash_password, hash_token, key_prefix, new_api_key
from app.shipment import CATEGORIES
from app.yarn_needs import keep, yarn_columns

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
ACCOUNTS = ["SY", "SAMPLE WH0", "WH0"]
# Station and process card used for each process in the demo (seeded stations of PARWATI).
STATION_FOR = {
    "KNIT": ("RAJUT", "RAJUT-BDN DPN"),
    "LINKING": ("LINKING", "LINKING"),
    "FIN": ("FINISHING", "FINISHING"),
    "EMBRO": ("EMBRO", "EMBRO"),
    "QC": ("QC", "QC"),
    "QC_FINAL": ("QC FINAL", "QC FINAL"),
    "ST5": ("ST5", "GUDANG"),
}
OVERNIGHT_BADGE = "1009"
# HR's POSITION of operators 1001-1010 (their column in Kapasitas line); None, or one without a
# section (Cek Pola): the column of their first scan of the day.
DEMO_POSITIONS = (
    "Prod - Knitter Regular",
    "Prod - Knitter Brother",
    "Prod - Linker",
    "Prod - Finisher",
    "Prod - QC CC",
    "Prod - Team Leader Asst / Knitter Brother",
    "Prod - Steamer",
    "Prod - Cek Pola",
    None,
    None,
)
# Demo login of the PARWATI line leader (local walkthrough only; real accounts: Admin > Pengguna).
DEMO_LEADER_USERNAME = "parwati"
DEMO_LEADER_PASSWORD = "parwati-demo"


def seed_demo() -> None:
    rng = random.Random(27)
    with session_factory()() as session:
        _demo_leader(session)
        if session.scalar(select(Product.barcode).where(Product.barcode.like("99%")).limit(1)):
            orders, yarns = _demo_orders(session), _demo_yarns(session)
            print(
                f"Demo data already present; {orders} shipment orders and the yarns of {yarns}"
                " jobs added."
                if orders or yarns
                else "Demo data already present, nothing to do."
            )
            return
        line = session.scalar(select(Line).where(Line.code == "PARWATI"))
        assert line is not None, "run the migrations first"

        for i in range(1, 11):
            badge = str(1000 + i)
            if session.scalar(select(Operator).where(Operator.badge_code == badge)) is None:
                session.add(
                    Operator(
                        badge_code=badge,
                        name=f"Operator {i}",
                        line_id=line.id,
                        position=DEMO_POSITIONS[i - 1],
                    )
                )

        products: list[Product] = []
        n = 0
        for c_index, collection in enumerate(COLLECTIONS):
            for kind, count in (("SWATCH", 25), ("SWEATER", 15)):
                for _ in range(count):
                    n += 1
                    rep_index = n % len(REPS)
                    so = f"SO-DEMO-{c_index * len(REPS) + rep_index + 1:04d}"
                    account = ACCOUNTS[n % len(ACCOUNTS)]
                    products.append(
                        Product(
                            barcode=f"99{n:011d}",
                            product_type=kind,
                            so_number=so,
                            product_code=("SWATCH" if kind == "SWATCH" else "K") + f"DEMO{n:03d}",
                            style=rng.choice(STYLES),
                            color=rng.choice(COLORS),
                            size=None if kind == "SWATCH" else rng.choice(SIZES),
                            qty=1 if kind == "SWATCH" else rng.choice([1, 1, 2, 4, 8]),
                            account=account,
                            channel=channel_of(account),
                            season="F27",
                            collection=collection,
                            rep_name=REPS[rep_index],
                            line_id=line.id,
                            # the kanban's HARI: every daily target is the pieces due that day
                            target_date=today_local() + timedelta(days=n % 22 - 7),
                        )
                    )
        for product in products:
            product.kanban_cells = _yarn_cells(product)
        session.add_all(products)
        session.flush()
        _keep_yarns(session, products)

        for process, qty in (("KNIT", 40), ("FIN", 35), ("QC_FINAL", 30), ("ST5", 30)):
            session.merge(HourlyTarget(line_id=line.id, process_code=process, qty_per_hour=qty))
        key = new_api_key()
        session.add(
            ApiKey(name="demo dashboard", key_prefix=key_prefix(key), key_hash=hash_token(key))
        )
        session.commit()

        stations = {s.name: s for s in session.scalars(select(Station))}
        scans = _demo_scans(session, products, stations, rng)
        scans += _overnight_work(session, products, stations)
        orders = _demo_orders(session)
        print(
            f"Demo: {len(products)} products, {orders} shipment orders, 10 operators,"
            f" {scans} scans."
        )
        print(f"Demo API key (shown once): {key}")


def _demo_leader(session: Session) -> None:
    """The line leader of PARWATI can log in (only made once; never overwrites a password)."""
    if session.scalar(select(User).where(User.username == DEMO_LEADER_USERNAME)) is not None:
        return
    line = session.scalar(select(Line).where(Line.code == "PARWATI"))
    if line is None:
        return
    session.add(
        User(
            username=DEMO_LEADER_USERNAME,
            name="Parwati",
            role="leader",
            line_id=line.id,
            password_hash=hash_password(DEMO_LEADER_PASSWORD),
        )
    )
    session.commit()
    print(f"Demo leader login: {DEMO_LEADER_USERNAME} (password in app/seed.py)")


def _yarn_cells(product: Product) -> dict[str, str]:
    """A made-up list of materials for a demo job, in the kanban's BOM columns (app/yarn_needs.py):
    its colour's yarn, a second yarn, and buttons on a sweater. Kilograms for the whole job."""
    swatch = product.product_type == "SWATCH"
    main, second = (Decimal("0.012"), Decimal("0.004")) if swatch else ("0.245", "0.068")
    cells = {
        "QTY": str(product.qty),
        "PRODUCT: BOM1 GAVE/EXTRA": f"YDM DEMO {product.color}",
        "BOM1TTL": str(Decimal(main) * product.qty),
        "PRODUCT: BOM2 GAVE/EXTRA": "YDM DEMO MOHAIR WHITE",
        "BOM2TTL": str(Decimal(second) * product.qty),
    }
    if not swatch:
        cells["PRODUCT: BOM3 GAVE/EXTRA"] = "XBP DEMO BUTTON 15MM"
        cells["BOM3TTL"] = str(5 * product.qty)
    return cells


def _demo_yarns(session: Session) -> int:
    """The demo jobs without kanban cells get their made-up yarns (Terima benang)."""
    jobs = session.scalars(
        select(Product).where(
            Product.barcode.like("99%"),
            Product.so_number.like("SO-DEMO-%"),
            Product.kanban_cells.is_(None),
        )
    ).all()
    for product in jobs:
        product.kanban_cells = _yarn_cells(product)
    _keep_yarns(session, jobs)
    session.commit()
    return len(jobs)


def _keep_yarns(session: Session, products: Iterable[Product]) -> None:
    """As a kanban upload that carries the yarn columns."""
    sheets = {p.barcode: yarn_columns(p.kanban_cells) for p in products}
    keep(session, {code: cells for code, cells in sheets.items() if cells}, None)


def _demo_orders(session: Session) -> int:
    """A shipment plan for the demo sweaters: one order per SO + style + color + size, its qty the
    jobs' total, shipment dates from yesterday to five days ahead (some only a target date, K).
    Only when there is no plan yet."""
    if session.scalar(select(Order.id).limit(1)) is not None:
        return 0
    groups: dict[str, list[Product]] = {}
    for p in session.scalars(
        select(Product)
        .where(Product.barcode.like("99%"), Product.product_type == "SWEATER")
        .order_by(Product.barcode)
    ):
        groups.setdefault(p.order_key or "", []).append(p)
    today = today_local()
    for i, jobs in enumerate(groups.values()):
        first = jobs[0]
        day = today + timedelta(days=(-1, 0, 0, 1, 2, 3, 5)[i % 7])
        category = CATEGORIES[i % 5]
        session.add(
            Order(
                so_number=first.so_number or "",
                style=first.style or "",
                color=first.color,
                size=first.size,
                line_name="PARWATI",
                client=None if first.channel == "SY" else "DEMO CLIENT",
                channel=first.channel,
                category=category,
                category_raw=category,
                order_qty=sum(p.qty for p in jobs),
                ship_date=None if i % 4 == 3 else day,
                target_date=day,
            )
        )
    session.commit()
    return len(groups)


def _scan(
    session: Session,
    station: Station,
    barcode: str,
    action: str,
    at: datetime,
    badge: str,
    *,
    qty: int | None = None,
    card: str | None = None,
) -> None:
    """One scan as the kiosk sends it after the line leader confirmed it."""
    process_scan(
        session,
        station,
        ScanRequest(
            scan_id=uuid.uuid4(),
            barcode=barcode,
            station_id=station.id,
            action=action,
            qty=qty,
            process_card=card,
            scanned_at=at,
            confirmed_at=min(now_utc(), at + timedelta(minutes=3)),
            operator_badge=badge,
        ),
    )


def _demo_scans(
    session: Session, products: list[Product], stations: dict[str, Station], rng: random.Random
) -> int:
    """Walk each product some way along its route over the last 8 hours."""
    start = now_utc() - timedelta(hours=8)
    count = 0
    for product in products[:-3]:  # the last three are for _overnight_work
        route = load_route(session, product.product_type)
        assert route is not None
        line_steps = [s for s in route.steps if s.process_code in STATION_FOR]
        if product.product_type == "SWEATER" and rng.random() > 0.2:
            line_steps = [s for s in line_steps if s.process_code != "EMBRO"]
        if product.product_type == "SWATCH":
            line_steps = [s for s in line_steps if s.process_code != "EMBRO"]
        reach = rng.choice(range(len(line_steps) + 1))
        at = start + timedelta(minutes=rng.randint(0, 120))
        for index, step in enumerate(line_steps[:reach]):
            name, card = STATION_FOR[step.process_code]
            station = stations[name]
            badge = str(rng.randint(1001, 1008))
            last = index == reach - 1
            at += timedelta(minutes=rng.randint(3, 35))
            if at > now_utc():
                return count
            if step.process_code == "ST5":
                # The warehouse receives bigger bundles in parts; sometimes not all yet.
                parts = [product.qty]
                if product.qty >= 4:
                    parts = [product.qty // 4, product.qty // 2, product.qty - 3 * product.qty // 4]
                    if rng.random() < 0.5:
                        parts = parts[:-1]
                for qty in parts:
                    _scan(
                        session, station, product.barcode, "SELESAI", at, badge, qty=qty, card=card
                    )
                    at += timedelta(minutes=rng.randint(10, 40))
                    count += 1
                continue
            if last and rng.random() < 0.3:
                # Still in progress: part of the bundle taken.
                taken = max(1, product.qty // 2) if rng.random() < 0.5 else product.qty
                _scan(session, station, product.barcode, "MULAI", at, badge, qty=taken, card=card)
                count += 1
                continue
            if rng.random() < 0.4:
                _scan(session, station, product.barcode, "MULAI", at, badge, card=card)
                at += timedelta(minutes=rng.randint(3, 35))
                count += 1
                if at > now_utc():
                    return count
            _scan(session, station, product.barcode, "SELESAI", at, badge, card=card)
            count += 1
    # A few rejected scans so the feed shows reasons too.
    rajut = stations["RAJUT"]
    for barcode in ("8108791480909", "99999999999"):
        at = now_utc() - timedelta(minutes=rng.randint(1, 30))
        _scan(session, rajut, barcode, "SELESAI", at, "1001", card="RAJUT-BDN DPN")
        count += 1
    return count


def _overnight_work(session: Session, products: list[Product], stations: dict[str, Station]) -> int:
    """Worker 1009 took three bundles at 15.30 yesterday and went home at 16.40: the work is
    paused overnight and continues when they scan their NIK again."""
    yesterday = today_local() - timedelta(days=1)
    tz = app_tz()
    rajut = stations["RAJUT"]
    count = 0
    for minute, product in enumerate(products[-3:]):
        at = datetime.combine(yesterday, time(15, 30 + minute), tzinfo=tz)
        _scan(session, rajut, product.barcode, "MULAI", at, OVERNIGHT_BADGE, card="RAJUT-LENGAN")
        count += 1
    session.add(
        OperatorEvent(
            event_id=uuid.uuid4(),
            operator_badge=OVERNIGHT_BADGE,
            station_id=rajut.id,
            kind="LOGOUT",
            at=datetime.combine(yesterday, time(16, 40), tzinfo=tz),
        )
    )
    session.commit()
    return count


if __name__ == "__main__":
    if sys.argv[1:] != ["demo"]:
        sys.exit("usage: python -m app.seed demo")
    seed_demo()
