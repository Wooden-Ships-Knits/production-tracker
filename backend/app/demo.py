"""Demo bar (spec 2026-12-21-demo-bar-design.md): on staging and make dev-demo an admin moves a job
forward to any status without scanning, and resets it.

Nothing is written straight into a progress table: every demo transaction is made by the functions a
scan, a send or an edit uses (scans.process_scan, transfers.send_to_st5, corrections), so every
screen agrees with it. A demo scan or receipt has detail.demo, a demo send sent_by 'demo'; Reset
cancels only those.

Guards: DEMO_TOOLS=true, the database marker settings.demo_database (written after a copy, never by a
migration, so production's database never has it) and an admin. Anything else is a 404.
"""

from fastapi import Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_session
from app.deps import SessionUser, current_user
from app.errors import ApiError

MARKER = "demo_database"


def enabled(session: Session, user: SessionUser) -> bool:
    """The demo bar may be used by this account on this database."""
    if not get_settings().demo_tools or not user.is_admin:
        return False
    value = session.scalar(text("SELECT value FROM settings WHERE key = :k"), {"k": MARKER})
    return value is True


def demo_admin(
    user: SessionUser = Depends(current_user), session: Session = Depends(get_session)
) -> SessionUser:
    """Every demo route but /status: a 404, as if it did not exist, unless the demo is on."""
    if not enabled(session, user):
        raise ApiError(404, "not_found", "Not Found")
    return user
