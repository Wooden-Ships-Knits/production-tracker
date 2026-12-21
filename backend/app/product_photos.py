"""Product photos from the shoot's Dropbox (the user, 2026-12-18: "saat st5 menerima produk cari
fotonya di dropbox"; the folder IM Matrix's release plan reads).

**The index.** Photos/<yy><SPRING|FALL> holds a season's pictures, and <yy><SPRING|FALL> HANGING
SWATCH its swatches; season folders from `dropbox_photo_from` (25SPRING) on are read. A file is
named after the product: `F26 CHRISTMAS TREE CR CH RED CHILE GEMSTONE PINE HEATHERED T 0001.jpg`
is season F26, style CHRISTMAS TREE CREW CHUNKY, colour RED CHILE/GEMSTONE PINE HEATHERED, frame
T 0001. The names shorten CREW, CHUNKY, COTTON and LIGHTWEIGHT (`ABBR`), so both sides are written
the same way before they are compared (`slug`). Every image file is a `product_photos` row; each
season folder keeps its Dropbox cursor (`photo_folders`), so a sync reads only what changed (the
first listing of a big season, 190,000 files, takes about four minutes).

**Only the garment** (the user, 2026-12-21: "aku ingin yang ada bajunya aja"): the shoot names a
picture of the garment itself (on white or laid flat) frame T <number> (`... RED GINGER T 0001.jpg`,
also `S T 0229`, `T 0001 - CC`), or keeps it in a STILL IMAGES folder; every other frame is a model
(`0748`, `M0744`, `S 1303`, `H7741`), two models (`D M0549`), several garments together (`T D 1004`)
or a garment in a model's hands (`T M0124`). Only those pictures and the swatches' are ever shown
(`GARMENT`, `is_garment`): a job whose colour is only on a model gets the garment in another colour,
a job with no garment picture none.

**The match.** A product's photo is the best such file whose name starts with its style and colour,
else with its style alone (another colour: `match = 'style'`), measured on the jobs of the last two
months (2026-12-18): 85 % of jobs find their colour, 97 % at least their style. Best is, in order:
a swatch picture for a swatch; the product's own season; `rank` (a still image of the product,
colour corrected, its front frame T 0001, over model shots, doubles, AI pictures and the team's
working folders of old or cancelled designs); the latest season.

**The picture.** `/api/photos/{id}` answers with Dropbox's own thumbnail of the file (s: 256 px for
the lists, m: 1024 px for the Produk box), kept in memory a while; the URL carries the file's
content hash, so a browser keeps it until the file changes."""

import asyncio
import logging
import re
import threading
from collections import OrderedDict
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import dropbox_api
from app.clock import now_utc
from app.config import get_settings
from app.db import session_factory
from app.models import Product

log = logging.getLogger("app.product_photos")

IMAGES = (".jpg", ".jpeg", ".png")
# How the shoot's file names shorten a style's words.
ABBR = {"crew": "cr", "chunky": "ch", "cotton": "ct", "lightweight": "lw", "and": ""}
SEASON_FOLDER = re.compile(r"^(\d\d)(SPRING|FALL)( HANGING SWATCH)?$")
SEASON_TOKEN = re.compile(r"^[SF]\d{2}$")
# "<style> <colour> D M0117": a picture of two styles or more.
DOUBLE = re.compile(r"\bd (?:\(s\) )?[a-z]?\d{3,}\b")
# The team's working folders of other things than the product as made.
NOT_THE_PRODUCT = re.compile(r"recolor|past season|old design|cancel|hold from")
# A picture of the garment alone (see the module's doc): a STILL IMAGES folder, or a file name whose
# frame is T and a number. One pattern for Python and Postgres (`~`), on `path_lower`.
GARMENT = r"still images[^/]*/|(^|[ /])t [0-9]+([^/0-9a-z][^/]*)?$"
SIZES = {"s": "w256h256", "m": "w1024h768"}


def slug(value: str | None) -> str:
    """Words in lower case joined by '-', with the shoot's short words (CREW -> cr)."""
    words = re.findall(r"[a-z0-9]+", (value or "").lower())
    return "-".join(short for w in words if (short := ABBR.get(w, w)))


def style_slug(style: str | None) -> str:
    """A kanban style as the file names write it: "*SALE* - FA LA LA CREW CHUNKY" is
    fa-la-la-cr-ch."""
    return slug(re.sub(r"\*?\s*SALE\s*\*?", " ", (style or "").upper()).strip(" -"))


def season_of_folder(folder: str) -> tuple[str, int, bool] | None:
    """("F26", order, swatch) for "26FALL" / "26FALL HANGING SWATCH"; None for any other folder."""
    m = SEASON_FOLDER.match(folder.strip().upper())
    if not m:
        return None
    year, half, swatch = int(m.group(1)), m.group(2), bool(m.group(3))
    code = f"{'F' if half == 'FALL' else 'S'}{year:02d}"
    return code, season_order(code), swatch


def season_order(code: str | None) -> int:
    """S26 < F26 < S27: the year twice, plus one for fall."""
    if not code or not SEASON_TOKEN.match(code.upper()):
        return 0
    return int(code[1:]) * 2 + (1 if code[0].upper() == "F" else 0)


def rank(path_lower: str) -> int:
    """How good a picture of the product the file is (higher is better)."""
    name = path_lower.rsplit("/", 1)[-1]
    folders = path_lower[: -len(name)]
    score = 0
    if "still images" in folders:
        score += 40  # the product on its own
    if "color corrected" in folders or " - cc" in name:
        score += 10
    if re.search(r"\bt 0*1\b", name):
        score += 5  # the front
    if "reviewed" in folders:
        score += 3
    if "non rep" in folders or "non - rep" in folders:
        score -= 5
    if "(ai)" in name or " - ai" in name:
        score -= 10
    if DOUBLE.search(name):
        score -= 20
    if NOT_THE_PRODUCT.search(folders):
        score -= 30
    return score


def is_garment(path_lower: str) -> bool:
    """Whether the file (its lower-case path) is a picture of the garment itself, not a model."""
    return re.search(GARMENT, path_lower) is not None


def parse(entry: dict[str, Any], folder: str) -> dict[str, Any] | None:
    """A listing entry of a season folder as a `product_photos` row; None when not a picture."""
    season = season_of_folder(folder)
    path_lower = str(entry.get("path_lower") or "")
    name = path_lower.rsplit("/", 1)[-1]
    if not season or name.startswith("._") or not name.endswith(IMAGES):
        return None
    words = str(entry.get("name") or name).rsplit(".", 1)[0].split()
    own = words[0].upper() if words and SEASON_TOKEN.match(words[0].upper()) else None
    if own:
        words = words[1:]
    code = own or season[0]
    return {
        "folder": folder,
        "dropbox_id": entry.get("id") or path_lower,
        "path_lower": path_lower,
        "path_display": entry.get("path_display") or path_lower,
        "name_slug": f"-{slug(' '.join(words))}-",
        "season": code,
        "season_order": season_order(code),
        "swatch": season[2],
        "rank": rank(path_lower),
        "content_hash": entry.get("content_hash"),
        "size": entry.get("size"),
    }


_UPSERT = text(
    """
    INSERT INTO product_photos (folder, dropbox_id, path_lower, path_display, name_slug, season,
                                season_order, swatch, rank, content_hash, size)
    VALUES (:folder, :dropbox_id, :path_lower, :path_display, :name_slug, :season,
            :season_order, :swatch, :rank, :content_hash, :size)
    ON CONFLICT (path_lower) DO UPDATE SET
        folder = EXCLUDED.folder, dropbox_id = EXCLUDED.dropbox_id,
        path_display = EXCLUDED.path_display, name_slug = EXCLUDED.name_slug,
        season = EXCLUDED.season, season_order = EXCLUDED.season_order,
        swatch = EXCLUDED.swatch, rank = EXCLUDED.rank,
        content_hash = EXCLUDED.content_hash, size = EXCLUDED.size
    """
)


def apply(session: Session, folder: str, entries: list[dict[str, Any]]) -> None:
    """One page of a listing: pictures in, deleted files (or folders) out."""
    rows = []
    for e in entries:
        if e.get(".tag") == "deleted":
            session.execute(
                text("DELETE FROM product_photos WHERE path_lower = :p OR path_lower LIKE :under"),
                {"p": e["path_lower"], "under": e["path_lower"] + "/%"},
            )
        elif e.get(".tag") == "file" and (row := parse(e, folder)):
            rows.append(row)
    if rows:
        session.execute(_UPSERT, rows)


def sync_folder(session: Session, folder: str) -> None:
    """Bring one season folder's rows up to date: what changed since its cursor, else all of it
    (in one transaction, so the old rows stay until the new listing is complete)."""
    root = get_settings().dropbox_photos_root.rstrip("/")
    cursor: str | None = session.scalar(
        text("SELECT cursor FROM photo_folders WHERE folder = :f"), {"f": folder}
    )
    listed = False
    try:
        for entries, after in dropbox_api.changes(cursor) if cursor else ():
            apply(session, folder, entries)
            cursor = after
    except dropbox_api.CursorReset:
        session.rollback()
        cursor = None
    if not cursor:
        session.execute(text("DELETE FROM product_photos WHERE folder = :f"), {"f": folder})
        for entries, after in dropbox_api.list_folder(f"{root}/{folder}"):
            apply(session, folder, entries)
            cursor = after
        listed = True
    session.execute(
        text(
            """
            INSERT INTO photo_folders (folder, cursor, files, listed_at, synced_at, error)
            VALUES (:f, :c, (SELECT count(*) FROM product_photos WHERE folder = :f),
                    CASE WHEN :listed THEN now() END, now(), NULL)
            ON CONFLICT (folder) DO UPDATE SET
                cursor = EXCLUDED.cursor, files = EXCLUDED.files, synced_at = now(), error = NULL,
                listed_at = coalesce(EXCLUDED.listed_at, photo_folders.listed_at)
            """
        ),
        {"f": folder, "c": cursor, "listed": listed},
    )
    session.commit()


def season_folders() -> list[str]:
    """The season folders of Photos to index: from `dropbox_photo_from` on, swatches too."""
    start = season_of_folder(get_settings().dropbox_photo_from)
    first = start[1] if start else 0
    folders = []
    for entries, _ in dropbox_api.list_folder(get_settings().dropbox_photos_root, recursive=False):
        for e in entries:
            season = season_of_folder(str(e.get("name", "")))
            if e.get(".tag") == "folder" and season and season[1] >= first:
                folders.append(str(e["name"]))
    # The newest first: what is being made now is found soonest after a first start.
    return sorted(folders, key=lambda f: -(season_of_folder(f) or ("", 0, False))[1])


def sync(session: Session) -> None:
    """Every season folder in turn; one that fails keeps its error and the others go on."""
    for folder in season_folders():
        try:
            sync_folder(session, folder)
        except dropbox_api.DropboxError as exc:
            session.rollback()
            session.execute(
                text(
                    """
                    INSERT INTO photo_folders (folder, error) VALUES (:f, :e)
                    ON CONFLICT (folder) DO UPDATE SET error = EXCLUDED.error
                    """
                ),
                {"f": folder, "e": str(exc)[:500]},
            )
            session.commit()
            log.warning("could not read photos of %s: %s", folder, exc)


def enabled() -> bool:
    return get_settings().enable_photo_sync and dropbox_api.configured()


def _sync_once() -> None:
    started = now_utc()
    with session_factory()() as session:
        sync(session)
        files = session.scalar(text("SELECT count(*) FROM product_photos"))
    log.info("product photos indexed: %s files (%ss)", files, (now_utc() - started).seconds)


async def sync_forever() -> None:
    """Background task of the backend (started with the broker)."""
    while True:
        if enabled():
            try:
                await asyncio.to_thread(_sync_once)
            except Exception:
                log.exception("could not index the product photos")
        await asyncio.sleep(max(5, get_settings().photo_sync_minutes) * 60)


_FIND = """
SELECT id, content_hash, path_display, season FROM product_photos
WHERE name_slug LIKE :prefix AND (swatch OR path_lower ~ :garment)
ORDER BY swatch = :swatch DESC, season = :season DESC, rank DESC, season_order DESC, path_lower
LIMIT 1
"""


def find(session: Session, product: Product) -> dict[str, Any] | None:
    """The product's photo: {id, url, thumb_url, match ('color' or 'style'), name}, or None."""
    style = style_slug(product.style)
    if not style:
        return None
    color = slug(product.color)
    params = {
        "swatch": product.product_type == "SWATCH",
        "season": product.season,
        "garment": GARMENT,
    }
    tries = [(f"-{style}-{color}-%", "color")] if color else []
    tries.append((f"-{style}-%", "style"))
    for prefix, match in tries:
        row = session.execute(text(_FIND), {**params, "prefix": prefix}).first()
        if row:
            version = (row.content_hash or "")[:12]
            url = f"/api/photos/{row.id}?v={version}"
            return {
                "id": row.id,
                "url": url,
                "thumb_url": f"{url}&size=s",
                "match": match,
                "name": row.path_display.rsplit("/", 1)[-1],
            }
    return None


# Thumbnails already fetched, newest last (about 30 KB at s, 150 KB at m).
_CACHE: "OrderedDict[tuple[int, str, str], bytes]" = OrderedDict()
_CACHE_SIZE = 400
_cache_lock = threading.Lock()


def picture(session: Session, photo_id: int, size: str) -> bytes | None:
    """A photo's JPEG thumbnail at `size` (s or m); None when there is no such photo."""
    row = session.execute(
        text("SELECT dropbox_id, content_hash FROM product_photos WHERE id = :id"), {"id": photo_id}
    ).first()
    if not row:
        return None
    key = (photo_id, row.content_hash or "", size)
    with _cache_lock:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
    data = dropbox_api.thumbnail(row.dropbox_id, SIZES.get(size, SIZES["m"]))
    with _cache_lock:
        _CACHE[key] = data
        while len(_CACHE) > _CACHE_SIZE:
            _CACHE.popitem(last=False)
    return data
