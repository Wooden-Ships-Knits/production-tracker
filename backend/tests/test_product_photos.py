"""Product photos from the shoot's Dropbox (app/product_photos.py; the user, 2026-12-18): the index
of a season folder, the match of a product's style and colour, and the picture route."""

from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app import dropbox_api, product_photos
from app.config import get_settings
from app.db import get_engine, session_factory
from app.models import Product
from tests.factories import login, make_product

ROOT = "ns:1"


def entry(path: str, tag: str = "file", content_hash: str = "abc123def4567890") -> dict[str, Any]:
    return {
        ".tag": tag,
        "id": f"id:{path}",
        "name": path.rsplit("/", 1)[-1],
        "path_display": path,
        "path_lower": path.lower(),
        "content_hash": content_hash,
        "size": 1000,
    }


@pytest.fixture
def dropbox(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """A fake Photos folder: `folders` (the root's season folders), `files` per folder (the first
    listing) and `changes` (what a cursor answers next)."""
    s = get_settings()
    for key, value in (
        ("dropbox_app_key", "k"),
        ("dropbox_app_secret", "s"),
        ("dropbox_refresh_token", "r"),
        ("dropbox_photos_root", ROOT),
    ):
        monkeypatch.setattr(s, key, value)
    fake: dict[str, Any] = {"folders": [], "files": {}, "changes": [], "lists": 0}

    def list_folder(path: str, *, recursive: bool = True) -> Any:
        if path == ROOT:
            yield [{".tag": "folder", "name": f} for f in fake["folders"]], "root"
            return
        fake["lists"] += 1
        folder = path.removeprefix(f"{ROOT}/")
        yield [entry(p) for p in fake["files"].get(folder, [])], f"cursor-{folder}"

    def changes(cursor: str) -> Any:
        yield fake["changes"], cursor + "+"

    monkeypatch.setattr(dropbox_api, "list_folder", list_folder)
    monkeypatch.setattr(dropbox_api, "changes", changes)
    monkeypatch.setattr(dropbox_api, "thumbnail", lambda id_, size: f"{id_}|{size}".encode())
    return fake


def sync() -> None:
    with session_factory()() as session:
        product_photos.sync(session)


def find(barcode: str) -> dict[str, Any] | None:
    with session_factory()() as session:
        product = session.get(Product, barcode)
        assert product is not None
        return product_photos.find(session, product)


def names() -> set[str]:
    with get_engine().connect() as conn:
        return set(conn.scalars(sa.text("SELECT path_display FROM product_photos")))


def test_names_are_written_like_the_shoot() -> None:
    assert product_photos.style_slug("*SALE* - FA LA LA CREW CHUNKY") == "fa-la-la-cr-ch"
    assert product_photos.style_slug("MERRY & BRIGHT EMBROIDERED CREW COTTON") == (
        "merry-bright-embroidered-cr-ct"
    )
    assert product_photos.slug("RED CHILE/GEMSTONE PINE HEATHERED") == (
        "red-chile-gemstone-pine-heathered"
    )
    assert product_photos.season_of_folder("26FALL") == ("F26", 53, False)
    assert product_photos.season_of_folder("27SPRING HANGING SWATCH") == ("S27", 54, True)
    assert product_photos.season_of_folder("BALI SHOOT LOCATION") is None


def test_index_and_match(client: TestClient, dropbox: dict[str, Any]) -> None:
    still = "/Photos/26FALL/F26 - STILL IMAGES/LUXE/CHRISTMAS - GRASSY"
    tree = "/Photos/26FALL/F26-CHRISTMAS TREE CREW CHUNKY/F26 CHRISTMAS TREE CR CH"
    dropbox["folders"] = ["24FALL", "26FALL", "BALI SHOOT LOCATION"]
    dropbox["files"]["26FALL"] = [
        f"{still}/F26 CHRISTMAS TREE CR CH RED CHILE GEMSTONE PINE HEATHERED T 0001.jpg",
        f"{tree} RED CHILE GEMSTONE PINE HEATHERED 0488.jpg",
        f"{tree} NIGHT NAVY 0490.jpg",
        f"{tree} RED CHILE 0491.CR3",
        "/Photos/26FALL/F26-CHRISTMAS TREE CREW CHUNKY/._F26 CHRISTMAS TREE CR CH 0492.jpg",
    ]
    sync()
    assert len(names()) == 3  # no raw file, no macOS shadow; 24FALL is before 25SPRING
    make_product("7000000001", style="CHRISTMAS TREE CREW CHUNKY",
                 color="RED CHILE/GEMSTONE PINE HEATHERED")  # fmt: skip
    make_product("7000000002", style="*SALE* - CHRISTMAS TREE CREW CHUNKY", color="PURE SNOW")
    make_product("7000000003", style="SNOW COWLNECK CHUNKY", color="GUNMETAL")

    photo = find("7000000001")
    assert photo is not None and photo["match"] == "color"
    assert photo["name"].endswith("T 0001.jpg")  # the still image over the model shot
    other = find("7000000002")
    assert other is not None and other["match"] == "style"
    assert find("7000000003") is None

    # The next sync reads only what changed: a file gone, one added.
    dropbox["changes"] = [
        entry(
            f"{still}/F26 CHRISTMAS TREE CR CH RED CHILE GEMSTONE PINE HEATHERED T 0001.jpg",
            tag="deleted",
        ),
        entry("/Photos/26FALL/SNOW/F26 SNOW COWLNECK CH GUNMETAL T 0001.jpg"),
    ]
    sync()
    assert dropbox["lists"] == 1
    assert find("7000000001") is None  # only model shots left: never shown
    assert find("7000000003") is not None


@pytest.mark.parametrize(
    ("name", "garment"),
    [
        ("F26 MERRY CR CH RED GINGER T 0001.jpg", True),  # the garment laid flat, front
        ("F26 MERRY CR CH RED GINGER T 4624.jpg", True),
        ("F26 MERRY CR CH RED GINGER S T 0229 (25).jpg", True),
        ("F26 MERRY CR CH RED GINGER T 0001 - CC.jpg", True),
        ("F26 - STILL IMAGES/FALL/F26 MERRY CR CH RED GINGER 0001.jpg", True),
        ("F26 MERRY CR CH RED GINGER 0748.jpg", False),  # a model
        ("F26 MERRY CR CH RED GINGER S 1303.jpg", False),
        ("F26 MERRY CR CH RED GINGER M0744.jpg", False),
        ("F26 MERRY CR CH RED GINGER S M0101.jpg", False),
        ("F26 MERRY CR CH RED GINGER H7741.jpg", False),
        ("F26 MERRY CR CH RED GINGER D M0549.jpg", False),  # two models
        ("F26 MERRY CR CH RED GINGER T D 1004.jpg", False),  # several garments together
        ("F26 MERRY CR CH RED GINGER T M0124.jpg", False),  # a garment held by a model
        # T NECK is the style, not the frame.
        ("F25 CIDER HOUSE CROPPED CHUNKY T NECK CT MOSS OLIVE M0026.jpg", False),
    ],
)
def test_garment_pictures(name: str, garment: bool) -> None:
    """Only a picture of the garment itself is shown (the user, 2026-12-21: "aku ingin yang ada
    bajunya aja"): the shoot names it frame T <number>, or keeps it in a STILL IMAGES folder."""
    path = f"/photos/26fall/f26-merry crew chunky/{name}".lower()
    assert product_photos.is_garment(path) is garment


def test_a_model_shot_is_never_the_photo(client: TestClient, dropbox: dict[str, Any]) -> None:
    folder = "/Photos/26FALL/F26-MERRY CREW CHUNKY"
    dropbox["folders"] = ["26FALL"]
    dropbox["files"]["26FALL"] = [
        f"{folder}/F26 MERRY CR CH RED GINGER M0744.jpg",
        f"{folder}/F26 MERRY CR CH RED GINGER D M0549.jpg",
        f"{folder}/F26 MERRY CR CH PURE SNOW T 0001.jpg",
        "/Photos/26FALL/F26-SKI CREW CHUNKY/F26 SKI CR CH NAVY 0748.jpg",
    ]
    sync()
    make_product("7000000005", style="MERRY CREW CHUNKY", color="RED GINGER")
    make_product("7000000006", style="SKI CREW CHUNKY", color="NAVY")
    photo = find("7000000005")
    # Its own colour only on models: the garment in another colour.
    assert photo is not None and photo["match"] == "style"
    assert photo["name"] == "F26 MERRY CR CH PURE SNOW T 0001.jpg"
    assert find("7000000006") is None  # no garment picture at all: none


def test_the_brief_and_the_picture(client: TestClient, dropbox: dict[str, Any]) -> None:
    dropbox["folders"] = ["26FALL"]
    dropbox["files"]["26FALL"] = ["/Photos/26FALL/X/F26 CHIN-CHIN CR CH BLACK T 0001.jpg"]
    sync()
    make_product("7000000004", style="CHIN-CHIN CREW CHUNKY", color="BLACK")
    photo = find("7000000004")
    assert photo is not None
    admin = login(client)
    res = admin.get(photo["thumb_url"])
    assert res.status_code == 200, res.text
    assert res.headers["content-type"] == "image/jpeg"
    assert res.content.endswith(b"|w256h256")
    assert admin.get("/api/photos/999999").status_code == 404
    client.cookies.clear()
    assert client.get(photo["url"]).status_code == 401
