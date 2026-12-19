"""The kanban workbook from its Dropbox shared link (the user, 2026-12-18: "connect ke dropbox
sesuai dengan sticker-generator").

PPIC keeps the line's workbook (sheet MASTER DATA) in Dropbox and shares it as a link, the same
link sticker-generator reads (its `app/excel/dropbox_source.py`). A shared link needs no account,
app or token: the link itself is the access (`rlkey`), so it lives in `.env` only
(`KANBAN_DROPBOX_LINK`) and is never returned or logged. Upload Kanban's "Ambil dari Dropbox"
downloads it and hands the bytes to the same reader as a chosen file (`kanban_import.preview`).

Dropbox answers a revoked link, a wrong `rlkey` or a deleted file with status 200 and a web page,
so the bytes decide: an .xlsx is a zip (`PK`), anything else is refused."""

import re
import ssl
import urllib.error
import urllib.parse
import urllib.request

from app.config import get_settings
from app.errors import ApiError

# A Dropbox shared link: the `/scl/fi/<id>/<name>` form and the older `/s/<token>/<name>`.
LINK = re.compile(r"^https://(?:www\.)?dropbox\.com/(?:scl/fi/|s/)\S+$")
# Dropbox refuses a request without a browser-like agent on some paths.
AGENT = "Mozilla/5.0 (compatible; PPIC-Production-Tracker)"
# The workbook is about 9 MB; well above that is not the kanban.
MAX_BYTES = 30 * 1024 * 1024
UPLOAD = "Untuk sementara, pilih file Excel atau tempel dari Excel."


def configured() -> bool:
    return bool(get_settings().kanban_dropbox_link.strip())


def download_link(text: str) -> str:
    """The download form of a shared link: `dl=1` (a pasted link ends `?dl=0`, the preview page).
    The rest, `rlkey` included, is left exactly as it was."""
    link = text.strip().strip("\"'")
    if not link:
        raise ApiError(422, "dropbox_not_set", f"Link Dropbox kanban belum diatur. {UPLOAD}")
    if not LINK.match(link):
        raise ApiError(
            422,
            "dropbox_bad_link",
            f"KANBAN_DROPBOX_LINK bukan link Dropbox (Copy link di Dropbox). {UPLOAD}",
        )
    parts = urllib.parse.urlsplit(link)
    query = dict(urllib.parse.parse_qsl(parts.query, keep_blank_values=True))
    query["dl"] = "1"
    return urllib.parse.urlunsplit(parts._replace(query=urllib.parse.urlencode(query)))


def _get(url: str, timeout: int) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": AGENT})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data: bytes = response.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as exc:
        raise ApiError(
            502,
            "dropbox_refused",
            f"Dropbox menjawab {exc.code}: link mungkin sudah dicabut. {UPLOAD}",
        ) from exc
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, ssl.SSLError):
            raise ApiError(
                502, "dropbox_untrusted", f"Sertifikat Dropbox tidak bisa diperiksa. {UPLOAD}"
            ) from exc
        raise _unreachable(timeout) from exc
    except OSError as exc:  # TimeoutError included
        raise _unreachable(timeout) from exc
    if len(data) > MAX_BYTES:
        raise ApiError(413, "file_too_large", "File di Dropbox lebih dari 30 MB")
    return data


def _unreachable(timeout: int) -> ApiError:
    return ApiError(
        504,
        "dropbox_unreachable",
        f"Dropbox tidak menjawab dalam {timeout} detik. Coba lagi. {UPLOAD}",
    )


def fetch() -> bytes:
    """The workbook's bytes, checked: a web page in its place (revoked link, deleted file) is
    refused, whatever the status."""
    settings = get_settings()
    data = _get(download_link(settings.kanban_dropbox_link), settings.dropbox_timeout_seconds)
    if data[:2] != b"PK":
        raise ApiError(
            502,
            "dropbox_not_shared",
            "Dropbox mengirim halaman web, bukan file Excel: link sudah dicabut atau file-nya "
            f"dihapus / diganti. Bagikan lagi dan perbarui KANBAN_DROPBOX_LINK. {UPLOAD}",
        )
    return data
