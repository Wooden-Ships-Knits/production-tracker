"""Request/response models. Mirrored by hand in frontend/src/lib/api.ts: change both together."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Action = Literal["MULAI", "SELESAI"]

# ---- station -------------------------------------------------------------------------------


class LineRef(BaseModel):
    id: int
    code: str
    name: str


class ProcessRef(BaseModel):
    code: str
    name: str


class StationSettings(BaseModel):
    debounce_seconds: int
    heartbeat_seconds: int = 30


class StationConfig(BaseModel):
    id: int
    name: str
    line: LineRef
    process: ProcessRef
    # Label of this station's process per product type (STATUS Persection value).
    labels: dict[str, str]
    settings: StationSettings


class PairRequest(BaseModel):
    pairing_code: str = Field(pattern=r"^\d{6}$")


class PairResponse(BaseModel):
    device_token: str
    station: StationConfig


class HeartbeatRequest(BaseModel):
    queue_length: int = Field(default=0, ge=0)
    operator_badge: str | None = Field(default=None, max_length=32)
    mode: Action | None = None
    app_version: str | None = Field(default=None, max_length=32)


class ServerTime(BaseModel):
    server_time: datetime


class OperatorOut(BaseModel):
    id: int
    badge_code: str
    name: str
    nickname: str | None


# ---- scans ---------------------------------------------------------------------------------


class ScanRequest(BaseModel):
    scan_id: uuid.UUID
    barcode: str = Field(min_length=1, max_length=64)
    station_id: int
    action: Action
    scanned_at: datetime
    operator_badge: str | None = Field(default=None, max_length=32)
    operator_id: int | None = None
