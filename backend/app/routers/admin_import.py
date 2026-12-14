from typing import Any

from fastapi import APIRouter, Depends, Form, UploadFile
from sqlalchemy.orm import Session

from app import capacity_report, kanban_import
from app.db import get_session
from app.deps import SessionUser, admin_required
from app.errors import ApiError
from app.importer import import_initial_status, import_products_file, import_so_reps
from app.schemas import (
    ImportReport,
    InitialStatusReport,
    KanbanImportIn,
    KanbanPasteIn,
    KanbanPreview,
    MinutesAdminStatus,
    MinutesImportReport,
    ProductImportReport,
    SoRepReport,
)

router = APIRouter(
    prefix="/api/admin/import", tags=["admin"], dependencies=[Depends(admin_required)]
)

MAX_BYTES = 30 * 1024 * 1024


def _read(file: UploadFile) -> bytes:
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ApiError(413, "file_too_large", "File maksimal 30 MB")
    return data


@router.post("/products", response_model=ImportReport)
def products(
    file: UploadFile,
    family_prefix: str | None = Form(default=None),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Excel (.xlsx/.xlsm with sheet DATABARANG, and EMPLOYE for operators) or CSV template.

    `family_prefix` (e.g. F27) keeps only rows whose Product Family starts with it.
    """
    return import_products_file(session, file.filename or "upload", _read(file), family_prefix)


@router.post("/so-reps", response_model=SoRepReport)
def so_reps(file: UploadFile, session: Session = Depends(get_session)) -> dict[str, Any]:
    """CSV `so_number,rep_name`: which sales rep each SO belongs to."""
    return import_so_reps(session, _read(file))


@router.post("/initial-status", response_model=InitialStatusReport)
def initial_status(file: UploadFile, session: Session = Depends(get_session)) -> dict[str, Any]:
    """CSV `barcode,process_code,action[,scanned_at]`: where products already are at go-live."""
    return import_initial_status(session, _read(file))


@router.post("/kanban/preview", response_model=KanbanPreview)
def kanban_preview(file: UploadFile, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Upload Kanban, step 1: the kanban sheet (MASTER DATA, KANBAN or DATABARANG) as rows to
    check and correct. Nothing is written."""
    return kanban_import.preview(session, _read(file))


@router.post("/kanban/preview-text", response_model=KanbanPreview)
def kanban_preview_text(
    body: KanbanPasteIn, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Upload Kanban, step 1 from cells copied in Excel (sheet MASTER DATA) and pasted: with the
    title row, or in MASTER DATA's column order. Nothing is written."""
    return kanban_import.preview_text(session, body.text)


@router.post("/kanban", response_model=ProductImportReport)
def kanban(body: KanbanImportIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Upload Kanban, step 2: the rows confirmed in the pop-up, as sent (all or nothing)."""
    return kanban_import.import_rows(session, [r.model_dump() for r in body.rows])


@router.post("/standard-minutes", response_model=MinutesImportReport)
def standard_minutes(
    file: UploadFile,
    user: SessionUser = Depends(admin_required),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Sheet MINUTE PRODUCE of the OutputFinal workbook (.xlsx / .xlsm): the standard minutes
    per product code and style that TOTAL MINUTES of Kapasitas line uses. Replaces the earlier
    import; reports how many kanban jobs find their minutes."""
    report = capacity_report.import_minutes(session, _read(file), user.username)
    session.commit()
    return report


@router.get("/standard-minutes", response_model=MinutesAdminStatus)
def standard_minutes_status(session: Session = Depends(get_session)) -> dict[str, Any]:
    """The MINUTE PRODUCE rows imported and how many kanban jobs find their minutes."""
    return {
        **capacity_report.minutes_status(session),
        "products": capacity_report.product_match(session),
    }
