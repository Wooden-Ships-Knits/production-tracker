"""Admin API: parts per style (spec 2026-12-12-style-parts-design.md), Pengaturan > Bagian per
style. Admin only; every change works the style's jobs out again and records a change."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app import style_parts
from app.db import get_session
from app.deps import SessionUser, admin_required
from app.errors import ApiError
from app.schemas import (
    StylePartGroup,
    StylePartIn,
    StylePartPatch,
    StylePartSaved,
    StylePartsOut,
)

router = APIRouter(prefix="/api/admin/style-parts", tags=["admin"])


@router.get("", response_model=StylePartsOut, dependencies=[Depends(admin_required)])
def list_style_parts(session: Session = Depends(get_session)) -> StylePartsOut:
    return StylePartsOut.model_validate(
        {
            "groups": style_parts.groups(session),
            "choices": style_parts.choices(session),
            "styles": style_parts.known_styles(session),
        }
    )


def _save(
    session: Session, body: StylePartIn, removed: bool | None, user: SessionUser
) -> StylePartSaved:
    try:
        style, jobs = style_parts.set_part(
            session,
            product_type=body.product_type,
            style=body.style,
            process_code=body.process_code,
            part=body.part,
            removed=removed,
            actor=user.username,
        )
    except style_parts.PartError as e:
        raise ApiError(e.status, e.code, e.message) from e
    session.commit()
    [group] = style_parts.groups(
        session,
        product_type=body.product_type.strip().upper(),
        style=style,
        process_code=body.process_code,
    )
    return StylePartSaved(group=StylePartGroup.model_validate(group), recomputed=jobs)


@router.post("", response_model=StylePartSaved, status_code=201)
def add_style_part(
    body: StylePartIn,
    session: Session = Depends(get_session),
    user: SessionUser = Depends(admin_required),
) -> StylePartSaved:
    """Add a part (from the cards of that process) to a style; a removed one is restored."""
    return _save(session, body, None, user)


@router.patch("", response_model=StylePartSaved)
def set_style_part(
    body: StylePartPatch,
    session: Session = Depends(get_session),
    user: SessionUser = Depends(admin_required),
) -> StylePartSaved:
    """Remove a part from a style (it is not learned again) or restore it."""
    return _save(session, body, body.removed, user)
