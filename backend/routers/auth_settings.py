import hashlib
import math
import secrets
from datetime import datetime
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models
from backup_service import (
    MODEL_CLASSES,
    build_backup_payload,
    get_backup_status,
)
from contact_validation import validate_mobile
from database import engine, get_db
from security import (
    SESSION_COOKIE_NAME,
    SESSION_COOKIE_SECURE,
    SESSION_TTL_SECONDS,
    create_session_token,
    get_current_user,
    require_admin,
)


public_router = APIRouter(prefix="/api")
router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def hash_password(raw_password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        raw_password.encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    )
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_password(plain: str, stored: str) -> bool:
    if not stored:
        return False
    if stored.startswith("pbkdf2_sha256$"):
        try:
            _, salt, hex_hash = stored.split("$", 2)
            dk = hashlib.pbkdf2_hmac(
                "sha256",
                plain.encode("utf-8"),
                salt.encode("utf-8"),
                100_000,
            )
            return secrets.compare_digest(dk.hex(), hex_hash)
        except (TypeError, ValueError):
            return False

    legacy_sha = hashlib.sha256(
        f"erp_prod_salt_2026:{plain}".encode("utf-8")
    ).hexdigest()
    return secrets.compare_digest(stored, legacy_sha) or secrets.compare_digest(
        stored, plain
    )


def today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def log_action(db: Session, actor: str, action: str, details: str):
    try:
        db.add(
            models.AuditLog(
                timestamp=now_str(),
                username=actor or "system",
                action=action,
                details=details,
            )
        )
        db.commit()
    except Exception:
        db.rollback()


class LoginRequest(BaseModel):
    username: str
    password: str


class SettingsUpdate(BaseModel):
    company_name: str
    gstin: str
    state_code: str = "07"
    address: str
    phone: str
    logo_data: Optional[str] = None
    signature_data: Optional[str] = None
    new_admin_password: Optional[str] = ""


class UserCreate(BaseModel):
    username: str
    password: str
    full_name: str
    role: str = "staff"


@public_router.post("/login")
def login(
    req: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    user = db.query(models.User).filter(models.User.username == req.username).first()
    if not user or not verify_password(req.password, user.password):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account disabled by Admin")
    if not (user.password or "").startswith("pbkdf2_sha256$"):
        user.password = hash_password(req.password)
        db.commit()
        db.refresh(user)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=create_session_token(user),
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=SESSION_COOKIE_SECURE or request.url.scheme == "https",
        samesite="strict",
        path="/",
    )
    log_action(db, user.username, "LOGIN", f"{user.full_name} logged in")
    return {"username": user.username, "full_name": user.full_name, "role": user.role}


@public_router.get("/session")
def get_session(user: models.User = Depends(get_current_user)):
    return {"username": user.username, "full_name": user.full_name, "role": user.role}


@public_router.post("/logout")
def logout(request: Request, response: Response):
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=SESSION_COOKIE_SECURE or request.url.scheme == "https",
        samesite="strict",
        path="/",
    )
    return {"ok": True}


@public_router.get("/settings")
def get_settings(db: Session = Depends(get_db)):
    s = db.query(models.CompanySetting).first()
    if not s:
        s = models.CompanySetting(
            company_name="BizManage Pro Enterprise",
            gstin="07AABCU9603R1ZM",
            state_code="07",
            address="Noida",
            phone="+91 9876543210",
        )
        db.add(s)
        db.commit()
        db.refresh(s)
    return s


@router.post("/settings", dependencies=[Depends(require_admin)])
def update_settings(
    data: SettingsUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    s = db.query(models.CompanySetting).first()
    if not s:
        s = models.CompanySetting(
            company_name="BizManage Pro Enterprise",
            gstin="07AABCU9603R1ZM",
            state_code="07",
            address="Noida",
            phone="+91 9876543210",
        )
        db.add(s)
    s.company_name = data.company_name
    s.gstin = data.gstin
    s.state_code = data.state_code or "07"
    s.address = data.address
    s.phone = validate_mobile(
        data.phone, required=True, field_name="Company mobile number"
    )
    if data.logo_data is not None:
        s.logo_data = data.logo_data
    if data.signature_data is not None:
        s.signature_data = data.signature_data
    session_invalidated = False
    if data.new_admin_password and len(data.new_admin_password.strip()) < 8:
        raise HTTPException(
            status_code=400,
            detail="New admin password must be at least 8 characters",
        )
    if data.new_admin_password:
        admin_u = db.query(models.User).filter(models.User.username == "admin").first()
        if not admin_u:
            raise HTTPException(status_code=404, detail="Primary admin account not found")
        admin_u.password = hash_password(data.new_admin_password.strip())
        admin_u.session_version = (admin_u.session_version or 0) + 1
        session_invalidated = True
    db.commit()
    log_action(
        db,
        current_user.username,
        "UPDATE_SETTINGS",
        f"Updated branding for {data.company_name}",
    )
    return {
        **{column.name: getattr(s, column.name) for column in s.__table__.columns},
        "session_invalidated": session_invalidated,
    }


@router.get("/users", dependencies=[Depends(require_admin)])
def get_users(db: Session = Depends(get_db)):
    users = db.query(models.User).all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "role": u.role,
            "is_active": u.is_active,
        }
        for u in users
    ]


@router.post("/users", dependencies=[Depends(require_admin)])
def create_user(
    u: UserCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if u.role not in {"admin", "staff"}:
        raise HTTPException(status_code=400, detail="Role must be admin or staff")
    if len(u.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    if db.query(models.User).filter(models.User.username == u.username).first():
        raise HTTPException(status_code=400, detail="Username already exists")
    nu = models.User(
        username=u.username,
        password=hash_password(u.password),
        full_name=u.full_name,
        role=u.role,
        is_active=True,
    )
    db.add(nu)
    db.commit()
    log_action(
        db,
        current_user.username,
        "CREATE_USER",
        f"Created {u.role} user: {u.username}",
    )
    return {"ok": True}


@router.patch("/users/{uid}/toggle", dependencies=[Depends(require_admin)])
def toggle_user(
    uid: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    u = db.query(models.User).filter(models.User.id == uid).first()
    if not u or u.username == "admin":
        raise HTTPException(status_code=400, detail="Cannot disable primary admin")
    if u.username == current_user.username:
        raise HTTPException(status_code=400, detail="Cannot disable your own account")
    u.is_active = not u.is_active
    u.session_version = (u.session_version or 0) + 1
    db.commit()
    log_action(
        db,
        current_user.username,
        "TOGGLE_USER",
        f"Toggled {u.username} -> {u.is_active}",
    )
    return {"ok": True}


@router.get("/audit-logs", dependencies=[Depends(require_admin)])
def get_audit_logs(db: Session = Depends(get_db)):
    return (
        db.query(models.AuditLog)
        .order_by(models.AuditLog.id.desc())
        .limit(50)
        .all()
    )


@router.get("/backup", dependencies=[Depends(require_admin)])
def download_backup(db: Session = Depends(get_db)):
    payload = build_backup_payload(db)
    return JSONResponse(
        content=payload,
        headers={
            "Content-Disposition": (
                f"attachment; filename=erp_backup_{datetime.now():%Y%m%d_%H%M%S}.json"
            )
        },
    )


@router.get("/backup/status", dependencies=[Depends(require_admin)])
def backup_status():
    return get_backup_status()


@router.post("/restore", dependencies=[Depends(require_admin)])
def restore_backup(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if type(payload.get("schema_version")) is not int or payload["schema_version"] != 1:
        raise HTTPException(status_code=400, detail="Unsupported backup schema version")
    actor = current_user.username
    tables = payload.get("tables")
    expected_tables = {model.__tablename__ for model in MODEL_CLASSES}
    if not isinstance(tables, dict) or set(tables) != expected_tables:
        raise HTTPException(status_code=400, detail="Backup does not contain the complete ERP dataset")
    backup_users = tables.get(models.User.__tablename__)
    if not isinstance(backup_users, list) or not any(
        user.get("role") == "admin"
        and user.get("is_active") is True
        and user.get("password")
        for user in backup_users
        if isinstance(user, dict)
    ):
        raise HTTPException(
            status_code=400,
            detail="Backup must contain at least one active admin account",
        )

    rows_by_table = {}
    identifiers = {}
    for model in MODEL_CLASSES:
        table_name = model.__tablename__
        rows = tables[table_name]
        if not isinstance(rows, list):
            raise HTTPException(status_code=400, detail=f"Invalid rows for {table_name}")
        allowed_columns = {column.name: column for column in model.__table__.columns}
        seen_ids = set()
        for index, row in enumerate(rows):
            if not isinstance(row, dict) or not set(row).issubset(allowed_columns):
                raise HTTPException(status_code=400, detail=f"Invalid row {index} in {table_name}")
            for column in model.__table__.columns:
                if column.primary_key and column.name not in row:
                    raise HTTPException(status_code=400, detail=f"Missing {table_name}.{column.name}")
                if not column.nullable and column.default is None and row.get(column.name) is None:
                    raise HTTPException(status_code=400, detail=f"Missing required {table_name}.{column.name}")
                if column.name in row and row[column.name] is not None:
                    try:
                        expected_type = column.type.python_type
                    except (AttributeError, NotImplementedError):
                        continue
                    value = row[column.name]
                    if expected_type is bool:
                        valid_type = type(value) is bool
                    elif expected_type is int:
                        valid_type = type(value) is int
                    elif expected_type is float:
                        valid_type = type(value) in {int, float}
                    else:
                        valid_type = isinstance(value, expected_type)
                    if valid_type and expected_type is float:
                        valid_type = math.isfinite(value)
                    if not valid_type:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Invalid value for {table_name}.{column.name}",
                        )
            primary_key = next(
                (column.name for column in model.__table__.columns if column.primary_key),
                None,
            )
            row_id = row.get(primary_key) if primary_key else None
            if row_id in seen_ids:
                raise HTTPException(status_code=400, detail=f"Duplicate {table_name} identifier")
            seen_ids.add(row_id)
        rows_by_table[table_name] = rows
        identifiers[table_name] = {
            column.name: {row.get(column.name) for row in rows}
            for column in model.__table__.columns
            if column.primary_key
        }

    for model in MODEL_CLASSES:
        rows = rows_by_table[model.__tablename__]
        for foreign_key in model.__table__.foreign_keys:
            target_table = foreign_key.column.table.name
            target_column = foreign_key.column.name
            target_values = identifiers[target_table][target_column]
            local_column = foreign_key.parent.name
            if any(
                row.get(local_column) is not None
                and row.get(local_column) not in target_values
                for row in rows
            ):
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid reference in {model.__tablename__}.{local_column}",
                )

    db.rollback()
    try:
        for model in reversed(MODEL_CLASSES):
            db.query(model).delete(synchronize_session=False)
        for model in MODEL_CLASSES:
            db.add_all(
                model(**row)
                for row in rows_by_table[model.__tablename__]
            )
            db.flush()
        for restored_user in db.query(models.User).all():
            restored_user.session_version = (restored_user.session_version or 0) + 1
        db.commit()
        if engine.dialect.name == "postgresql":
            for model in MODEL_CLASSES:
                table_name = model.__tablename__
                db.execute(
                    text(
                        f"SELECT setval(pg_get_serial_sequence('{table_name}', 'id'), "
                        f"COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM \"{table_name}\""
                    )
                )
            db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Backup data violates a database constraint",
        ) from error
    log_action(db, actor, "RESTORE_BACKUP", "Restored backup JSON")
    return {"ok": True, "session_invalidated": True}
