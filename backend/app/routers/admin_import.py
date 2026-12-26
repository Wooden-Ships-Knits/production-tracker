from typing import Any

from fastapi import APIRouter, Depends, Form, UploadFile
from sqlalchemy.orm import Session

from app import (
    capacity_report,
    dropbox_source,
    hr_import,
    kanban_sync,
    kanban_upload,
)
from app.config import get_settings
from app.db import get_session
from app.deps import SessionUser, admin_required
from app.errors import ApiError
from app.importer import import_initial_status, import_products_file, import_so_reps
from app.schemas import (
    CapacityDay,
    HrImportIn,
    HrPasteIn,
    HrPreview,
    ImportReport,
    InitialStatusReport,
    KanbanDropboxStatus,
    KanbanImportIn,
    KanbanMatchIn,
    KanbanPasteIn,
    KanbanSync,
    KanbanUpload,
    KanbanUploadReport,
    KanbanYarnRow,
    MinutesAdminStatus,
    MinutesImportReport,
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


@router.post("/kanban/preview", response_model=KanbanUpload)
def kanban_preview(file: UploadFile, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Upload Kanban, step 1: the kanban sheet (MASTER DATA, KANBAN or DATABARANG), the sheet with
    the yarns of its items, or both, recognised by their columns. Nothing is written."""
    return kanban_upload.read(session, _read(file))


@router.post("/kanban/preview-text", response_model=KanbanUpload)
def kanban_preview_text(
    body: KanbanPasteIn, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Upload Kanban, step 1 from cells copied in Excel and pasted: with the title row, or in
    MASTER DATA's column order. Nothing is written."""
    return kanban_upload.read_text(session, body.text)


@router.get("/kanban/dropbox", response_model=KanbanDropboxStatus)
def kanban_dropbox(session: Session = Depends(get_session)) -> dict[str, Any]:
    """Whether the workbook can be read from Dropbox (KANBAN_DROPBOX_LINK is set) and the latest
    sync runs. The link itself is never returned: it is the access."""
    return {
        "configured": dropbox_source.configured(),
        "auto": kanban_sync.enabled(),
        "every_minutes": get_settings().kanban_sync_minutes,
        **kanban_sync.latest(session),
    }


@router.post("/kanban/dropbox/sync", response_model=KanbanSync)
def kanban_dropbox_sync(
    user: SessionUser = Depends(admin_required), session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Sinkron sekarang: the sync's run at once, also when the workbook did not change."""
    if not dropbox_source.configured():
        dropbox_source.fetch()  # raises dropbox_not_set
    run = kanban_sync.sync(session, trigger="manual", actor=user.username, force=True)
    if run is None:
        raise ApiError(409, "sync_running", "Sinkron Dropbox sedang berjalan, tunggu sebentar")
    return run


@router.post("/kanban/preview-dropbox", response_model=KanbanUpload)
def kanban_preview_dropbox(session: Session = Depends(get_session)) -> dict[str, Any]:
    """Upload Kanban, step 1 from Dropbox (the user, 2026-12-18, like sticker-generator): the
    workbook behind KANBAN_DROPBOX_LINK is downloaded and read like a chosen file. Nothing is
    written."""
    return kanban_upload.read(session, dropbox_source.fetch())


@router.post("/kanban/match", response_model=list[KanbanYarnRow])
def kanban_match(
    body: KanbanMatchIn, session: Session = Depends(get_session)
) -> list[dict[str, Any]]:
    """Upload Kanban, step 1 with a yarn sheet: its rows matched again to the items as they will be
    once the kanban rows sent are saved. Nothing is written."""
    return kanban_upload.match(
        session, [r.model_dump() for r in body.rows], [y.model_dump() for y in body.yarns]
    )


@router.post("/kanban", response_model=KanbanUploadReport)
def kanban(
    body: KanbanImportIn,
    user: SessionUser = Depends(admin_required),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Upload Kanban, step 2: the rows confirmed in the pop-up, the kanban first and then the yarns
    of its items (all or nothing). A yarn row writes only its yarns, never the item's line, HARI or
    qty."""
    return kanban_upload.save(
        session, [r.model_dump() for r in body.rows], [y.model_dump() for y in body.yarns], user
    )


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


@router.post("/data-hr/preview", response_model=HrPreview)
def data_hr_preview(file: UploadFile, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Upload Data HR, step 1 (the user, 2026-12-23): Data HR's table (sheet Menu of OutputFinal,
    or Kapasitas line's own export) as rows to check, with the operators' sections of HR's list in
    the same file (sheet Data HRD or EMPLOYE; the user, 2026-12-24). Nothing is written."""
    return hr_import.preview(session, _read(file))


@router.post("/data-hr/preview-text", response_model=HrPreview)
def data_hr_preview_text(
    body: HrPasteIn, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Upload Data HR, step 1 from cells copied in Excel and pasted: with the title row, or in the
    sheet's column order. Nothing is written."""
    return hr_import.preview_text(session, body.text)


@router.post("/data-hr", response_model=CapacityDay)
def data_hr(
    body: HrImportIn,
    user: SessionUser = Depends(admin_required),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Upload Data HR, step 2: the lines and operators confirmed in the pop-up (all or nothing);
    returns the sheet of `date`, whose Data HR variance compares that day's entries with it."""
    day = hr_import.import_rows(
        session,
        body.date,
        [r.model_dump(exclude_unset=True) for r in body.rows],
        user.username,
        [o.model_dump() for o in body.operators],
    )
    session.commit()
    return day
