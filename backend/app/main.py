import logging
import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response

from app.config import get_settings
from app.errors import error_response, register_error_handlers
from app.routers import health, scans, station

log = logging.getLogger("app.request")


def create_app() -> FastAPI:
    settings = get_settings()
    logging.basicConfig(level=settings.log_level, format="%(levelname)s %(name)s %(message)s")
    app = FastAPI(
        title="Production Tracker",
        version="0.1.0",
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        redoc_url=None,
    )

    @app.middleware("http")
    async def request_logging(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        started = time.perf_counter()
        response: Response
        try:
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

    register_error_handlers(app)
    app.include_router(health.router)  # /health for container healthchecks
    app.include_router(health.router, prefix="/api/v1")
    app.include_router(station.router)
    app.include_router(scans.router)
    return app


app = create_app()
