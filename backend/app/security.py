"""Secrets: station device tokens, API keys for other dashboards, the admin session cookie.

Only hashes of device tokens and API keys are stored; the plain value is shown once.
"""

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta

from app.config import get_settings


def new_device_token() -> str:
    return secrets.token_urlsafe(32)


def new_api_key() -> str:
    return "ptk_" + secrets.token_urlsafe(32)


def key_prefix(key: str) -> str:
    """The part of an API key shown in the admin list so people can tell keys apart."""
    return key[:12]


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_pairing_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _sign(payload: str) -> str:
    secret = get_settings().session_secret.encode()
    return hmac.new(secret, payload.encode(), hashlib.sha256).hexdigest()


def sign_admin_session(now: datetime) -> str:
    expires = int((now + timedelta(hours=get_settings().session_hours)).timestamp())
    payload = f"admin.{expires}"
    return f"{payload}.{_sign(payload)}"


def verify_admin_session(token: str | None, now: datetime) -> bool:
    if not token:
        return False
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != "admin" or not parts[1].isdigit():
        return False
    role, expires, signature = parts
    if not hmac.compare_digest(signature, _sign(f"{role}.{expires}")):
        return False
    return now.timestamp() < int(expires)


def check_admin_password(password: str) -> bool:
    return hmac.compare_digest(password.encode(), get_settings().admin_password.encode())
