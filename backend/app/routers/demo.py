"""Demo bar (spec 2026-12-21-demo-bar-design.md): only /status answers when the demo is off."""

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app import demo
from app.db import get_session
from app.deps import SessionUser, session_user
from app.schemas import (
    DemoApplied,
    DemoApplyIn,
    DemoHit,
    DemoJob,
    DemoReset,
    DemoStatus,
    DemoWorker,
)

router = APIRouter(prefix="/api/demo", tags=["demo"])


@router.get("/status", response_model=DemoStatus)
def status(request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Answers without a login too: the login page shows MODE DEMO on a demo server (`demo`); the
    bar itself is for an admin (`enabled`)."""
    user = session_user(session, request)
    return {"enabled": demo.enabled(session, user), "demo": demo.environment(session)}


@router.get("/search", response_model=list[DemoHit])
def search(
    q: str = Query(default=""),
    _: SessionUser = Depends(demo.demo_admin),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    return demo.search(session, q)


@router.get("/jobs/{barcode}", response_model=DemoJob)
def job(
    barcode: str,
    _: SessionUser = Depends(demo.demo_admin),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    return demo.job_view(session, barcode)


@router.post("/jobs/{barcode}/apply", response_model=DemoApplied)
def apply(
    barcode: str,
    body: DemoApplyIn,
    user: SessionUser = Depends(demo.demo_admin),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Move the job forward to the target through real scans, sends and receipts."""
    return demo.apply(session, user, barcode, body)


@router.post("/jobs/{barcode}/reset", response_model=DemoReset)
def reset(
    barcode: str,
    user: SessionUser = Depends(demo.demo_admin),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Cancel every demo transaction of the job; real ones stay."""
    return demo.reset(session, user, barcode)


@router.get("/workers/{badge}", response_model=DemoWorker)
def worker(
    badge: str,
    _: SessionUser = Depends(demo.demo_admin),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """An ID card scanned in the demo panel: who it is."""
    return demo.worker(session, badge)
