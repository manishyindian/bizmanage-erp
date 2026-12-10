import base64
import binascii
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

import models
from database import get_db


SESSION_COOKIE_NAME = "bizmanage_session"
SESSION_TTL_SECONDS = 8 * 60 * 60
SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "").lower() == "true"


def _load_session_secret() -> bytes:
    configured_secret = os.getenv("SESSION_SECRET")
    if configured_secret:
        if len(configured_secret) < 32:
            raise RuntimeError("SESSION_SECRET must contain at least 32 characters")
        return configured_secret.encode("utf-8")

    secret_path = Path(__file__).with_name(".session_secret")
    if secret_path.exists():
        secret = secret_path.read_text(encoding="utf-8").strip()
        if len(secret) < 32:
            raise RuntimeError("The local session secret file is invalid")
        return secret.encode("utf-8")

    secret = secrets.token_urlsafe(48)
    try:
        descriptor = os.open(
            str(secret_path),
            os.O_CREAT | os.O_EXCL | os.O_WRONLY,
            0o600,
        )
    except FileExistsError:
        return _load_session_secret()
    with os.fdopen(descriptor, "w", encoding="utf-8") as secret_file:
        secret_file.write(secret)
    return secret.encode("utf-8")


_SESSION_SECRET = _load_session_secret()


def _encode_urlsafe(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _decode_urlsafe(value: str) -> bytes:
    padded = value + "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def create_session_token(user: models.User) -> str:
    payload = json.dumps(
        {
            "sub": user.username,
            "ver": user.session_version or 0,
            "exp": int(time.time()) + SESSION_TTL_SECONDS,
        },
        separators=(",", ":"),
    ).encode("utf-8")
    encoded_payload = _encode_urlsafe(payload)
    signature = hmac.new(
        _SESSION_SECRET,
        encoded_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{encoded_payload}.{_encode_urlsafe(signature)}"


def get_session_data(token: str) -> tuple[str, int]:
    try:
        encoded_payload, encoded_signature = token.split(".", 1)
        expected_signature = hmac.new(
            _SESSION_SECRET,
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).digest()
        received_signature = _decode_urlsafe(encoded_signature)
        if not hmac.compare_digest(expected_signature, received_signature):
            raise ValueError("Invalid signature")
        payload = json.loads(_decode_urlsafe(encoded_payload))
        username = payload["sub"]
        if not isinstance(username, str) or not username:
            raise ValueError("Invalid session subject")
        if not isinstance(payload["exp"], int) or payload["exp"] <= int(time.time()):
            raise ValueError("Session expired")
        version = payload["ver"]
        if not isinstance(version, int):
            raise ValueError("Invalid session version")
        return username, version
    except (binascii.Error, UnicodeDecodeError, ValueError, KeyError, TypeError) as error:
        raise HTTPException(status_code=401, detail="Session expired or invalid") from error


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
) -> models.User:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required")
    username, version = get_session_data(token)
    user = db.query(models.User).filter(models.User.username == username).first()
    if not user or not user.is_active or (user.session_version or 0) != version:
        raise HTTPException(status_code=401, detail="Account is unavailable")
    return user


def require_admin(
    user: models.User = Depends(get_current_user),
) -> models.User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin privilege required")
    return user
