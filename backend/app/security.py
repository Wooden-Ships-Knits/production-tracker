"""Secrets: station device tokens, API keys for other dashboards, login sessions and passwords.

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


def _sign(payload: str) -> str:
    secret = get_settings().session_secret.encode()
    return hmac.new(secret, payload.encode(), hashlib.sha256).hexdigest()


# Session cookie: "s1.<user id>.<expires>.<signature>". User 0 is the env admin (ADMIN_PASSWORD);
# every other id is a row in `users`, looked up on each request, so deactivating an account
# logs it out at once.
SESSION_VERSION = "s1"
ENV_ADMIN_ID = 0


def sign_session(user_id: int, now: datetime) -> str:
    expires = int((now + timedelta(hours=get_settings().session_hours)).timestamp())
    payload = f"{SESSION_VERSION}.{user_id}.{expires}"
    return f"{payload}.{_sign(payload)}"


def verify_session(token: str | None, now: datetime) -> int | None:
    """The user id of a valid, unexpired session cookie, else None."""
    if not token:
        return None
    parts = token.split(".")
    if len(parts) != 4 or parts[0] != SESSION_VERSION:
        return None
    version, user_id, expires, signature = parts
    if not (user_id.isdigit() and expires.isdigit()):
        return None
    if not hmac.compare_digest(signature, _sign(f"{version}.{user_id}.{expires}")):
        return None
    if now.timestamp() >= int(expires):
        return None
    return int(user_id)


def check_admin_password(password: str) -> bool:
    return hmac.compare_digest(password.encode(), get_settings().admin_password.encode())


# Passwords: scrypt from the standard library, "scrypt$n$r$p$salt$hash" (hex).
_SCRYPT_N, _SCRYPT_R, _SCRYPT_P = 2**14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode(), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=32
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    parts = stored.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt, expected = bytes.fromhex(parts[4]), bytes.fromhex(parts[5])
    except ValueError:
        return False
    digest = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=len(expected))
    return hmac.compare_digest(digest, expected)
