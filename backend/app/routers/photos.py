from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app import dropbox_api, product_photos
from app.db import get_session
from app.deps import current_user
from app.errors import ApiError

router = APIRouter(prefix="/api/photos", tags=["photos"], dependencies=[Depends(current_user)])


@router.get("/{photo_id}", response_class=Response)
def photo(
    photo_id: int,
    size: str = Query(default="m", pattern="^(s|m)$"),
    session: Session = Depends(get_session),
) -> Response:
    """A product photo from Dropbox (app/product_photos.py) as a JPEG: s (256 px) for the lists,
    m (1024 px) for the Produk box. The link from the product carries the file's content hash, so
    the browser keeps it until the file changes."""
    try:
        data = product_photos.picture(session, photo_id, size)
    except dropbox_api.DropboxError as exc:
        raise ApiError(502, "photo_unavailable", "Foto tidak bisa diambil dari Dropbox") from exc
    if data is None:
        raise ApiError(404, "photo_not_found", "Foto tidak ada")
    return Response(
        data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=604800"}
    )
