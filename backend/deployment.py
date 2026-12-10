import json
import os
from datetime import date, timedelta

import models
from database import SessionLocal


def _seed_demo_data(db, admin):
    if not db.query(models.CompanySetting).first():
        db.add(
            models.CompanySetting(
                company_name="BizManage Demo Traders",
                gstin="",
                state_code="07",
                address="Demo address, New Delhi, India",
                phone="",
                logo_data="",
                signature_data="",
            )
        )

    warehouses = {
        warehouse.name: warehouse
        for warehouse in db.query(models.Warehouse).all()
    }
    for name in ("Main Godown", "Branch Store - 1"):
        if name not in warehouses:
            warehouse = models.Warehouse(name=name, active=True)
            db.add(warehouse)
            db.flush()
            warehouses[name] = warehouse

    product_specs = [
        ("DEMO-HEADSET", "Aster Wireless Headphones", 2499.0, 15, 3),
        ("DEMO-WATCH", "Nimbus Smartwatch", 7999.0, 8, 6),
        ("DEMO-POWERBANK", "Orbit Power Bank", 1999.0, 24, 4),
    ]
    products = []
    for sku, name, price, main_qty, branch_qty in product_specs:
        product = models.Product(
            sku=sku,
            name=name,
            stock_qty=main_qty,
            unit_price=price,
            batch_no="DEMO-BATCH",
            expiry_date="",
            serial_imei="",
        )
        db.add(product)
        db.flush()
        products.append(product)
        for warehouse in warehouses.values():
            quantity = (
                main_qty
                if warehouse.name == "Main Godown"
                else branch_qty
                if warehouse.name == "Branch Store - 1"
                else 0
            )
            db.add(
                models.WarehouseStock(
                    warehouse_id=warehouse.id,
                    product_id=product.id,
                    quantity=quantity,
                )
            )

    today = date.today()
    customers = []
    for name, email, state_code, follow_up_offset, notes in [
        ("Aarav Sharma", "aarav@example.test", "07", 0, "Demo lead: follow up about headphones."),
        ("Meera Iyer", "meera@example.test", "29", 2, "Demo customer: prefers WhatsApp updates."),
        ("Kabir Patel", "kabir@example.test", "24", -1, "Demo customer: requested a repeat order."),
    ]:
        customer = models.Customer(
            name=name,
            email=email,
            phone="",
            state_code=state_code,
            lead_status="Follow-up",
            notes=notes,
            next_follow_up=(today + timedelta(days=follow_up_offset)).isoformat(),
        )
        db.add(customer)
        db.flush()
        customers.append(customer)

    purchase_product = products[2]
    branch = warehouses["Branch Store - 1"]
    branch_power_stock = next(
        stock
        for stock in db.query(models.WarehouseStock).all()
        if stock.warehouse_id == branch.id and stock.product_id == purchase_product.id
    )
    branch_power_stock.quantity += 4
    db.add(
        models.PurchaseOrder(
            po_no="DEMO-PO-001",
            po_date=(today - timedelta(days=3)).isoformat(),
            supplier_name="Northstar Demo Supplies",
            supplier_phone="",
            product_id=purchase_product.id,
            product_name=purchase_product.name,
            quantity=4,
            unit_cost=1100.0,
            total_cost=4400.0,
            payment_status="Pending",
            warehouse_id=branch.id,
        )
    )

    sale_specs = [
        (0, 0, "Main Godown", 2, 2500.0, 2),
        (1, 1, "Branch Store - 1", 1, None, 1),
        (2, 2, "Main Godown", 3, 0.0, 0),
    ]
    for index, (customer_index, product_index, warehouse_name, quantity, paid, day_offset) in enumerate(sale_specs, 1):
        customer = customers[customer_index]
        product = products[product_index]
        warehouse = warehouses[warehouse_name]
        subtotal = round(product.unit_price * quantity, 2)
        tax = round(subtotal * 0.18, 2)
        total = round(subtotal + tax, 2)
        amount_paid = total if paid is None else min(paid, total)
        if warehouse.name == "Main Godown":
            stock = db.query(models.WarehouseStock).filter(
                models.WarehouseStock.warehouse_id == warehouse.id,
                models.WarehouseStock.product_id == product.id,
            ).first()
            stock.quantity -= quantity
            product.stock_qty = stock.quantity
        else:
            stock = db.query(models.WarehouseStock).filter(
                models.WarehouseStock.warehouse_id == warehouse.id,
                models.WarehouseStock.product_id == product.id,
            ).first()
            stock.quantity -= quantity

        sale = models.SaleOrder(
            invoice_no=f"DEMO-INV-{index:03d}",
            invoice_date=(today - timedelta(days=day_offset)).isoformat(),
            customer_name=customer.name,
            customer_phone="",
            place_of_supply_state=customer.state_code,
            items_json=json.dumps(
                [
                    {
                        "product_id": product.id,
                        "name": product.name,
                        "sku": product.sku,
                        "unit_price": product.unit_price,
                        "quantity": quantity,
                        "line_total": subtotal,
                    }
                ]
            ),
            subtotal_amount=subtotal,
            cgst_amount=round(tax / 2, 2) if customer.state_code == "07" else 0.0,
            sgst_amount=round(tax - round(tax / 2, 2), 2) if customer.state_code == "07" else 0.0,
            igst_amount=tax if customer.state_code != "07" else 0.0,
            tax_amount=tax,
            total_amount=total,
            amount_paid=amount_paid,
            balance_due=round(total - amount_paid, 2),
            payment_mode="UPI",
            payment_status=(
                "Paid"
                if amount_paid >= total
                else "Partially Paid"
                if amount_paid > 0
                else "Pending"
            ),
            vehicle_no="",
            warehouse_id=warehouse.id,
            created_by=admin.username,
        )
        db.add(sale)
        db.flush()
        if amount_paid:
            db.add(
                models.PaymentReceipt(
                    receipt_no=f"DEMO-RCPT-{index:03d}",
                    sale_id=sale.id,
                    amount=amount_paid,
                    paid_at=sale.invoice_date,
                    payment_mode="UPI",
                    reference="Synthetic demo payment",
                    received_by=admin.username,
                )
            )

    quote_product = products[1]
    quote_subtotal = quote_product.unit_price
    quote_tax = round(quote_subtotal * 0.18, 2)
    db.add(
        models.Quotation(
            quote_no="DEMO-QT-001",
            quote_date=today.isoformat(),
            customer_name=customers[1].name,
            customer_phone="",
            items_json=json.dumps(
                [
                    {
                        "product_id": quote_product.id,
                        "name": quote_product.name,
                        "sku": quote_product.sku,
                        "unit_price": quote_product.unit_price,
                        "quantity": 1,
                        "line_total": quote_subtotal,
                    }
                ]
            ),
            subtotal_amount=quote_subtotal,
            gst_percent=18.0,
            tax_amount=quote_tax,
            total_amount=round(quote_subtotal + quote_tax, 2),
            status="Open",
        )
    )
    db.add(
        models.Employee(
            name="Riya Verma",
            department="Sales",
            designation="Sales Executive",
            salary=32000.0,
            attendance_days=24,
        )
    )
    db.add(
        models.Expense(
            expense_date=(today - timedelta(days=1)).isoformat(),
            title="Demo office supplies",
            category="Operations",
            amount=850.0,
        )
    )


def initialize_deployment_data():
    db = SessionLocal()
    try:
        admin = (
            db.query(models.User)
            .filter(models.User.role == "admin")
            .first()
        )
        if admin and not admin.is_active:
            raise RuntimeError("The configured admin account is disabled")
        if not admin:
            username = (os.getenv("ADMIN_USERNAME") or "admin").strip()
            password = os.getenv("ADMIN_PASSWORD") or ""
            if not username:
                raise RuntimeError("ADMIN_USERNAME must not be empty")
            if len(password) < 12 or not password.strip():
                raise RuntimeError(
                    "Set ADMIN_PASSWORD to a value of at least 12 characters"
                )
            if db.query(models.User).filter(models.User.username == username).first():
                raise RuntimeError(
                    "ADMIN_USERNAME belongs to a non-admin user; choose another username"
                )
            from routers.auth_settings import hash_password

            admin = models.User(
                username=username,
                password=hash_password(password),
                full_name="Demo Administrator",
                role="admin",
                is_active=True,
                session_version=0,
            )
            db.add(admin)
            db.flush()

        demo_mode = (os.getenv("DEMO_MODE") or "").lower() == "true"
        data_exists = any(
            db.query(model.id).first()
            for model in (models.Product, models.Customer, models.SaleOrder)
        )
        if demo_mode and not data_exists:
            _seed_demo_data(db, admin)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
