from typing import Any

from fastapi import APIRouter, Depends, Form, UploadFile
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import admin_required
from app.errors import ApiError
from app.importer import import_initial_status, import_products_file, import_so_reps
from app.schemas import ImportReport, InitialStatusReport, SoRepReport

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
