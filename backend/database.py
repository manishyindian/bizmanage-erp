import os

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SQLITE_URL = f"sqlite:///{os.path.join(BASE_DIR, 'business_erp.db')}"

raw_url = (os.getenv("DATABASE_URL") or "").strip()
if raw_url:
    if raw_url.startswith("postgres://"):
        raw_url = raw_url.replace("postgres://", "postgresql+psycopg2://", 1)
    elif raw_url.startswith("postgresql://"):
        raw_url = raw_url.replace(
            "postgresql://", "postgresql+psycopg2://", 1
        )
    DATABASE_URL = raw_url
    engine = create_engine(DATABASE_URL, pool_pre_ping=True)
else:
    DATABASE_URL = SQLITE_URL
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False},
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_columns():
    insp = inspect(engine)
    migrations = {
        "users": {
            "session_version": "INTEGER DEFAULT 0",
        },
        "customers": {
            "state_code": "VARCHAR(50) DEFAULT '07'",
            "next_follow_up": "VARCHAR(50) DEFAULT ''",
        },
        "sales_orders": {
            "warehouse_id": "INTEGER",
            "created_by": "VARCHAR(255) DEFAULT ''",
        },
        "purchase_orders": {
            "warehouse_id": "INTEGER",
        },
    }
    for table_name, columns in migrations.items():
        if not insp.has_table(table_name):
            continue
        existing = {column["name"] for column in insp.get_columns(table_name)}
        for column_name, definition in columns.items():
            if column_name not in existing:
                with engine.begin() as connection:
                    connection.execute(
                        text(
                            f"ALTER TABLE {table_name} ADD COLUMN "
                            f"{column_name} {definition}"
                        )
                    )


def migrate_existing_data():
    import models

    db = SessionLocal()
    try:
        warehouse_names = {
            "Main Godown",
            "Branch Store - 1",
            "Branch Store - 2",
        }
        transfers = db.query(models.StockTransfer).all()
        for transfer in transfers:
            if transfer.from_warehouse:
                warehouse_names.add(transfer.from_warehouse)
            if transfer.to_warehouse:
                warehouse_names.add(transfer.to_warehouse)

        for name in sorted(warehouse_names, key=lambda value: (value != "Main Godown", value)):
            warehouse = (
                db.query(models.Warehouse)
                .filter(models.Warehouse.name == name)
                .first()
            )
            if not warehouse:
                db.add(models.Warehouse(name=name, active=True))
        db.commit()

        main_warehouse = (
            db.query(models.Warehouse)
            .filter(models.Warehouse.name == "Main Godown")
            .first()
        )
        if not main_warehouse:
            raise RuntimeError("Unable to initialize the Main Godown warehouse")

        warehouses = db.query(models.Warehouse).all()
        products = db.query(models.Product).all()
        for product in products:
            main_stock = (
                db.query(models.WarehouseStock)
                .filter(
                    models.WarehouseStock.warehouse_id == main_warehouse.id,
                    models.WarehouseStock.product_id == product.id,
                )
                .first()
            )
            if not main_stock:
                db.add(
                    models.WarehouseStock(
                        warehouse_id=main_warehouse.id,
                        product_id=product.id,
                        quantity=product.stock_qty or 0,
                    )
                )

            for warehouse in warehouses:
                if warehouse.id == main_warehouse.id:
                    continue
                branch_stock = (
                    db.query(models.WarehouseStock)
                    .filter(
                        models.WarehouseStock.warehouse_id == warehouse.id,
                        models.WarehouseStock.product_id == product.id,
                    )
                    .first()
                )
                if branch_stock:
                    continue
                balance = sum(
                    (transfer.quantity or 0)
                    * (
                        (1 if transfer.to_warehouse == warehouse.name else 0)
                        - (1 if transfer.from_warehouse == warehouse.name else 0)
                    )
                    for transfer in transfers
                    if transfer.product_id == product.id
                )
                db.add(
                    models.WarehouseStock(
                        warehouse_id=warehouse.id,
                        product_id=product.id,
                        quantity=max(0, balance),
                    )
                )

        for sale in db.query(models.SaleOrder).all():
            if sale.warehouse_id is None:
                sale.warehouse_id = main_warehouse.id
            if not sale.created_by:
                sale.created_by = "legacy"
        for purchase in db.query(models.PurchaseOrder).all():
            if purchase.warehouse_id is None:
                purchase.warehouse_id = main_warehouse.id

        for sale in db.query(models.SaleOrder).all():
            if (sale.amount_paid or 0) <= 0:
                continue
            existing_receipt = (
                db.query(models.PaymentReceipt)
                .filter(models.PaymentReceipt.sale_id == sale.id)
                .first()
            )
            if not existing_receipt:
                db.add(
                    models.PaymentReceipt(
                        receipt_no=f"RCPT-OPEN-{sale.id}",
                        sale_id=sale.id,
                        amount=sale.amount_paid,
                        paid_at=sale.invoice_date or "",
                        payment_mode=sale.payment_mode or "UPI",
                        reference="Opening balance migration",
                        received_by=sale.created_by or "legacy",
                    )
                )
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def init_db():
    import models

    models.Base.metadata.create_all(bind=engine)
    ensure_columns()
    migrate_existing_data()
