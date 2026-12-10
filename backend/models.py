from sqlalchemy import Boolean, Column, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import declarative_base


Base = declarative_base()


class CompanySetting(Base):
    __tablename__ = "company_settings"
    id = Column(Integer, primary_key=True, index=True)
    company_name = Column(String, default="BizManage Pro Enterprise")
    gstin = Column(String, default="07AABCU9603R1ZM")
    state_code = Column(String, default="07")
    address = Column(String, default="Sector 62, Noida, Uttar Pradesh - 201309")
    phone = Column(String, default="+91 9876543210")
    logo_data = Column(Text, default="")
    signature_data = Column(Text, default="")


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True)
    password = Column(String)
    full_name = Column(String)
    role = Column(String, default="staff")
    is_active = Column(Boolean, default=True)
    session_version = Column(Integer, default=0, nullable=False)


class Employee(Base):
    __tablename__ = "employees"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String)
    department = Column(String)
    designation = Column(String, default="Executive")
    salary = Column(Float, default=0.0)
    attendance_days = Column(Integer, default=26)


class Customer(Base):
    __tablename__ = "customers"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String)
    email = Column(String, default="")
    phone = Column(String, default="")
    state_code = Column(String, default="07")
    lead_status = Column(String, default="New")
    notes = Column(String, default="")
    next_follow_up = Column(String, default="")


class Product(Base):
    __tablename__ = "products"
    id = Column(Integer, primary_key=True, index=True)
    sku = Column(String, unique=True, index=True)
    name = Column(String)
    stock_qty = Column(Integer, default=0)
    unit_price = Column(Float, default=0.0)
    batch_no = Column(String, default="BATCH-01")
    expiry_date = Column(String, default="")
    serial_imei = Column(String, default="")


class Warehouse(Base):
    __tablename__ = "warehouses"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False, index=True)
    active = Column(Boolean, default=True, nullable=False)


class WarehouseStock(Base):
    __tablename__ = "warehouse_stocks"
    __table_args__ = (
        UniqueConstraint("warehouse_id", "product_id", name="uq_warehouse_product"),
    )
    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    quantity = Column(Integer, default=0, nullable=False)


class StockTransfer(Base):
    __tablename__ = "stock_transfers"
    id = Column(Integer, primary_key=True, index=True)
    challan_no = Column(String, unique=True)
    transfer_date = Column(String)
    from_warehouse = Column(String)
    to_warehouse = Column(String)
    product_id = Column(Integer)
    product_name = Column(String)
    quantity = Column(Integer, default=0)


class Quotation(Base):
    __tablename__ = "quotations"
    id = Column(Integer, primary_key=True, index=True)
    quote_no = Column(String, unique=True)
    quote_date = Column(String)
    customer_name = Column(String)
    customer_phone = Column(String, default="")
    items_json = Column(Text, default="[]")
    subtotal_amount = Column(Float, default=0.0)
    gst_percent = Column(Float, default=18.0)
    tax_amount = Column(Float, default=0.0)
    total_amount = Column(Float, default=0.0)
    status = Column(String, default="Open")


class SaleOrder(Base):
    __tablename__ = "sales_orders"
    id = Column(Integer, primary_key=True, index=True)
    invoice_no = Column(String, unique=True)
    invoice_date = Column(String)
    customer_name = Column(String)
    customer_phone = Column(String, default="")
    place_of_supply_state = Column(String, default="07")
    items_json = Column(Text, default="[]")
    subtotal_amount = Column(Float, default=0.0)
    cgst_amount = Column(Float, default=0.0)
    sgst_amount = Column(Float, default=0.0)
    igst_amount = Column(Float, default=0.0)
    tax_amount = Column(Float, default=0.0)
    total_amount = Column(Float, default=0.0)
    amount_paid = Column(Float, default=0.0)
    balance_due = Column(Float, default=0.0)
    payment_mode = Column(String, default="UPI")
    payment_status = Column(String, default="Pending")
    vehicle_no = Column(String, default="")
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=True)
    created_by = Column(String, default="")


class CreditNote(Base):
    __tablename__ = "credit_notes"
    id = Column(Integer, primary_key=True, index=True)
    cn_no = Column(String, unique=True)
    cn_date = Column(String)
    invoice_no = Column(String)
    customer_name = Column(String)
    product_id = Column(Integer)
    product_name = Column(String)
    quantity = Column(Integer, default=0)
    refund_amount = Column(Float, default=0.0)
    reason = Column(String, default="Customer Return")


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    id = Column(Integer, primary_key=True, index=True)
    po_no = Column(String, unique=True)
    po_date = Column(String)
    supplier_name = Column(String)
    supplier_phone = Column(String, default="")
    product_id = Column(Integer)
    product_name = Column(String)
    quantity = Column(Integer, default=0)
    unit_cost = Column(Float, default=0.0)
    total_cost = Column(Float, default=0.0)
    payment_status = Column(String, default="Pending")
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=True)


class PaymentReceipt(Base):
    __tablename__ = "payment_receipts"
    id = Column(Integer, primary_key=True, index=True)
    receipt_no = Column(String, unique=True, nullable=False, index=True)
    sale_id = Column(Integer, ForeignKey("sales_orders.id"), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    paid_at = Column(String, nullable=False)
    payment_mode = Column(String, default="UPI")
    reference = Column(String, default="")
    received_by = Column(String, default="")


class Expense(Base):
    __tablename__ = "expenses"
    id = Column(Integer, primary_key=True, index=True)
    expense_date = Column(String)
    title = Column(String)
    category = Column(String)
    amount = Column(Float, default=0.0)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(Integer, primary_key=True, index=True)
    timestamp = Column(String)
    username = Column(String)
    action = Column(String)
    details = Column(String)