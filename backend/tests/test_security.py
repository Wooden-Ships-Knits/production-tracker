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


def test_pairing_code_is_six_digits() -> None:
    for _ in range(20):
        assert re.fullmatch(r"\d{6}", security.new_pairing_code())


def test_admin_session_roundtrip() -> None:
    now = now_utc()
    token = security.sign_admin_session(now)
    assert security.verify_admin_session(token, now)
    assert security.verify_admin_session(token, now + timedelta(hours=11))


def test_admin_session_rejects_tampering_and_expiry() -> None:
    now = now_utc()
    token = security.sign_admin_session(now)
    assert not security.verify_admin_session(token + "0", now)
    assert not security.verify_admin_session(token.replace("admin", "staff", 1), now)
    assert not security.verify_admin_session(token, now + timedelta(hours=13))
    assert not security.verify_admin_session("garbage", now)
    assert not security.verify_admin_session(None, now)


def test_admin_password_check() -> None:
    assert security.check_admin_password("test-admin")
    assert not security.check_admin_password("wrong")
