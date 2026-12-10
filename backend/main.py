from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.orm import Session

from database import get_db, init_db
from routers import web_pages, auth_settings, sales_billing, inventory_hr
from backup_service import start_backup_scheduler, stop_backup_scheduler
from deployment import initialize_deployment_data

app = FastAPI(title="BizManage Pro ERP")

BASE_DIR = Path(__file__).resolve().parent
frontend_dist = BASE_DIR.parent / "frontend" / "dist"

@app.on_event("startup")
def on_startup():
    init_db()
    initialize_deployment_data()
    start_backup_scheduler()


@app.on_event("shutdown")
def on_shutdown():
    stop_backup_scheduler()

app.include_router(web_pages.router)
app.include_router(auth_settings.public_router)
app.include_router(auth_settings.router)
app.include_router(sales_billing.router)
app.include_router(inventory_hr.router)


@app.get("/health")
def health_check(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"status": "ok"}


if frontend_dist.is_dir():
    app.mount("/", StaticFiles(directory=str(frontend_dist)), name="frontend")
