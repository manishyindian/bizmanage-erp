import csv
import io
import json
import math
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

import models
from contact_validation import validate_email, validate_mobile
from database import get_db
from routers.auth_settings import log_action, today_str
from security import get_current_user, require_admin


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


class EmployeeCreate(BaseModel):
    name: str
    department: str = ""
    designation: str = "Executive"
    salary: float
    attendance_days: int = 26


class AttendanceUpdate(BaseModel):
    attendance_days: int


class CustomerCreate(BaseModel):
    name: str
    email: str = ""
    phone: str = ""
    state_code: str = "07"
    lead_status: str = "New"
    next_follow_up: Optional[str] = ""
    notes: Optional[str] = ""


class CustomerUpdate(BaseModel):
    lead_status: Optional[str] = None
    next_follow_up: Optional[str] = None
    notes: Optional[str] = None


class ProductCreate(BaseModel):
    sku: str
    name: str
    stock_qty: int
    unit_price: float
    batch_no: Optional[str] = "BATCH-01"
    expiry_date: Optional[str] = ""
    serial_imei: Optional[str] = ""


class TransferCreate(BaseModel):
    from_warehouse: str
    to_warehouse: str
    product_id: int
    quantity: int


class PurchaseCreate(BaseModel):
    supplier_name: str
    supplier_phone: Optional[str] = ""
    product_id: int
    quantity: int
    unit_cost: float
    payment_status: str = "Pending"
    warehouse_id: Optional[int] = None


class WarehouseCreate(BaseModel):
    name: str


class WarehouseStatusUpdate(BaseModel):
    active: bool


class PurchaseReturnIn(BaseModel):
    quantity: int
    reason: Optional[str] = "Purchase Return"


class ExpenseCreate(BaseModel):
    title: str
    category: str
    amount: float


@router.post("/employees", dependencies=[Depends(require_admin)])
def add_employee(
    employee: EmployeeCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    name = employee.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Employee name is required")
    if not math.isfinite(employee.salary) or employee.salary < 0:
        raise HTTPException(status_code=400, detail="Salary cannot be negative")
    if not 0 <= employee.attendance_days <= 31:
        raise HTTPException(status_code=400, detail="Attendance days must be between 0 and 31")

    record = models.Employee(
        name=name,
        department=employee.department.strip(),
        designation=employee.designation.strip() or "Executive",
        salary=employee.salary,
        attendance_days=employee.attendance_days,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    log_action(db, current_user.username, "ADD_EMPLOYEE", f"Added employee {record.name}")
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.get("/employees", dependencies=[Depends(require_admin)])
def get_employees(db: Session = Depends(get_db)):
    return db.query(models.Employee).order_by(models.Employee.id).all()


@router.patch(
    "/employees/{employee_id}/attendance",
    dependencies=[Depends(require_admin)],
)
def update_attendance(
    employee_id: int,
    update: AttendanceUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    record = (
        db.query(models.Employee)
        .filter(models.Employee.id == employee_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Employee not found")
    if not 0 <= update.attendance_days <= 31:
        raise HTTPException(status_code=400, detail="Attendance days must be between 0 and 31")
    record.attendance_days = update.attendance_days
    db.commit()
    log_action(
        db,
        current_user.username,
        "UPDATE_ATTENDANCE",
        f"{record.name} -> {record.attendance_days} days",
    )
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.delete(
    "/employees/{employee_id}",
    dependencies=[Depends(require_admin)],
)
def delete_employee(
    employee_id: int,
    db: Session = Depends(get_db),
):
    record = (
        db.query(models.Employee)
        .filter(models.Employee.id == employee_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Employee not found")
    db.delete(record)
    db.commit()
    return {"ok": True}


@router.post("/products")
def add_product(
    prod: ProductCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if not prod.sku.strip():
        raise HTTPException(status_code=400, detail="SKU is required")
    if not prod.name.strip():
        raise HTTPException(status_code=400, detail="Product name is required")
    if prod.stock_qty < 0:
        raise HTTPException(status_code=400, detail="Stock quantity cannot be negative")
    if not math.isfinite(prod.unit_price) or prod.unit_price < 0:
        raise HTTPException(status_code=400, detail="Unit price cannot be negative")
    if db.query(models.Product).filter(models.Product.sku == prod.sku.strip()).first():
        raise HTTPException(status_code=400, detail="SKU already exists")

    db_prod = models.Product(
        sku=prod.sku.strip(),
        name=prod.name.strip(),
        stock_qty=prod.stock_qty,
        unit_price=prod.unit_price,
        batch_no=prod.batch_no or "BATCH-01",
        expiry_date=prod.expiry_date or "",
        serial_imei=prod.serial_imei or "",
    )
    db.add(db_prod)
    db.flush()
    warehouses = db.query(models.Warehouse).all()
    main = next((warehouse for warehouse in warehouses if warehouse.name == "Main Godown"), None)
    if not main:
        db.rollback()
        raise HTTPException(status_code=500, detail="Main warehouse is not configured")
    for warehouse in warehouses:
        db.add(
            models.WarehouseStock(
                warehouse_id=warehouse.id,
                product_id=db_prod.id,
                quantity=db_prod.stock_qty if warehouse.id == main.id else 0,
            )
        )
    db.commit()
    db.refresh(db_prod)
    log_action(db, current_user.username, "ADD_PRODUCT", f"Added {db_prod.sku}")
    return {column.name: getattr(db_prod, column.name) for column in db_prod.__table__.columns}


@router.get("/products")
def get_products(db: Session = Depends(get_db)):
    return db.query(models.Product).all()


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
    stock = models.WarehouseStock(
        warehouse_id=warehouse_id,
        product_id=product.id,
        quantity=0,
    )
    db.add(stock)
    db.flush()
    return stock


@router.get("/warehouses")
def get_warehouses(db: Session = Depends(get_db)):
    return db.query(models.Warehouse).order_by(models.Warehouse.id).all()


@router.post("/warehouses", dependencies=[Depends(require_admin)])
def add_warehouse(
    warehouse: WarehouseCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    name = warehouse.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Warehouse name is required")
    if db.query(models.Warehouse).filter(models.Warehouse.name == name).first():
        raise HTTPException(status_code=400, detail="Warehouse already exists")
    record = models.Warehouse(name=name, active=True)
    db.add(record)
    db.flush()
    for product in db.query(models.Product).all():
        db.add(
            models.WarehouseStock(
                warehouse_id=record.id,
                product_id=product.id,
                quantity=0,
            )
        )
    db.commit()
    db.refresh(record)
    log_action(db, current_user.username, "ADD_WAREHOUSE", f"Added {name}")
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.patch(
    "/warehouses/{warehouse_id}",
    dependencies=[Depends(require_admin)],
)
def update_warehouse(
    warehouse_id: int,
    update: WarehouseStatusUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    record = db.query(models.Warehouse).filter(models.Warehouse.id == warehouse_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Warehouse not found")
    if record.name == "Main Godown" and not update.active:
        raise HTTPException(status_code=400, detail="Main Godown cannot be deactivated")
    record.active = update.active
    db.commit()
    log_action(
        db,
        current_user.username,
        "UPDATE_WAREHOUSE",
        f"{record.name} active={record.active}",
    )
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.get("/warehouse-stock")
def get_warehouse_stock(
    warehouse_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    query = db.query(models.WarehouseStock, models.Warehouse, models.Product).join(
        models.Warehouse,
        models.WarehouseStock.warehouse_id == models.Warehouse.id,
    ).join(
        models.Product,
        models.WarehouseStock.product_id == models.Product.id,
    )
    if warehouse_id is not None:
        query = query.filter(models.WarehouseStock.warehouse_id == warehouse_id)
    return [
        {
            "warehouse_id": warehouse.id,
            "warehouse_name": warehouse.name,
            "product_id": product.id,
            "sku": product.sku,
            "product_name": product.name,
            "quantity": stock.quantity,
        }
        for stock, warehouse, product in query.order_by(
            models.Warehouse.name,
            models.Product.name,
        ).all()
    ]


@router.delete("/products/{prod_id}", dependencies=[Depends(require_admin)])
def delete_product(
    prod_id: int,
    db: Session = Depends(get_db),
):
    prod = db.query(models.Product).filter(models.Product.id == prod_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Product not found")
    db.query(models.WarehouseStock).filter(
        models.WarehouseStock.product_id == prod.id
    ).delete(synchronize_session=False)
    db.delete(prod)
    db.commit()
    return {"ok": True}


@router.post("/customers")
def add_customer(
    customer: CustomerCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    name = customer.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Customer name is required")
    email = validate_email(customer.email)
    phone = validate_mobile(customer.phone)
    next_follow_up = customer.next_follow_up or ""
    try:
        if next_follow_up:
            datetime.strptime(next_follow_up, "%Y-%m-%d")
    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail="Follow-up date must use YYYY-MM-DD format",
        ) from error
    record = models.Customer(
        name=name,
        email=email,
        phone=phone,
        state_code=customer.state_code.strip() or "07",
        lead_status=customer.lead_status,
        next_follow_up=next_follow_up,
        notes=(customer.notes or "").strip(),
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    log_action(db, current_user.username, "ADD_CUSTOMER", f"Added customer {record.name}")
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.get("/customers")
def get_customers(db: Session = Depends(get_db)):
    return db.query(models.Customer).order_by(models.Customer.id).all()


@router.patch("/customers/{customer_id}")
def update_customer_status(
    customer_id: int,
    update: CustomerUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    record = (
        db.query(models.Customer)
        .filter(models.Customer.id == customer_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Customer not found")
    if update.lead_status is not None and update.lead_status not in {"New", "Follow-up", "Won"}:
        raise HTTPException(status_code=400, detail="Invalid lead status")
    if update.next_follow_up is not None:
        try:
            if update.next_follow_up:
                datetime.strptime(update.next_follow_up, "%Y-%m-%d")
        except ValueError as error:
            raise HTTPException(
                status_code=400,
                detail="Follow-up date must use YYYY-MM-DD format",
            ) from error
        record.next_follow_up = update.next_follow_up
    if update.lead_status is not None:
        record.lead_status = update.lead_status
    if update.notes is not None:
        record.notes = update.notes.strip()
    db.commit()
    log_action(db, current_user.username, "UPDATE_CUSTOMER", f"Updated {record.name}")
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.get("/customers/follow-ups")
def get_customer_follow_ups(
    due: Optional[str] = None,
    db: Session = Depends(get_db),
):
    today = today_str()
    query = db.query(models.Customer).filter(models.Customer.next_follow_up != "")
    customers = query.order_by(models.Customer.next_follow_up).all()
    if due == "overdue":
        customers = [customer for customer in customers if customer.next_follow_up < today]
    elif due == "today":
        customers = [customer for customer in customers if customer.next_follow_up == today]
    return customers


@router.delete(
    "/customers/{customer_id}",
    dependencies=[Depends(require_admin)],
)
def delete_customer(
    customer_id: int,
    db: Session = Depends(get_db),
):
    record = (
        db.query(models.Customer)
        .filter(models.Customer.id == customer_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Customer not found")
    db.delete(record)
    db.commit()
    return {"ok": True}


@router.get("/customers/{customer_id}/ledger")
def get_customer_ledger(
    customer_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    customer = (
        db.query(models.Customer)
        .filter(models.Customer.id == customer_id)
        .first()
    )
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    customer_name = (customer.name or "").strip().lower()
    sales = [
        sale
        for sale in db.query(models.SaleOrder).all()
        if (sale.customer_name or "").strip().lower() == customer_name
        and (
            current_user.role == "admin"
            or sale.created_by == current_user.username
        )
    ]
    credit_notes = [
        note
        for note in db.query(models.CreditNote).all()
        if (note.customer_name or "").strip().lower() == customer_name
        and (
            current_user.role == "admin"
            or any(note.invoice_no == sale.invoice_no for sale in sales)
        )
    ]

    today = datetime.now().date()
    aging = {"0_30": 0.0, "31_60": 0.0, "60_plus": 0.0}
    entries = []
    for sale in sales:
        due = float(sale.balance_due or 0)
        try:
            invoice_date = datetime.strptime(
                (sale.invoice_date or "")[:10], "%Y-%m-%d"
            ).date()
            days_old = max(0, (today - invoice_date).days)
        except ValueError:
            days_old = 0
        if due > 0:
            bucket = "0_30" if days_old <= 30 else "31_60" if days_old <= 60 else "60_plus"
            aging[bucket] = round(aging[bucket] + due, 2)
        entries.append(
            {
                "date": sale.invoice_date or "",
                "doc_no": sale.invoice_no,
                "type": "Invoice",
                "debit": round(float(sale.total_amount or 0), 2),
                "credit": 0.0,
                "due": round(due, 2),
                "status": sale.payment_status or "",
            }
        )
    sale_ids = {sale.id for sale in sales}
    receipts = (
        db.query(models.PaymentReceipt)
        .filter(models.PaymentReceipt.sale_id.in_(sale_ids))
        .all()
        if sale_ids
        else []
    )
    for receipt in receipts:
        entries.append(
            {
                "date": receipt.paid_at or "",
                "doc_no": receipt.receipt_no,
                "type": "Payment Receipt",
                "debit": 0.0,
                "credit": round(float(receipt.amount or 0), 2),
                "due": 0.0,
                "status": receipt.payment_mode or "",
            }
        )
    for note in credit_notes:
        entries.append(
            {
                "date": note.cn_date or "",
                "doc_no": note.cn_no,
                "type": "Credit Note",
                "debit": 0.0,
                "credit": round(float(note.refund_amount or 0), 2),
                "due": 0.0,
                "status": note.reason or "Return",
            }
        )
    entries.sort(key=lambda entry: entry["date"], reverse=True)

    return {
        "customer": {
            "id": customer.id,
            "name": customer.name,
            "phone": customer.phone,
            "state_code": customer.state_code,
        },
        "summary": {
            "total_billed": round(sum(sale.total_amount or 0 for sale in sales), 2),
            "total_credit": round(
                sum(receipt.amount or 0 for receipt in receipts)
                + sum(note.refund_amount or 0 for note in credit_notes),
                2,
            ),
            "total_due": round(sum(sale.balance_due or 0 for sale in sales), 2),
            "aging": aging,
        },
        "entries": entries,
    }


@router.get("/transfers")
def get_transfers(db: Session = Depends(get_db)):
    return db.query(models.StockTransfer).order_by(models.StockTransfer.id).all()


@router.post("/transfers")
def create_transfer(
    transfer: TransferCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    product = (
        db.query(models.Product)
        .filter(models.Product.id == transfer.product_id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    if transfer.quantity <= 0:
        raise HTTPException(status_code=400, detail="Transfer quantity must be greater than zero")
    if transfer.from_warehouse == transfer.to_warehouse:
        raise HTTPException(
            status_code=400,
            detail="Source and destination warehouse must be different",
        )
    source = (
        db.query(models.Warehouse)
        .filter(
            models.Warehouse.name == transfer.from_warehouse,
            models.Warehouse.active.is_(True),
        )
        .first()
    )
    destination = (
        db.query(models.Warehouse)
        .filter(
            models.Warehouse.name == transfer.to_warehouse,
            models.Warehouse.active.is_(True),
        )
        .first()
    )
    if not source or not destination:
        raise HTTPException(status_code=400, detail="Select active source and destination warehouses")
    source_stock = _warehouse_stock(db, source.id, product)
    destination_stock = _warehouse_stock(db, destination.id, product)
    available = source_stock.quantity
    if available < transfer.quantity:
        raise HTTPException(
            status_code=400,
            detail=f"Only {available} units available in {transfer.from_warehouse}",
        )

    source_stock.quantity -= transfer.quantity
    destination_stock.quantity += transfer.quantity
    if source.name == "Main Godown":
        product.stock_qty = source_stock.quantity
    if destination.name == "Main Godown":
        product.stock_qty = destination_stock.quantity
    challan_no = f"TR-{db.query(models.StockTransfer).count() + 701}"
    record = models.StockTransfer(
        challan_no=challan_no,
        transfer_date=today_str(),
        from_warehouse=transfer.from_warehouse,
        to_warehouse=transfer.to_warehouse,
        product_id=product.id,
        product_name=product.name,
        quantity=transfer.quantity,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    log_action(
        db,
        current_user.username,
        "STOCK_TRANSFER",
        f"{challan_no}: {transfer.quantity}x {product.name} "
        f"({transfer.from_warehouse} -> {transfer.to_warehouse})",
    )
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.get("/purchases")
def get_purchases(db: Session = Depends(get_db)):
    return db.query(models.PurchaseOrder).order_by(models.PurchaseOrder.id).all()


@router.post("/purchases")
def create_purchase(
    purchase: PurchaseCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if not purchase.supplier_name.strip():
        raise HTTPException(status_code=400, detail="Supplier name is required")
    if (
        purchase.quantity <= 0
        or not math.isfinite(purchase.unit_cost)
        or purchase.unit_cost < 0
    ):
        raise HTTPException(status_code=400, detail="Invalid purchase quantity or unit cost")
    supplier_phone = validate_mobile(
        purchase.supplier_phone, field_name="Supplier mobile number"
    )
    product = (
        db.query(models.Product)
        .filter(models.Product.id == purchase.product_id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    warehouse = (
        db.query(models.Warehouse)
        .filter(
            models.Warehouse.id == purchase.warehouse_id,
            models.Warehouse.active.is_(True),
        )
        .first()
        if purchase.warehouse_id is not None
        else db.query(models.Warehouse)
        .filter(
            models.Warehouse.name == "Main Godown",
            models.Warehouse.active.is_(True),
        )
        .first()
    )
    if not warehouse:
        raise HTTPException(status_code=400, detail="Select an active warehouse")
    stock = _warehouse_stock(db, warehouse.id, product)
    stock.quantity += purchase.quantity
    if warehouse.name == "Main Godown":
        product.stock_qty = stock.quantity
    total_cost = round(purchase.quantity * purchase.unit_cost, 2)
    po_no = f"PO-{db.query(models.PurchaseOrder).count() + 501}"
    record = models.PurchaseOrder(
        po_no=po_no,
        po_date=today_str(),
        supplier_name=purchase.supplier_name.strip(),
        supplier_phone=supplier_phone,
        product_id=product.id,
        product_name=product.name,
        quantity=purchase.quantity,
        unit_cost=purchase.unit_cost,
        total_cost=total_cost,
        payment_status=purchase.payment_status,
        warehouse_id=warehouse.id,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    log_action(db, current_user.username, "CREATE_PURCHASE", f"Created {po_no}")
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.patch("/purchases/{purchase_id}/toggle")
def toggle_purchase(purchase_id: int, db: Session = Depends(get_db)):
    record = (
        db.query(models.PurchaseOrder)
        .filter(models.PurchaseOrder.id == purchase_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    record.payment_status = "Paid" if record.payment_status == "Pending" else "Pending"
    db.commit()
    return {"ok": True}


@router.delete(
    "/purchases/{purchase_id}",
    dependencies=[Depends(require_admin)],
)
def delete_purchase(
    purchase_id: int,
    db: Session = Depends(get_db),
):
    record = (
        db.query(models.PurchaseOrder)
        .filter(models.PurchaseOrder.id == purchase_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    product = db.query(models.Product).filter(models.Product.id == record.product_id).first()
    warehouse = (
        db.query(models.Warehouse).filter(models.Warehouse.id == record.warehouse_id).first()
        if record.warehouse_id
        else db.query(models.Warehouse).filter(models.Warehouse.name == "Main Godown").first()
    )
    if product and warehouse:
        stock = _warehouse_stock(db, warehouse.id, product)
        if stock.quantity < (record.quantity or 0):
            raise HTTPException(
                status_code=400,
                detail=f"Cannot delete purchase: only {stock.quantity} units remain in {warehouse.name}",
            )
        stock.quantity -= record.quantity or 0
        if warehouse.name == "Main Godown":
            product.stock_qty = stock.quantity
    db.delete(record)
    db.commit()
    return {"ok": True}


@router.post("/purchases/{purchase_id}/return")
def return_purchase(
    purchase_id: int,
    returned: PurchaseReturnIn,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    purchase = (
        db.query(models.PurchaseOrder)
        .filter(models.PurchaseOrder.id == purchase_id)
        .with_for_update()
        .first()
    )
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    if returned.quantity <= 0 or returned.quantity > (purchase.quantity or 0):
        raise HTTPException(status_code=400, detail="Invalid return quantity")
    product = (
        db.query(models.Product)
        .filter(models.Product.id == purchase.product_id)
        .first()
    )
    warehouse = (
        db.query(models.Warehouse).filter(models.Warehouse.id == purchase.warehouse_id).first()
        if purchase.warehouse_id
        else db.query(models.Warehouse).filter(models.Warehouse.name == "Main Godown").first()
    )
    if product and warehouse:
        stock = _warehouse_stock(db, warehouse.id, product)
        if stock.quantity < returned.quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient stock ({stock.quantity}) to return",
            )
        stock.quantity -= returned.quantity
        if warehouse.name == "Main Godown":
            product.stock_qty = stock.quantity
    deduction = round(returned.quantity * (purchase.unit_cost or 0), 2)
    purchase.quantity = (purchase.quantity or 0) - returned.quantity
    purchase.total_cost = max(
        0.0, round((purchase.total_cost or 0) - deduction, 2)
    )
    db.commit()
    log_action(
        db,
        current_user.username,
        "PURCHASE_RETURN",
        f"Returned {returned.quantity}x on {purchase.po_no} "
        f"(-₹{deduction}) - {returned.reason}",
    )
    return {column.name: getattr(purchase, column.name) for column in purchase.__table__.columns}


@router.post("/expenses", dependencies=[Depends(require_admin)])
def add_expense(expense: ExpenseCreate, db: Session = Depends(get_db)):
    if not expense.title.strip():
        raise HTTPException(status_code=400, detail="Expense title is required")
    if not math.isfinite(expense.amount) or expense.amount < 0:
        raise HTTPException(status_code=400, detail="Expense amount cannot be negative")
    record = models.Expense(
        expense_date=today_str(),
        title=expense.title.strip(),
        category=expense.category.strip(),
        amount=expense.amount,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


@router.get("/expenses", dependencies=[Depends(require_admin)])
def get_expenses(db: Session = Depends(get_db)):
    return db.query(models.Expense).order_by(models.Expense.id).all()


@router.delete(
    "/expenses/{expense_id}",
    dependencies=[Depends(require_admin)],
)
def delete_expense(
    expense_id: int,
    db: Session = Depends(get_db),
):
    record = (
        db.query(models.Expense)
        .filter(models.Expense.id == expense_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Expense not found")
    db.delete(record)
    db.commit()
    return {"ok": True}


@router.get("/export/expenses", dependencies=[Depends(require_admin)])
def export_expenses_csv(db: Session = Depends(get_db)):
    stream = io.StringIO()
    writer = csv.writer(stream)
    writer.writerow(["ID", "Date", "Title", "Category", "Amount"])
    for expense in db.query(models.Expense).all():
        writer.writerow(
            [
                expense.id,
                expense.expense_date,
                expense.title,
                expense.category,
                expense.amount or 0,
            ]
        )
    return StreamingResponse(
        iter([stream.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=expenses_report.csv"},
    )


@router.get("/analytics")
def get_analytics(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    warehouse_id: Optional[int] = None,
    salesperson: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    for label, value in (("Start", date_from), ("End", date_to)):
        try:
            if value:
                datetime.strptime(value, "%Y-%m-%d")
        except ValueError as error:
            raise HTTPException(status_code=400, detail=f"{label} date must use YYYY-MM-DD") from error
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=400, detail="Start date must be on or before end date")
    sales = db.query(models.SaleOrder).all()
    if current_user.role != "admin":
        sales = [
            sale for sale in sales
            if sale.created_by == current_user.username
        ]
    else:
        if salesperson:
            sales = [sale for sale in sales if sale.created_by == salesperson]
    if date_from:
        sales = [sale for sale in sales if (sale.invoice_date or "")[:10] >= date_from]
    if date_to:
        sales = [sale for sale in sales if (sale.invoice_date or "")[:10] <= date_to]
    if warehouse_id is not None:
        sales = [sale for sale in sales if sale.warehouse_id == warehouse_id]
    sales = [sale for sale in sales if sale.payment_status != "Cancelled"]
    employees = db.query(models.Employee).all()
    expenses = db.query(models.Expense).all()
    purchases = db.query(models.PurchaseOrder).all()
    if date_from:
        purchases = [purchase for purchase in purchases if (purchase.po_date or "")[:10] >= date_from]
    if date_to:
        purchases = [purchase for purchase in purchases if (purchase.po_date or "")[:10] <= date_to]
    if warehouse_id is not None:
        purchases = [purchase for purchase in purchases if purchase.warehouse_id == warehouse_id]
    if date_from:
        expenses = [expense for expense in expenses if (expense.expense_date or "")[:10] >= date_from]
    if date_to:
        expenses = [expense for expense in expenses if (expense.expense_date or "")[:10] <= date_to]
    if current_user.role != "admin":
        employees = []
        expenses = []
        purchases = []

    revenue = sum(sale.total_amount or 0.0 for sale in sales)
    pending_receivables = sum(sale.balance_due or 0.0 for sale in sales)
    vendor_dues = sum(
        purchase.total_cost or 0.0
        for purchase in purchases
        if purchase.payment_status == "Pending"
    )
    monthly_payroll = sum(
        round(
            ((employee.salary or 0.0) / 26.0)
            * (employee.attendance_days or 0),
            2,
        )
        for employee in employees
    )
    other_expenses = sum(expense.amount or 0.0 for expense in expenses)
    total_cost = (
        monthly_payroll
        + other_expenses
        + sum(purchase.total_cost or 0.0 for purchase in purchases)
    )
    product_sales = {}
    for sale in sales:
        try:
            items = json.loads(sale.items_json or "[]")
        except (TypeError, ValueError):
            items = []
        for item in items:
            name = item.get("name", "Item")
            product_sales[name] = product_sales.get(name, 0) + (
                item.get("line_total") or 0
            )

    if warehouse_id is not None:
        low_stock_count = (
            db.query(models.WarehouseStock)
            .filter(
                models.WarehouseStock.warehouse_id == warehouse_id,
                models.WarehouseStock.quantity <= 5,
            )
            .count()
        )
    else:
        low_stock_count = (
            db.query(models.WarehouseStock)
            .join(
                models.Warehouse,
                models.WarehouseStock.warehouse_id == models.Warehouse.id,
            )
            .filter(
                models.Warehouse.active.is_(True),
                models.WarehouseStock.quantity <= 5,
            )
            .count()
        )
    return {
        "total_revenue": round(revenue, 2),
        "pending_receivables": round(pending_receivables, 2),
        "vendor_dues": round(vendor_dues, 2),
        "monthly_payroll": round(monthly_payroll, 2),
        "other_expenses": round(other_expenses, 2),
        "net_profit": round(revenue - total_cost, 2),
        "active_employees": len(employees),
        "total_customers": db.query(models.Customer).count(),
        "low_stock_alerts": low_stock_count,
        "total_cgst": round(sum(sale.cgst_amount or 0.0 for sale in sales), 2),
        "total_sgst": round(sum(sale.sgst_amount or 0.0 for sale in sales), 2),
        "total_igst": round(sum(sale.igst_amount or 0.0 for sale in sales), 2),
        "top_products": product_sales,
    }


@router.get("/stock-ledger")
def get_stock_ledger(db: Session = Depends(get_db)):
    movements = []
    for purchase in db.query(models.PurchaseOrder).all():
        movements.append(
            {
                "date": purchase.po_date or "",
                "doc_no": purchase.po_no,
                "product_id": purchase.product_id,
                "product_name": purchase.product_name,
                "type": "Purchase IN",
                "qty_change": int(purchase.quantity or 0),
                "ref": f"Supplier: {purchase.supplier_name} ({purchase.payment_status})",
            }
        )
    for sale in db.query(models.SaleOrder).all():
        if sale.payment_status == "Cancelled":
            continue
        try:
            items = json.loads(sale.items_json or "[]")
        except (TypeError, ValueError):
            items = []
        for item in items:
            quantity = int(item.get("quantity") or 0)
            if quantity > 0:
                movements.append(
                    {
                        "date": sale.invoice_date or "",
                        "doc_no": sale.invoice_no,
                        "product_id": item.get("product_id"),
                        "product_name": item.get("name") or "",
                        "type": "Sale OUT",
                        "qty_change": -quantity,
                        "ref": f"Customer: {sale.customer_name}",
                    }
                )
    for transfer in db.query(models.StockTransfer).all():
        quantity = int(transfer.quantity or 0)
        if "Main" in (transfer.from_warehouse or ""):
            delta = -quantity
        elif "Main" in (transfer.to_warehouse or ""):
            delta = quantity
        else:
            delta = 0
        movements.append(
            {
                "date": transfer.transfer_date or "",
                "doc_no": transfer.challan_no,
                "product_id": transfer.product_id,
                "product_name": transfer.product_name,
                "type": "Warehouse Transfer",
                "qty_change": delta,
                "ref": f"{transfer.from_warehouse} -> {transfer.to_warehouse}",
            }
        )
    movements.sort(key=lambda movement: movement["date"], reverse=True)
    return movements
