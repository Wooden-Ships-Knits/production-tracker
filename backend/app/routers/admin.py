"""Admin API (admin login): lines, stations and their devices, routes, process cards, operators,
user accounts, products, targets, daily plans, API keys, settings."""

import json
import re
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app import changes
from app.clock import now_utc
from app.db import get_session
from app.deps import admin_required, get_setting
from app.errors import ApiError
from app.master_data import DEFAULT_SETTINGS, normalize_card
from app.models import (
    ApiKey,
    DailyPlan,
    HourlyTarget,
    Line,
    Operator,
    Process,
    ProcessCard,
    RouteStepRow,
    SettingRow,
    Station,
    StationDevice,
    User,
)
from app.routers.station import notify_station
from app.schemas import (
    CODE_PATTERN,
    AdminStation,
    ApiKeyCreated,
    ApiKeyIn,
    ApiKeyOut,
    CardIn,
    CardOut,
    DailyPlanIn,
    DailyPlanOut,
    ItemList,
    LineIn,
    LineOut,
    LinePatch,
    LineRef,
    OperatorAdmin,
    OperatorIn,
    OperatorPatch,
    PlanUpsertResult,
    ProcessIn,
    ProcessOut,
    ProcessPatch,
    RouteStepIn,
    RouteStepOut,
    RouteUpdate,
    SettingsOut,
    SettingsPatch,
    StationIn,
    StationPatch,
    TargetIn,
    TargetOut,
    UserAdmin,
    UserCreate,
    UserPatch,
)
from app.security import hash_password, hash_token, key_prefix, new_api_key
from app.summary import items_list

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(admin_required)])


def _line_out(line: Line) -> LineOut:
    return LineOut(id=line.id, code=line.code, name=line.name)


def _changed(session: Session, what: str) -> None:
    """Master data the dashboards show or count with changed (spec 2026-12-10)."""
    changes.record(session, "master", what=what)


def _require_process(session: Session, code: str) -> None:
    if session.get(Process, code) is None:
        raise ApiError(422, "unknown_process", f"Proses {code} tidak dikenal")


def _require_line(session: Session, line_id: int) -> Line:
    line = session.get(Line, line_id)
    if line is None:
        raise ApiError(422, "unknown_line", "Line tidak dikenal")
    return line


# ---- lines ------------------------------------------------------------------------------------


@router.get("/lines", response_model=list[LineOut])
def list_lines(session: Session = Depends(get_session)) -> list[LineOut]:
    return [_line_out(x) for x in session.scalars(select(Line).order_by(Line.id))]


@router.post("/lines", response_model=LineOut, status_code=201)
def create_line(body: LineIn, session: Session = Depends(get_session)) -> LineOut:
    if session.scalar(select(Line).where(Line.code == body.code)) is not None:
        raise ApiError(409, "line_exists", f"Line {body.code} sudah ada")
    line = Line(code=body.code, name=body.name)
    session.add(line)
    _changed(session, "line")
    session.commit()
    return _line_out(line)


@router.patch("/lines/{line_id}", response_model=LineOut)
def update_line(line_id: int, body: LinePatch, session: Session = Depends(get_session)) -> LineOut:
    line = session.get(Line, line_id)
    if line is None:
        raise ApiError(404, "line_not_found", "Line tidak ditemukan")
    if body.code and body.code != line.code:
        if session.scalar(select(Line).where(Line.code == body.code)) is not None:
            raise ApiError(409, "line_exists", f"Line {body.code} sudah ada")
        line.code = body.code
    if body.name:
        line.name = body.name
    _changed(session, "line")
    session.commit()
    return _line_out(line)


# ---- stations ---------------------------------------------------------------------------------


@router.get("/stations", response_model=list[AdminStation])
def list_stations(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    offline_after = timedelta(seconds=int(get_setting(session, "offline_after_seconds")))
    now = now_utc()
    rows = session.execute(
        text(
            "SELECT s.id, s.name, s.line_id, l.code AS line_code, s.process_code,"
            " pr.name AS process_name, s.default_action, s.active,"
            " dv.paired, dv.last_seen_at, dv.device_count"
            " FROM stations s JOIN lines l ON l.id = s.line_id"
            " LEFT JOIN processes pr ON pr.code = s.process_code"
            " CROSS JOIN LATERAL (SELECT count(*) > 0 AS paired,"
            "   max(d.last_seen_at) AS last_seen_at,"
            "   count(*) FILTER (WHERE d.last_seen_at >= :online_since) AS device_count"
            "   FROM station_devices d WHERE d.station_id = s.id) dv"
            " ORDER BY l.code, coalesce(pr.sort_order, 999), s.id"
        ),
        {"online_since": now - offline_after},
    ).all()
    return [{**r._asdict(), "online": r.device_count > 0} for r in rows]


def _station_out(session: Session, station_id: int) -> dict[str, Any]:
    return next(s for s in list_stations(session) if s["id"] == station_id)


@router.post("/stations", response_model=AdminStation, status_code=201)
def create_station(body: StationIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    _require_line(session, body.line_id)
    if body.process_code:
        _require_process(session, body.process_code)
    exists = session.scalar(
        select(Station).where(Station.line_id == body.line_id, Station.name == body.name)
    )
    if exists is not None:
        raise ApiError(409, "station_exists", f"Stasiun {body.name} sudah ada di line ini")
    station = Station(**body.model_dump())
    session.add(station)
    _changed(session, "station")
    session.commit()
    return _station_out(session, station.id)


def _get_station(session: Session, station_id: int) -> Station:
    station = session.get(Station, station_id)
    if station is None:
        raise ApiError(404, "station_not_found", "Stasiun tidak ditemukan")
    return station


@router.patch("/stations/{station_id}", response_model=AdminStation)
def update_station(
    station_id: int, body: StationPatch, session: Session = Depends(get_session)
) -> dict[str, Any]:
    station = _get_station(session, station_id)
    sent = body.model_fields_set
    if body.line_id is not None:
        _require_line(session, body.line_id)
        station.line_id = body.line_id
    if "process_code" in sent:
        if body.process_code:
            _require_process(session, body.process_code)
        station.process_code = body.process_code
    if "default_action" in sent:
        station.default_action = body.default_action
    if body.name is not None:
        station.name = body.name
    if body.active is not None:
        station.active = body.active
    _changed(session, "station")
    session.commit()
    return _station_out(session, station.id)


@router.delete("/stations/{station_id}/device", status_code=204)
def unpair_station(station_id: int, session: Session = Depends(get_session)) -> Response:
    """Remove every device of the station: each has to choose a station again on /scan."""
    station = _get_station(session, station_id)
    session.execute(delete(StationDevice).where(StationDevice.station_id == station.id))
    notify_station(session, station.id)
    session.commit()
    return Response(status_code=204)


# ---- processes and routes ---------------------------------------------------------------------


@router.get("/processes", response_model=list[ProcessOut])
def list_processes(session: Session = Depends(get_session)) -> list[ProcessOut]:
    rows = session.scalars(select(Process).order_by(Process.sort_order, Process.code))
    return [ProcessOut(code=p.code, name=p.name, sort_order=p.sort_order) for p in rows]


@router.post("/processes", response_model=ProcessOut, status_code=201)
def create_process(body: ProcessIn, session: Session = Depends(get_session)) -> ProcessOut:
    """A new process (swatch STAMP, say): then put it in a route and on a card. Its code is in
    every scan of it, so it cannot change later."""
    if session.get(Process, body.code) is not None:
        raise ApiError(409, "process_exists", f"Proses {body.code} sudah ada")
    order = body.sort_order
    if order is None:
        order = int(session.scalar(select(func.max(Process.sort_order))) or 0) + 10
    process = Process(code=body.code, name=body.name.strip(), sort_order=order)
    session.add(process)
    _changed(session, "process")
    session.commit()
    return ProcessOut(code=process.code, name=process.name, sort_order=process.sort_order)


@router.patch("/processes/{code}", response_model=ProcessOut)
def update_process(
    code: str, body: ProcessPatch, session: Session = Depends(get_session)
) -> ProcessOut:
    """Rename a process or move it in the display order (andon, admin). The code stays."""
    process = session.get(Process, code)
    if process is None:
        raise ApiError(404, "process_not_found", "Proses tidak ditemukan")
    if body.name is not None:
        process.name = body.name.strip()
    if body.sort_order is not None:
        process.sort_order = body.sort_order
    _changed(session, "process")
    session.commit()
    return ProcessOut(code=process.code, name=process.name, sort_order=process.sort_order)


def _route_out(session: Session, product_type: str) -> list[RouteStepOut]:
    rows = session.scalars(
        select(RouteStepRow)
        .where(RouteStepRow.product_type == product_type)
        .order_by(RouteStepRow.seq)
    )
    return [
        RouteStepOut(
            process_code=r.process_code,
            label=r.label,
            is_optional=r.is_optional,
            allow_rescan=r.allow_rescan,
            seq=r.seq,
        )
        for r in rows
    ]


@router.get("/routes", response_model=dict[str, list[RouteStepOut]])
def list_routes(session: Session = Depends(get_session)) -> dict[str, list[RouteStepOut]]:
    types = session.scalars(
        select(RouteStepRow.product_type).distinct().order_by(RouteStepRow.product_type.desc())
    )
    return {t: _route_out(session, t) for t in types}


@router.put("/routes/{product_type}", response_model=RouteUpdate)
def replace_route(
    product_type: str, steps: list[RouteStepIn], session: Session = Depends(get_session)
) -> RouteUpdate:
    """Replace a product type's route; the list order is the process order."""
    if not re.fullmatch(CODE_PATTERN, product_type):
        raise ApiError(422, "bad_product_type", "Tipe produk: huruf besar, angka, _")
    codes = [s.process_code for s in steps]
    if not steps:
        raise ApiError(422, "empty_route", "Alur tidak boleh kosong")
    if len(set(codes)) != len(codes):
        raise ApiError(422, "duplicate_process", "Satu proses hanya boleh sekali dalam alur")
    if all(s.is_optional for s in steps):
        raise ApiError(422, "no_mandatory_step", "Minimal satu tahap wajib")
    for code in codes:
        _require_process(session, code)
    session.execute(delete(RouteStepRow).where(RouteStepRow.product_type == product_type))
    for seq, step in enumerate(steps, start=1):
        session.add(RouteStepRow(product_type=product_type, seq=seq, **step.model_dump()))
    session.flush()
    off_route = session.scalar(
        text(
            "SELECT count(DISTINCT pp.barcode) FROM process_progress pp"
            " JOIN products p ON p.barcode = pp.barcode"
            " WHERE p.product_type = :t AND pp.process_code <> ALL(:codes)"
        ),
        {"t": product_type, "codes": codes},
    )
    _changed(session, "route")
    session.commit()
    return RouteUpdate(
        steps=_route_out(session, product_type), products_off_route=int(off_route or 0)
    )


# ---- process cards -------------------------------------------------------------------------


def _card_out(session: Session, card: ProcessCard) -> CardOut:
    process = session.get(Process, card.process_code)
    return CardOut(
        code=card.code,
        process_code=card.process_code,
        process_name=process.name if process else card.process_code,
        part=card.part,
        product_type=card.product_type,
    )


@router.get("/cards", response_model=list[CardOut])
def list_cards(session: Session = Depends(get_session)) -> list[CardOut]:
    return [
        _card_out(session, c)
        for c in session.scalars(select(ProcessCard).order_by(ProcessCard.code))
    ]


@router.put("/cards", response_model=CardOut)
def save_card(body: CardIn, session: Session = Depends(get_session)) -> CardOut:
    """Add or change a card. The code is stored as the scanner reads it, normalised. With a
    product type (SWATCH-QC), the card is refused for products of another type."""
    _require_process(session, body.process_code)
    product_type = (body.product_type or "").strip().upper() or None
    if product_type is not None and not session.scalar(
        select(RouteStepRow.product_type).where(RouteStepRow.product_type == product_type).limit(1)
    ):
        raise ApiError(422, "unknown_product_type", f"Tipe produk {product_type} tidak punya alur")
    code = normalize_card(body.code)
    card = session.get(ProcessCard, code) or ProcessCard(code=code)
    card.process_code = body.process_code
    card.part = (body.part or "").strip() or None
    card.product_type = product_type
    session.merge(card)
    _changed(session, "card")
    session.commit()
    saved = session.get(ProcessCard, code)
    assert saved is not None
    return _card_out(session, saved)


@router.delete("/cards/{code}", status_code=204)
def delete_card(code: str, session: Session = Depends(get_session)) -> Response:
    card = session.get(ProcessCard, normalize_card(code))
    if card is None:
        raise ApiError(404, "card_not_found", "Kartu tidak ditemukan")
    session.delete(card)
    _changed(session, "card")
    session.commit()
    return Response(status_code=204)


# ---- operators --------------------------------------------------------------------------------


def _operator_out(op: Operator) -> OperatorAdmin:
    return OperatorAdmin(
        id=op.id, badge_code=op.badge_code, name=op.name, nickname=op.nickname, active=op.active
    )


@router.get("/operators", response_model=list[OperatorAdmin])
def list_operators(
    search: str | None = None, session: Session = Depends(get_session)
) -> list[OperatorAdmin]:
    query = select(Operator).order_by(Operator.badge_code)
    if search:
        q = f"%{search.strip()}%"
        query = query.where(
            Operator.name.ilike(q) | Operator.badge_code.ilike(q) | Operator.nickname.ilike(q)
        )
    return [_operator_out(op) for op in session.scalars(query)]


@router.post("/operators", response_model=OperatorAdmin, status_code=201)
def create_operator(body: OperatorIn, session: Session = Depends(get_session)) -> OperatorAdmin:
    if session.scalar(select(Operator).where(Operator.badge_code == body.badge_code)):
        raise ApiError(409, "operator_exists", f"ID Karyawan {body.badge_code} sudah ada")
    op = Operator(**body.model_dump())
    session.add(op)
    _changed(session, "operator")
    session.commit()
    return _operator_out(op)


@router.patch("/operators/{operator_id}", response_model=OperatorAdmin)
def update_operator(
    operator_id: int, body: OperatorPatch, session: Session = Depends(get_session)
) -> OperatorAdmin:
    op = session.get(Operator, operator_id)
    if op is None:
        raise ApiError(404, "operator_not_found", "Operator tidak ditemukan")
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(op, field, value)
    _changed(session, "operator")
    session.commit()
    return _operator_out(op)


# ---- user accounts ----------------------------------------------------------------------------


def _user_out(session: Session, user: User) -> UserAdmin:
    line = session.get(Line, user.line_id) if user.line_id is not None else None
    return UserAdmin(
        id=user.id,
        username=user.username,
        name=user.name,
        role="admin" if user.role == "admin" else "leader",
        line=LineRef(id=line.id, code=line.code, name=line.name) if line else None,
        active=user.active,
    )


def _check_user_line(session: Session, role: str, line_id: int | None) -> int | None:
    """A line leader needs an existing line; an admin has none (they see every line)."""
    if role != "leader":
        return None
    if line_id is None:
        raise ApiError(422, "line_required", "Pilih line untuk leader")
    if session.get(Line, line_id) is None:
        raise ApiError(404, "line_not_found", "Line tidak ditemukan")
    return line_id


@router.get("/users", response_model=list[UserAdmin])
def list_users(session: Session = Depends(get_session)) -> list[UserAdmin]:
    users = session.scalars(select(User).order_by(User.role, User.name))
    return [_user_out(session, u) for u in users]


@router.post("/users", response_model=UserAdmin, status_code=201)
def create_user(body: UserCreate, session: Session = Depends(get_session)) -> UserAdmin:
    if body.username == "admin" or session.scalar(
        select(User).where(User.username == body.username)
    ):
        raise ApiError(409, "user_exists", f"Username {body.username} sudah dipakai")
    user = User(
        username=body.username,
        name=body.name.strip(),
        role=body.role,
        line_id=_check_user_line(session, body.role, body.line_id),
        password_hash=hash_password(body.password),
        active=True,
    )
    session.add(user)
    session.commit()
    return _user_out(session, user)


@router.patch("/users/{user_id}", response_model=UserAdmin)
def update_user(
    user_id: int, body: UserPatch, session: Session = Depends(get_session)
) -> UserAdmin:
    user = session.get(User, user_id)
    if user is None:
        raise ApiError(404, "user_not_found", "Pengguna tidak ditemukan")
    changes = body.model_dump(exclude_unset=True)
    if "name" in changes and body.name is not None:
        user.name = body.name.strip()
    if "role" in changes or "line_id" in changes:
        role = body.role or user.role
        line_id = body.line_id if "line_id" in changes else user.line_id
        user.role = role
        user.line_id = _check_user_line(session, role, line_id)
    if body.active is not None:
        user.active = body.active
    if body.password:
        user.password_hash = hash_password(body.password)
    session.commit()
    return _user_out(session, user)


# ---- products ---------------------------------------------------------------------------------


@router.get("/products", response_model=ItemList)
def list_products(
    search: str | None = None,
    status: str | None = None,
    product_type: str | None = None,
    season: str | None = None,
    collection: str | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    filters: dict[str, str | None] = {
        "product_type": product_type,
        "season": season,
        "collection": collection,
    }
    return items_list(session, filters, status=status, search=search, limit=limit, offset=offset)


# ---- targets and daily plans ------------------------------------------------------------------


@router.get("/targets", response_model=list[TargetOut])
def list_targets(
    line_id: int | None = None, session: Session = Depends(get_session)
) -> list[TargetOut]:
    query = select(HourlyTarget).order_by(HourlyTarget.line_id, HourlyTarget.process_code)
    if line_id is not None:
        query = query.where(HourlyTarget.line_id == line_id)
    return [
        TargetOut(line_id=x.line_id, process_code=x.process_code, qty_per_hour=x.qty_per_hour)
        for x in session.scalars(query)
    ]


@router.put("/targets/{line_id}", response_model=list[TargetOut])
def replace_targets(
    line_id: int, targets: list[TargetIn], session: Session = Depends(get_session)
) -> list[TargetOut]:
    if session.get(Line, line_id) is None:
        raise ApiError(404, "line_not_found", "Line tidak ditemukan")
    for target in targets:
        _require_process(session, target.process_code)
    session.execute(delete(HourlyTarget).where(HourlyTarget.line_id == line_id))
    for target in targets:
        session.add(HourlyTarget(line_id=line_id, **target.model_dump()))
    _changed(session, "target")
    session.commit()
    return list_targets(line_id, session)


@router.get("/daily-plans", response_model=list[DailyPlanOut])
def list_daily_plans(
    season: str | None = None,
    product_type: str | None = None,
    from_: date | None = Query(default=None, alias="from"),
    to: date | None = None,
    session: Session = Depends(get_session),
) -> list[DailyPlanOut]:
    query = select(DailyPlan).order_by(DailyPlan.plan_date, DailyPlan.product_type)
    if season:
        query = query.where(DailyPlan.season == season)
    if product_type:
        query = query.where(DailyPlan.product_type == product_type)
    if from_:
        query = query.where(DailyPlan.plan_date >= from_)
    if to:
        query = query.where(DailyPlan.plan_date <= to)
    return [
        DailyPlanOut(
            season=p.season,
            product_type=p.product_type,
            plan_date=p.plan_date,
            planned_qty=p.planned_qty,
        )
        for p in session.scalars(query)
    ]


@router.put("/daily-plans", response_model=PlanUpsertResult)
def upsert_daily_plans(
    plans: list[DailyPlanIn], session: Session = Depends(get_session)
) -> PlanUpsertResult:
    upserted = deleted = 0
    for plan in plans:
        key = (plan.season, plan.product_type, plan.plan_date)
        if plan.planned_qty is None:
            row = session.get(DailyPlan, key)
            if row is not None:
                session.delete(row)
                deleted += 1
            continue
        session.merge(
            DailyPlan(
                season=plan.season,
                product_type=plan.product_type,
                plan_date=plan.plan_date,
                planned_qty=plan.planned_qty,
            )
        )
        upserted += 1
    _changed(session, "daily_plan")
    session.commit()
    return PlanUpsertResult(upserted=upserted, deleted=deleted)


# ---- API keys ---------------------------------------------------------------------------------


@router.get("/api-keys", response_model=list[ApiKeyOut])
def list_api_keys(session: Session = Depends(get_session)) -> list[ApiKeyOut]:
    return [
        ApiKeyOut(
            id=k.id,
            name=k.name,
            key_prefix=k.key_prefix,
            created_at=k.created_at,
            last_used_at=k.last_used_at,
            revoked_at=k.revoked_at,
        )
        for k in session.scalars(select(ApiKey).order_by(ApiKey.id.desc()))
    ]


@router.post("/api-keys", response_model=ApiKeyCreated, status_code=201)
def create_api_key(body: ApiKeyIn, session: Session = Depends(get_session)) -> ApiKeyCreated:
    key = new_api_key()
    row = ApiKey(name=body.name, key_prefix=key_prefix(key), key_hash=hash_token(key))
    session.add(row)
    session.commit()
    return ApiKeyCreated(id=row.id, name=row.name, key=key, key_prefix=row.key_prefix)


@router.delete("/api-keys/{key_id}", status_code=204)
def revoke_api_key(key_id: int, session: Session = Depends(get_session)) -> Response:
    row = session.get(ApiKey, key_id)
    if row is None:
        raise ApiError(404, "api_key_not_found", "API key tidak ditemukan")
    if row.revoked_at is None:
        row.revoked_at = now_utc()
        session.commit()
    return Response(status_code=204)


# ---- settings ---------------------------------------------------------------------------------


def _settings_out(session: Session) -> SettingsOut:
    values = {key: get_setting(session, key) for key in DEFAULT_SETTINGS}
    return SettingsOut(**values)


@router.get("/settings", response_model=SettingsOut)
def read_settings(session: Session = Depends(get_session)) -> SettingsOut:
    return _settings_out(session)


@router.patch("/settings", response_model=SettingsOut)
def update_settings(body: SettingsPatch, session: Session = Depends(get_session)) -> SettingsOut:
    for key, value in body.model_dump(exclude_none=True).items():
        row = session.get(SettingRow, key)
        if row is None:
            session.add(SettingRow(key=key, value=value))
        else:
            row.value = json.loads(json.dumps(value))
    _changed(session, "setting")
    session.commit()
    return _settings_out(session)
