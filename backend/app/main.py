import asyncio
import contextlib
import logging
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app import (
    changes,
    kanban_prune,
    kanban_sync,
    product_photos,
    sf_shipping,
    shipment_feed,
    shipment_sources,
)
from app.broker import broker, conninfo_from_url
from app.config import get_settings
from app.errors import error_response, register_error_handlers
from app.routers import (
    admin,
    admin_import,
    admin_shipment,
    admin_style_parts,
    auth,
    capacity,
    demo,
    health,
    photos,
    read_v1,
    receipts,
    remote,
    scans,
    station,
    stream,
    yarn,
)
from app.routers import log as transaction_log

log = logging.getLogger("app.request")

UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
# Browsers send a custom header cross-site only after a CORS preflight, so requiring it on
# every browser write (plus SameSite=Lax on the admin cookie) blocks cross-site forgery.
# Devices (Bearer token) and API-key clients are not browsers riding on a cookie.
CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "fetch"


def _needs_csrf_header(request: Request) -> bool:
    if request.method not in UNSAFE_METHODS or not request.url.path.startswith("/api/"):
        return False
    if request.headers.get("authorization", "").lower().startswith("bearer "):
        return False
    if request.headers.get("x-api-key"):
        return False
    return request.headers.get(CSRF_HEADER) != CSRF_VALUE


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    tasks = []
    if settings.enable_broker:
        tasks.append(asyncio.create_task(broker.run(conninfo_from_url(settings.database_url))))
        tasks.append(asyncio.create_task(changes.prune_forever()))
        if settings.enable_kanban_prune:
            tasks.append(asyncio.create_task(kanban_prune.prune_forever()))
        if settings.enable_kanban_sync:
            tasks.append(asyncio.create_task(kanban_sync.sync_forever()))
        if settings.enable_photo_sync:
            tasks.append(asyncio.create_task(product_photos.sync_forever()))
        if shipment_feed.configured():
            tasks.append(asyncio.create_task(shipment_feed.sync_forever()))
        if settings.enable_shipment_sources and shipment_sources.any_configured():
            tasks.append(asyncio.create_task(shipment_sources.sync_forever()))
        if sf_shipping.configured():
            tasks.append(asyncio.create_task(sf_shipping.sync_forever()))
    yield
    for task in tasks:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


def create_app() -> FastAPI:
    settings = get_settings()
    logging.basicConfig(level=settings.log_level, format="%(levelname)s %(name)s %(message)s")
    app = FastAPI(
        title="Production Tracker",
        version="0.1.0",
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        redoc_url=None,
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def request_logging(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        started = time.perf_counter()
        response: Response
        try:
            if _needs_csrf_header(request):
                response = error_response(
                    403, "csrf_failed", "Request rejected: missing X-Requested-With header"
                )
            else:
                response = await call_next(request)
        except Exception:
            log.exception("unhandled exception request_id=%s", request_id)
            response = error_response(500, "internal_error", "Internal server error")
        response.headers["X-Request-ID"] = request_id
        log.info(
            "%s %s %s %.1fms id=%s",
            request.method,
            request.url.path,
            response.status_code,
            (time.perf_counter() - started) * 1000,
            request_id,
        )
        return response

    if settings.cors_origin_list:
        # Other dashboards read /api/v1 from the browser with an API key; no cookies cross-site.
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_credentials=False,
            allow_methods=["GET"],
            allow_headers=["X-API-Key", "Content-Type", "Cache-Control", "Last-Event-ID"],
            max_age=600,
        )

    register_error_handlers(app)
    app.include_router(health.router)  # /health for container healthchecks
    app.include_router(health.router, prefix="/api/v1")
    app.include_router(station.router)
    app.include_router(remote.router)
    app.include_router(scans.router)
    app.include_router(receipts.router)
    app.include_router(receipts.scans_router)
    app.include_router(transaction_log.router)
    app.include_router(transaction_log.transfers_router)
    app.include_router(stream.router)
    app.include_router(read_v1.router)
    app.include_router(auth.router)
    app.include_router(admin.router)
    app.include_router(admin_import.router)
    app.include_router(admin_shipment.router)
    app.include_router(admin_style_parts.router)
    app.include_router(capacity.router)
    app.include_router(photos.router)
    app.include_router(yarn.router)
    app.include_router(demo.router)
    return app


app = create_app()
