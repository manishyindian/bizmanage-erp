import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, Response
from sqlalchemy.orm import Session

import models
from database import get_db


router = APIRouter()
frontend_index = Path(__file__).resolve().parents[2] / "frontend" / "dist" / "index.html"


@router.get("/")
def serve_app():
    if not frontend_index.is_file():
        raise HTTPException(
            status_code=503,
            detail="Frontend build is missing. Build the frontend before starting the production app.",
        )
    return FileResponse(frontend_index, media_type="text/html")


@router.get("/manifest.json")
def pwa_manifest(db: Session = Depends(get_db)):
    s = db.query(models.CompanySetting).first()
    name = s.company_name if s else "BizManage Pro ERP"
    return {
        "name": name,
        "short_name": "BizManage ERP",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#0f172a",
        "theme_color": "#2563eb",
    }


@router.get("/sw.js")
def service_worker():
    js = """
    self.addEventListener("install", event => self.skipWaiting());
    self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
    """
    return Response(content=js, media_type="application/javascript")


@router.get("/invoice/{invoice_no}", response_class=HTMLResponse)
def public_invoice_view(invoice_no: str, db: Session = Depends(get_db)):
    sale = (
        db.query(models.SaleOrder)
        .filter(models.SaleOrder.invoice_no == invoice_no)
        .first()
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Invoice not found")

    comp = db.query(models.CompanySetting).first()
    comp_name = comp.company_name if comp else "BizManage Pro Enterprise"
    comp_addr = comp.address if comp else ""
    comp_gstin = comp.gstin if comp else ""
    comp_phone = comp.phone if comp else ""
    items = json.loads(sale.items_json or "[]")
    rows = "".join(
        (
            f"<tr><td>{item.get('name', '')}</td>"
            f"<td>{item.get('quantity', 0)}</td>"
            f"<td>{item.get('unit_price', 0)}</td>"
            f"<td>{item.get('line_total', 0)}</td></tr>"
        )
        for item in items
    )
    return f"""
    <!DOCTYPE html><html><head><title>Invoice {sale.invoice_no}</title>
    <style>body{{font-family:sans-serif;padding:24px}}
    table{{width:100%;border-collapse:collapse}}
    th,td{{border:1px solid #cbd5e1;padding:8px;text-align:left}}</style></head>
    <body><h2>{comp_name}</h2><p>{comp_addr} | GSTIN: {comp_gstin} | {comp_phone}</p>
    <h3>Invoice {sale.invoice_no}</h3>
    <table><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead>
    <tbody>{rows}</tbody></table><h3>Grand Total: {sale.total_amount or 0}</h3></body></html>
    """
