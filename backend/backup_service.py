import json
import logging
import os
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

import models
from database import SessionLocal


BACKUP_DIR = Path(__file__).resolve().parent / "backups"
BACKUP_RETENTION_DAYS = 30
_stop_event = threading.Event()
_scheduler_thread = None
_last_error = ""
_last_success = ""

MODEL_CLASSES = [
    models.CompanySetting,
    models.User,
    models.Employee,
    models.Customer,
    models.Product,
    models.Warehouse,
    models.WarehouseStock,
    models.StockTransfer,
    models.Quotation,
    models.SaleOrder,
    models.CreditNote,
    models.PurchaseOrder,
    models.PaymentReceipt,
    models.Expense,
    models.AuditLog,
]


def build_backup_payload(db):
    return {
        "schema_version": 1,
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "tables": {
            model.__tablename__: [
                {column.name: getattr(row, column.name) for column in model.__table__.columns}
                for row in db.query(model).all()
            ]
            for model in MODEL_CLASSES
        },
    }


@contextmanager
def _process_lock():
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    lock_path = BACKUP_DIR / ".scheduler.lock"
    handle = open(lock_path, "a+b")
    try:
        handle.seek(0)
        if os.name == "nt":
            import msvcrt

            if lock_path.stat().st_size == 0:
                handle.write(b"\0")
                handle.flush()
            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                yield False
                return
        else:
            import fcntl

            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                yield False
                return
        try:
            yield True
        finally:
            if os.name == "nt":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
    finally:
        handle.close()


def _prune_backups(now):
    cutoff = now - timedelta(days=BACKUP_RETENTION_DAYS)
    for path in BACKUP_DIR.glob("erp_backup_*.json"):
        if datetime.fromtimestamp(path.stat().st_mtime) < cutoff:
            path.unlink()


def create_scheduled_backup():
    global _last_error, _last_success
    with _process_lock() as acquired:
        if not acquired:
            return None
        db = SessionLocal()
        try:
            now = datetime.now()
            payload = build_backup_payload(db)
            target = BACKUP_DIR / f"erp_backup_{now:%Y%m%d_%H%M%S}.json"
            temporary = target.with_suffix(".json.tmp")
            temporary.write_text(
                json.dumps(payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            temporary.replace(target)
            _prune_backups(now)
            _last_error = ""
            _last_success = now.isoformat(timespec="seconds")
            return target
        except Exception as error:
            db.rollback()
            _last_error = str(error)
            logging.exception("Scheduled ERP backup failed")
            raise
        finally:
            db.close()


def get_backup_status():
    enabled = (os.getenv("BACKUP_SCHEDULER_ENABLED") or "true").lower() == "true"
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(
        BACKUP_DIR.glob("erp_backup_*.json"),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    next_run = datetime.now().replace(hour=2, minute=0, second=0, microsecond=0)
    if next_run <= datetime.now():
        next_run += timedelta(days=1)
    return {
        "enabled": enabled,
        "schedule": (
            "Daily at 02:00 local time"
            if enabled
            else "Disabled on the temporary Render demo plan"
        ),
        "retention_days": BACKUP_RETENTION_DAYS if enabled else None,
        "backup_count": len(files),
        "latest_backup": files[0].name if files else None,
        "latest_backup_at": (
            datetime.fromtimestamp(files[0].stat().st_mtime).isoformat(timespec="seconds")
            if files
            else None
        ),
        "last_success": _last_success or None,
        "last_error": _last_error or None,
        "next_run": next_run.isoformat(timespec="seconds"),
    }


def _run_scheduler():
    while not _stop_event.is_set():
        now = datetime.now()
        target = now.replace(hour=2, minute=0, second=0, microsecond=0)
        if target <= now:
            target += timedelta(days=1)
        if _stop_event.wait(max(1, (target - now).total_seconds())):
            return
        try:
            create_scheduled_backup()
        except Exception:
            continue


def start_backup_scheduler():
    global _scheduler_thread
    if (os.getenv("BACKUP_SCHEDULER_ENABLED") or "true").lower() != "true":
        return
    if _scheduler_thread and _scheduler_thread.is_alive():
        return
    _stop_event.clear()
    _scheduler_thread = threading.Thread(
        target=_run_scheduler,
        name="erp-daily-backup",
        daemon=True,
    )
    _scheduler_thread.start()


def stop_backup_scheduler():
    _stop_event.set()
    if _scheduler_thread and _scheduler_thread.is_alive():
        _scheduler_thread.join(timeout=5)
