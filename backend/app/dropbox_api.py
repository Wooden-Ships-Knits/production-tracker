"""The Dropbox API, read only, for the product photos (app/product_photos.py).

Unlike the kanban workbook (one shared link, `dropbox_source`), the shoot's photos are a folder of
hundreds of thousands of files that must be listed, so they need the API: the app of the IM Matrix
release plan, signed in with its refresh token (an access token lasts four hours and is fetched
again a minute before it runs out). The Photos folder is a shared folder in the team space,
addressed by its namespace id (`dropbox_photos_root`, "ns:<id>"), so it reads the same whoever's
account the token is. Standard library only, like `dropbox_source`."""

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator
from typing import Any

from app.config import get_settings

TOKEN_URL = "https://api.dropboxapi.com/oauth2/token"
API = "https://api.dropboxapi.com/2"
CONTENT = "https://content.dropboxapi.com/2"
TIMEOUT = 60

_lock = threading.Lock()
_token: dict[str, Any] = {"value": None, "until": 0.0}


class DropboxError(Exception):
    """Dropbox could not be read; `summary` is Dropbox's own error_summary when it gave one."""

    def __init__(self, message: str, summary: str = "") -> None:
        super().__init__(message)
        self.summary = summary


def configured() -> bool:
    s = get_settings()
    return bool(
        s.dropbox_app_key
        and s.dropbox_app_secret
        and s.dropbox_refresh_token
        and s.dropbox_photos_root
    )


def _open(request: urllib.request.Request, timeout: int = TIMEOUT) -> bytes:
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body: bytes = response.read()
            return body
    except urllib.error.HTTPError as exc:
        text = exc.read().decode("utf-8", "replace")[:300]
        summary = ""
        if exc.code == 409:
            try:
                summary = str(json.loads(text).get("error_summary", ""))
            except ValueError:
                summary = ""
        raise DropboxError(f"Dropbox menjawab {exc.code}: {text}", summary) from exc
    except OSError as exc:  # URLError, TimeoutError
        raise DropboxError(f"Dropbox tidak menjawab: {exc}") from exc


def _access_token() -> str:
    with _lock:
        if _token["value"] and time.time() < _token["until"]:
            return str(_token["value"])
        s = get_settings()
        data = urllib.parse.urlencode(
            {
                "grant_type": "refresh_token",
                "refresh_token": s.dropbox_refresh_token,
                "client_id": s.dropbox_app_key,
                "client_secret": s.dropbox_app_secret,
            }
        ).encode()
        body = json.loads(_open(urllib.request.Request(TOKEN_URL, data)))
        _token["value"] = body["access_token"]
        _token["until"] = time.time() + int(body.get("expires_in", 14400)) - 60
        return str(_token["value"])


def call(endpoint: str, payload: dict[str, Any]) -> dict[str, Any]:
    request = urllib.request.Request(
        f"{API}/{endpoint}",
        json.dumps(payload).encode(),
        {"Authorization": f"Bearer {_access_token()}", "Content-Type": "application/json"},
    )
    result: dict[str, Any] = json.loads(_open(request))
    return result


class CursorReset(DropboxError):
    """The saved cursor is no good any more: list the folder again."""


def list_folder(path: str, *, recursive: bool = True) -> Iterator[tuple[list[Any], str]]:
    """Every entry under `path`, a page at a time, each with the cursor after it."""
    page = call("files/list_folder", {"path": path, "recursive": recursive, "limit": 2000})
    yield page["entries"], page["cursor"]
    while page.get("has_more"):
        page = call("files/list_folder/continue", {"cursor": page["cursor"]})
        yield page["entries"], page["cursor"]


def changes(cursor: str) -> Iterator[tuple[list[Any], str]]:
    """What was added, changed or deleted since `cursor`, a page at a time. CursorReset when
    Dropbox wants the folder listed again."""
    while True:
        try:
            page = call("files/list_folder/continue", {"cursor": cursor})
        except DropboxError as exc:
            if exc.summary.startswith("reset"):
                raise CursorReset(str(exc), exc.summary) from exc
            raise
        cursor = page["cursor"]
        yield page["entries"], cursor
        if not page.get("has_more"):
            return


def thumbnail(file_id: str, size: str) -> bytes:
    """Dropbox's own JPEG thumbnail of a photo (`size` like "w256h256"): a few dozen KB where the
    shoot's files are megabytes. Dropbox makes one of a file up to 20 MB."""
    arg = {
        "resource": {".tag": "path", "path": file_id},
        "format": "jpeg",
        "size": size,
        "mode": "fitone_bestfit",
    }
    request = urllib.request.Request(
        f"{CONTENT}/files/get_thumbnail_v2",
        b"",
        {
            "Authorization": f"Bearer {_access_token()}",
            "Dropbox-API-Arg": json.dumps(arg),
            # urllib would send a form's type with the empty body; Dropbox refuses that one.
            "Content-Type": "text/plain; charset=dropbox-cors-hack",
        },
    )
    return _open(request, timeout=120)
