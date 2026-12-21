"""Demo bar (spec 2026-12-21-demo-bar-design.md): only /status answers when the demo is off."""

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app import demo
from app.db import get_session
from app.deps import SessionUser, current_user
from app.schemas import DemoStatus

router = APIRouter(prefix="/api/demo", tags=["demo"])


@router.get("/status", response_model=DemoStatus)
def status(
    user: SessionUser = Depends(current_user), session: Session = Depends(get_session)
) -> dict[str, Any]:
    return {"enabled": demo.enabled(session, user)}
