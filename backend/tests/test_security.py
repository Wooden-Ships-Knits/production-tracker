import re
from datetime import timedelta

from app import security
from app.clock import now_utc


def test_device_token_is_long_url_safe_and_hashable() -> None:
    token = security.new_device_token()
    assert len(token) >= 40
    assert re.fullmatch(r"[A-Za-z0-9_-]+", token)
    assert security.hash_token(token) == security.hash_token(token)
    assert re.fullmatch(r"[0-9a-f]{64}", security.hash_token(token))
    assert security.new_device_token() != token


def test_api_key_has_prefix() -> None:
    key = security.new_api_key()
    assert key.startswith("ptk_")
    assert len(key) >= 40
    assert security.key_prefix(key) == key[:12]


def test_session_roundtrip_carries_the_user_id() -> None:
    now = now_utc()
    token = security.sign_session(7, now)
    assert security.verify_session(token, now) == 7
    assert security.verify_session(token, now + timedelta(hours=11)) == 7
    assert security.verify_session(security.sign_session(0, now), now) == 0


def test_session_rejects_tampering_and_expiry() -> None:
    now = now_utc()
    token = security.sign_session(7, now)
    assert security.verify_session(token + "0", now) is None
    assert security.verify_session(token.replace("s1.7.", "s1.8.", 1), now) is None
    assert security.verify_session(token, now + timedelta(hours=13)) is None
    assert security.verify_session("garbage", now) is None
    assert security.verify_session(None, now) is None


def test_password_hash_is_salted_and_verifies() -> None:
    first = security.hash_password("rahasia-123")
    assert first.startswith("scrypt$")
    assert "rahasia" not in first
    assert security.hash_password("rahasia-123") != first
    assert security.verify_password("rahasia-123", first)
    assert not security.verify_password("rahasia-124", first)
    assert not security.verify_password("rahasia-123", "not-a-hash")


def test_admin_password_check() -> None:
    assert security.check_admin_password("test-admin")
    assert not security.check_admin_password("wrong")
