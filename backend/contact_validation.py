import re
from typing import Optional

from fastapi import HTTPException


_MOBILE_PATTERN = re.compile(r"[6-9]\d{9}\Z")
_EMAIL_PATTERN = re.compile(
    r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+\Z"
)


def validate_mobile(
    value: Optional[str],
    *,
    required: bool = False,
    field_name: str = "Mobile number",
) -> str:
    mobile = (value or "").strip()
    if not mobile and not required:
        return ""
    if not _MOBILE_PATTERN.fullmatch(mobile):
        raise HTTPException(
            status_code=400,
            detail=f"{field_name} must be exactly 10 digits and start with 6, 7, 8, or 9",
        )
    return mobile


def validate_email(value: Optional[str], *, required: bool = False) -> str:
    email = (value or "").strip()
    if not email and not required:
        return ""
    if len(email) > 254 or not _EMAIL_PATTERN.fullmatch(email):
        raise HTTPException(status_code=400, detail="Enter a valid email address")
    return email
