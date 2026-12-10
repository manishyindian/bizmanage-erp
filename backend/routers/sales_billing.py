import csv
import io
import json
import math
import secrets
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.orm import Session

from contact_validation import validate_mobile
import models
from database import get_db
from routers.auth_settings import log_action, today_str
from security import get_current_user, require_admin


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def _model_dict(record):
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


class SaleItemIn(BaseModel):
    product_id: int
    quantity: int


class SaleCreate(BaseModel):
    customer_name: str
    customer_phone: Optional[str] = ""
    place_of_supply_state: Optional[str] = "07"
    vehicle_no: Optional[str] = ""
    items: List[SaleItemIn]
    gst_percent: float = 18.0
    amount_paid: float = 0.0
    payment_mode: str = "UPI"
    warehouse_id: Optional[int] = None


class QuoteCreate(BaseModel):
    customer_name: str
    customer_phone: Optional[str] = ""
    items: List[SaleItemIn]
    gst_percent: float = 18.0


class PaymentUpdate(BaseModel):
    amount_paid: float
    payment_mode: str = "UPI"


class PaymentCreate(BaseModel):
    amount: float
    payment_mode: str = "UPI"
    reference: Optional[str] = ""


class CreditNoteCreate(BaseModel):
    invoice_no: str
    product_id: int
    quantity: int
    reason: Optional[str] = "Customer Return"


def _priced_items(items: List[SaleItemIn], db: Session):
    if not items:
        raise HTTPException(status_code=400, detail="Add at least one product")

    priced_items = []
    subtotal = 0.0
    for item in items:
        if item.quantity <= 0:
            raise HTTPException(status_code=400, detail="Quantity must be greater than zero")
        product = (
            db.query(models.Product)
            .filter(models.Product.id == item.product_id)
            .first()
        )
        if not product:
            raise HTTPException(status_code=404, detail=f"Product {item.product_id} not found")
        line_total = round(float(product.unit_price or 0) * item.quantity, 2)
        subtotal += line_total
        priced_items.append(
            {
                "product_id": product.id,
                "name": product.name,
                "sku": product.sku,
                "unit_price": float(product.unit_price or 0),
                "quantity": item.quantity,
                "line_total": line_total,
            }
        )
    return priced_items, round(subtotal, 2)


def _invoice_status(total: float, paid: float) -> str:
    if paid >= total:
        return "Paid"
    if paid > 0:
        return "Partially Paid"
    return "Pending"


def _main_warehouse(db: Session) -> models.Warehouse:
    warehouse = (
        db.query(models.Warehouse)
        .filter(models.Warehouse.name == "Main Godown")
        .first()
    )
    if not warehouse:
        raise HTTPException(status_code=500, detail="Main warehouse is not configured")
    return warehouse


def _warehouse_stock(
    db: Session,
    warehouse_id: int,
    product: models.Product,
) -> models.WarehouseStock:
    stock = (
        db.query(models.WarehouseStock)
        .filter(
            models.WarehouseStock.warehouse_id == warehouse_id,
            models.WarehouseStock.product_id == product.id,
        )
        .with_for_update()
        .first()
    )
    if stock:
        return stock
    main = _main_warehouse(db)
    initial_quantity = product.stock_qty or 0 if warehouse_id == main.id else 0
    stock = models.WarehouseStock(
        warehouse_id=warehouse_id,
        product_id=product.id,
        quantity=initial_quantity,
    )
    db.add(stock)
    db.flush()
    return stock


def _create_payment_receipt(
    db: Session,
    sale: models.SaleOrder,
    amount: float,
    payment_mode: str,
    reference: str,
    username: str,
) -> models.PaymentReceipt:
    receipt = models.PaymentReceipt(
        receipt_no=f"RCPT-{datetime.now():%Y%m%d}-{secrets.token_hex(4)}",
        sale_id=sale.id,
        amount=round(amount, 2),
        paid_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        payment_mode=payment_mode or "UPI",
        reference=reference or "",
        received_by=username,
    )
    db.add(receipt)
    return receipt


def _ensure_sale_access(sale: models.SaleOrder, user: models.User):
    if user.role != "admin" and sale.created_by != user.username:
        raise HTTPException(status_code=404, detail="Invoice not found")


def _filtered_sales(
    db: Session,
    current_user: models.User,
    date_from: Optional[str],
    date_to: Optional[str],
    warehouse_id: Optional[int],
    salesperson: Optional[str],
):
    for label, value in (("Start", date_from), ("End", date_to)):
        try:
            if value:
                datetime.strptime(value, "%Y-%m-%d")
        except ValueError as error:
            raise HTTPException(
                status_code=400,
                detail=f"{label} date must use YYYY-MM-DD",
            ) from error
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=400, detail="Start date must be on or before end date")
    query = db.query(models.SaleOrder)
    if current_user.role != "admin":
        query = query.filter(models.SaleOrder.created_by == current_user.username)
    elif salesperson:
        query = query.filter(models.SaleOrder.created_by == salesperson)
    if date_from:
        query = query.filter(models.SaleOrder.invoice_date >= date_from)
    if date_to:
        query = query.filter(models.SaleOrder.invoice_date <= date_to)
    if warehouse_id is not None:
        query = query.filter(models.SaleOrder.warehouse_id == warehouse_id)
    return query.order_by(models.SaleOrder.id.desc()).all()


@router.get("/sales")
def get_sales(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    query = db.query(models.SaleOrder)
    if current_user.role != "admin":
        query = query.filter(models.SaleOrder.created_by == current_user.username)
    return query.order_by(models.SaleOrder.id).all()


@router.get("/export/sales")
def export_sales(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse_id: Optional[int] = None,
    salesperson: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    sales = _filtered_sales(
        db,
        current_user,
        date_from,
        date_to,
        warehouse_id,
        salesperson,
    )
    warehouses = {
        warehouse.id: warehouse.name
        for warehouse in db.query(models.Warehouse).all()
    }
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Invoice",
            "Date",
            "Customer",
            "Warehouse",
            "Sales Executive",
            "Taxable Amount",
            "CGST",
            "SGST",
            "IGST",
            "Total",
            "Paid",
            "Due",
            "Status",
        ]
    )
    for sale in sales:
        writer.writerow(
            [
                sale.invoice_no,
                sale.invoice_date,
                sale.customer_name,
                warehouses.get(sale.warehouse_id, ""),
                sale.created_by,
                sale.subtotal_amount or 0,
                sale.cgst_amount or 0,
                sale.sgst_amount or 0,
                sale.igst_amount or 0,
                sale.total_amount or 0,
                sale.amount_paid or 0,
                sale.balance_due or 0,
                sale.payment_status,
            ]
        )
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=sales_report.csv"},
    )


@router.get("/export/gstr1-json")
def export_gstr1_json(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse_id: Optional[int] = None,
    salesperson: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    sales = _filtered_sales(
        db,
        current_user,
        date_from,
        date_to,
        warehouse_id,
        salesperson,
    )
    return JSONResponse(
        content={
            "generated_at": datetime.now().isoformat(timespec="seconds"),
            "invoices": [
                {
                    "invoice_no": sale.invoice_no,
                    "invoice_date": sale.invoice_date,
                    "customer_name": sale.customer_name,
                    "place_of_supply_state": sale.place_of_supply_state,
                    "taxable_amount": sale.subtotal_amount or 0,
                    "cgst": sale.cgst_amount or 0,
                    "sgst": sale.sgst_amount or 0,
                    "igst": sale.igst_amount or 0,
                    "total_amount": sale.total_amount or 0,
                    "status": sale.payment_status,
                }
                for sale in sales
            ],
        },
        headers={"Content-Disposition": "attachment; filename=gstr1_data.json"},
    )


@router.post("/sales")
def create_sale(
    sale: SaleCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if not sale.customer_name.strip():
        raise HTTPException(status_code=400, detail="Customer name is required")
    customer_phone = validate_mobile(sale.customer_phone)
    if not math.isfinite(sale.gst_percent) or sale.gst_percent < 0:
        raise HTTPException(status_code=400, detail="GST rate cannot be negative")

    warehouse = (
        db.query(models.Warehouse)
        .filter(
            models.Warehouse.id == sale.warehouse_id,
            models.Warehouse.active.is_(True),
        )
        .first()
        if sale.warehouse_id is not None
        else _main_warehouse(db)
    )
    if not warehouse:
        raise HTTPException(status_code=400, detail="Select an active warehouse")
    priced_items, subtotal = _priced_items(sale.items, db)
    tax = round(subtotal * sale.gst_percent / 100, 2)
    company = db.query(models.CompanySetting).first()
    company_state = (company.state_code if company else "07") or "07"
    place_state = (sale.place_of_supply_state or company_state).strip()
    if place_state == company_state:
        cgst = round(tax / 2, 2)
        sgst = round(tax - cgst, 2)
        igst = 0.0
    else:
        cgst = sgst = 0.0
        igst = tax

    total = round(subtotal + tax, 2)
    paid = round(float(sale.amount_paid or 0), 2)
    if not math.isfinite(paid) or paid < 0 or paid > total:
        raise HTTPException(status_code=400, detail="Amount paid must be between zero and invoice total")

    product_stocks = []
    for line in priced_items:
        product = db.query(models.Product).filter(
            models.Product.id == line["product_id"]
        ).first()
        stock = _warehouse_stock(db, warehouse.id, product)
        if stock.quantity < line["quantity"]:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient stock for {product.name} at {warehouse.name} "
                f"(available: {stock.quantity})",
            )
        product_stocks.append((product, stock, line["quantity"]))

    invoice_no = f"INV-{datetime.now():%Y%m%d}-{secrets.token_hex(4)}"
    record = models.SaleOrder(
        invoice_no=invoice_no,
        invoice_date=today_str(),
        customer_name=sale.customer_name.strip(),
        customer_phone=customer_phone,
        place_of_supply_state=place_state,
        items_json=json.dumps(priced_items),
        subtotal_amount=subtotal,
        cgst_amount=cgst,
        sgst_amount=sgst,
        igst_amount=igst,
        tax_amount=tax,
        total_amount=total,
        amount_paid=paid,
        balance_due=round(total - paid, 2),
        payment_mode=sale.payment_mode or "UPI",
        payment_status=_invoice_status(total, paid),
        vehicle_no=sale.vehicle_no or "",
        warehouse_id=warehouse.id,
        created_by=current_user.username,
    )
    db.add(record)
    db.flush()
    for product, stock, quantity in product_stocks:
        stock.quantity -= quantity
        if warehouse.name == "Main Godown":
            product.stock_qty = stock.quantity
    if paid:
        _create_payment_receipt(
            db,
            record,
            paid,
            sale.payment_mode,
            "Payment received at invoice creation",
            current_user.username,
        )
    db.commit()
    db.refresh(record)
    log_action(
        db,
        current_user.username,
        "CREATE_INVOICE",
        f"Created invoice {invoice_no}",
    )
    return _model_dict(record)


@router.patch("/sales/{sale_id}/payment")
def update_payment(
    sale_id: int,
    payment: PaymentUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    record = (
        db.query(models.SaleOrder)
        .filter(models.SaleOrder.id == sale_id)
        .with_for_update()
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _ensure_sale_access(record, current_user)
    if (
        not math.isfinite(payment.amount_paid)
        or payment.amount_paid < record.amount_paid
        or payment.amount_paid > record.total_amount
    ):
        raise HTTPException(
            status_code=400,
            detail="Total paid cannot be reduced or exceed invoice total",
        )
    increment = round(payment.amount_paid - record.amount_paid, 2)
    if increment:
        _create_payment_receipt(
            db,
            record,
            increment,
            payment.payment_mode,
            "Payment adjustment",
            current_user.username,
        )
    record.amount_paid = round(payment.amount_paid, 2)
    record.balance_due = round(record.total_amount - record.amount_paid, 2)
    record.payment_mode = payment.payment_mode or "UPI"
    record.payment_status = _invoice_status(record.total_amount, record.amount_paid)
    db.commit()
    log_action(
        db,
        current_user.username,
        "UPDATE_PAYMENT",
        f"Updated payment for {record.invoice_no}",
    )
    return _model_dict(record)


@router.post("/sales/{sale_id}/payments")
def record_payment(
    sale_id: int,
    payment: PaymentCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    record = (
        db.query(models.SaleOrder)
        .filter(models.SaleOrder.id == sale_id)
        .with_for_update()
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _ensure_sale_access(record, current_user)
    if record.payment_status == "Cancelled":
        raise HTTPException(status_code=400, detail="Cannot receive payment for a cancelled invoice")
    amount = round(payment.amount, 2)
    if not math.isfinite(amount) or amount <= 0 or amount > record.balance_due:
        raise HTTPException(
            status_code=400,
            detail=f"Payment must be greater than zero and no more than ₹{record.balance_due:.2f}",
        )
    receipt = _create_payment_receipt(
        db,
        record,
        amount,
        payment.payment_mode,
        payment.reference or "",
        current_user.username,
    )
    record.amount_paid = round(record.amount_paid + amount, 2)
    record.balance_due = round(record.total_amount - record.amount_paid, 2)
    record.payment_mode = payment.payment_mode or "UPI"
    record.payment_status = _invoice_status(record.total_amount, record.amount_paid)
    db.commit()
    db.refresh(receipt)
    log_action(
        db,
        current_user.username,
        "RECEIVE_PAYMENT",
        f"Received ₹{amount:.2f} for {record.invoice_no} ({receipt.receipt_no})",
    )
    return {
        **_model_dict(receipt),
        "invoice_no": record.invoice_no,
        "customer_name": record.customer_name,
    }


@router.get("/payments")
def get_payment_receipts(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    query = (
        db.query(models.PaymentReceipt, models.SaleOrder)
        .join(models.SaleOrder, models.PaymentReceipt.sale_id == models.SaleOrder.id)
    )
    if current_user.role != "admin":
        query = query.filter(models.SaleOrder.created_by == current_user.username)
    return [
        {
            **_model_dict(receipt),
            "invoice_no": sale.invoice_no,
            "customer_name": sale.customer_name,
        }
        for receipt, sale in query.order_by(models.PaymentReceipt.id.desc()).all()
    ]


@router.post("/sales/{sale_id}/cancel")
def cancel_sale(
    sale_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    record = (
        db.query(models.SaleOrder)
        .filter(models.SaleOrder.id == sale_id)
        .with_for_update()
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _ensure_sale_access(record, current_user)
    if record.payment_status == "Cancelled":
        raise HTTPException(status_code=400, detail="Invoice is already cancelled")
    warehouse = (
        db.query(models.Warehouse).filter(models.Warehouse.id == record.warehouse_id).first()
        if record.warehouse_id
        else _main_warehouse(db)
    )
    for line in json.loads(record.items_json or "[]"):
        product = (
            db.query(models.Product)
            .filter(models.Product.id == line.get("product_id"))
            .first()
        )
        if product:
            quantity = int(line.get("quantity") or 0)
            stock = _warehouse_stock(db, warehouse.id, product)
            stock.quantity += quantity
            if warehouse.name == "Main Godown":
                product.stock_qty = stock.quantity
    record.payment_status = "Cancelled"
    record.balance_due = 0
    db.commit()
    log_action(
        db,
        current_user.username,
        "CANCEL_INVOICE",
        f"Cancelled invoice {record.invoice_no}",
    )
    return _model_dict(record)


@router.delete("/sales/{sale_id}", dependencies=[Depends(require_admin)])
def delete_sale(sale_id: int, db: Session = Depends(get_db)):
    record = (
        db.query(models.SaleOrder)
        .filter(models.SaleOrder.id == sale_id)
        .with_for_update()
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if db.query(models.PaymentReceipt).filter(
        models.PaymentReceipt.sale_id == record.id
    ).first():
        raise HTTPException(
            status_code=400,
            detail="Invoice has payment receipts; cancel it instead of deleting it",
        )
    if record.payment_status != "Cancelled":
        warehouse = (
            db.query(models.Warehouse)
            .filter(models.Warehouse.id == record.warehouse_id)
            .first()
            if record.warehouse_id
            else _main_warehouse(db)
        )
        for line in json.loads(record.items_json or "[]"):
            product = (
                db.query(models.Product)
                .filter(models.Product.id == line.get("product_id"))
                .first()
            )
            if product:
                stock = _warehouse_stock(db, warehouse.id, product)
                stock.quantity += int(line.get("quantity") or 0)
                if warehouse.name == "Main Godown":
                    product.stock_qty = stock.quantity
    db.delete(record)
    db.commit()
    return {"ok": True}


@router.get("/quotations")
def get_quotations(db: Session = Depends(get_db)):
    return db.query(models.Quotation).order_by(models.Quotation.id).all()


@router.post("/quotations")
def create_quotation(quote: QuoteCreate, db: Session = Depends(get_db)):
    if not quote.customer_name.strip():
        raise HTTPException(status_code=400, detail="Customer name is required")
    customer_phone = validate_mobile(quote.customer_phone)
    if quote.gst_percent < 0:
        raise HTTPException(status_code=400, detail="GST rate cannot be negative")
    priced_items, subtotal = _priced_items(quote.items, db)
    tax = round(subtotal * quote.gst_percent / 100, 2)
    record = models.Quotation(
        quote_no=f"QT-{datetime.now():%Y%m%d}-{secrets.token_hex(4)}",
        quote_date=today_str(),
        customer_name=quote.customer_name.strip(),
        customer_phone=customer_phone,
        items_json=json.dumps(priced_items),
        subtotal_amount=subtotal,
        gst_percent=quote.gst_percent,
        tax_amount=tax,
        total_amount=round(subtotal + tax, 2),
        status="Open",
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return _model_dict(record)


@router.post("/quotations/{quote_id}/convert")
def convert_quotation(
    quote_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    quote = db.query(models.Quotation).filter(models.Quotation.id == quote_id).first()
    if not quote:
        raise HTTPException(status_code=404, detail="Quotation not found")
    if quote.status == "Converted":
        raise HTTPException(status_code=400, detail="Quotation already converted")
    items = [
        SaleItemIn(product_id=item["product_id"], quantity=item["quantity"])
        for item in json.loads(quote.items_json or "[]")
    ]
    sale = SaleCreate(
        customer_name=quote.customer_name,
        customer_phone=quote.customer_phone,
        items=items,
        gst_percent=quote.gst_percent,
    )
    record = create_sale(sale, db, current_user)
    quote.status = "Converted"
    db.commit()
    return record


@router.delete(
    "/quotations/{quote_id}",
    dependencies=[Depends(require_admin)],
)
def delete_quotation(quote_id: int, db: Session = Depends(get_db)):
    quote = db.query(models.Quotation).filter(models.Quotation.id == quote_id).first()
    if not quote:
        raise HTTPException(status_code=404, detail="Quotation not found")
    db.delete(quote)
    db.commit()
    return {"ok": True}


@router.get("/credit-notes")
def get_credit_notes(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    query = db.query(models.CreditNote).order_by(models.CreditNote.id)
    if current_user.role != "admin":
        query = query.join(
            models.SaleOrder,
            models.CreditNote.invoice_no == models.SaleOrder.invoice_no,
        ).filter(models.SaleOrder.created_by == current_user.username)
    return query.all()


@router.post("/credit-notes")
def create_credit_note(
    note: CreditNoteCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    sale = (
        db.query(models.SaleOrder)
        .filter(models.SaleOrder.invoice_no == note.invoice_no)
        .with_for_update()
        .first()
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _ensure_sale_access(sale, current_user)
    if sale.payment_status == "Cancelled":
        raise HTTPException(status_code=400, detail="Cannot return items from a cancelled invoice")
    product = db.query(models.Product).filter(models.Product.id == note.product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    if note.quantity <= 0:
        raise HTTPException(status_code=400, detail="Return quantity must be greater than zero")

    invoice_items = json.loads(sale.items_json or "[]")
    invoice_line = next(
        (line for line in invoice_items if line.get("product_id") == product.id),
        None,
    )
    if not invoice_line:
        raise HTTPException(status_code=400, detail="Product is not on this invoice")
    returned = sum(
        credit.quantity
        for credit in db.query(models.CreditNote)
        .filter(
            models.CreditNote.invoice_no == sale.invoice_no,
            models.CreditNote.product_id == product.id,
        )
        .all()
    )
    if returned + note.quantity > int(invoice_line.get("quantity") or 0):
        raise HTTPException(status_code=400, detail="Return quantity exceeds invoiced quantity")

    unit_price = float(invoice_line.get("unit_price") or 0)
    refund_amount = round(unit_price * note.quantity, 2)
    record = models.CreditNote(
        cn_no=f"CN-{datetime.now():%Y%m%d}-{secrets.token_hex(4)}",
        cn_date=today_str(),
        invoice_no=sale.invoice_no,
        customer_name=sale.customer_name,
        product_id=product.id,
        product_name=product.name,
        quantity=note.quantity,
        refund_amount=refund_amount,
        reason=note.reason or "Customer Return",
    )
    warehouse = (
        db.query(models.Warehouse)
        .filter(models.Warehouse.id == sale.warehouse_id)
        .first()
        if sale.warehouse_id
        else _main_warehouse(db)
    )
    stock = _warehouse_stock(db, warehouse.id, product)
    stock.quantity += note.quantity
    if warehouse.name == "Main Godown":
        product.stock_qty = stock.quantity
    sale.balance_due = max(0, round(sale.balance_due - refund_amount, 2))
    db.add(record)
    db.commit()
    db.refresh(record)
    log_action(
        db,
        current_user.username,
        "CREATE_CREDIT_NOTE",
        f"Created {record.cn_no}",
    )
    return _model_dict(record)
