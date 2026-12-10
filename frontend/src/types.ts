export type Role = 'admin' | 'staff'

export interface User {
  username: string
  full_name: string
  role: Role
}

export interface UserRecord extends User {
  id: number
  is_active: boolean
}

export interface CompanySettings {
  company_name: string
  gstin: string
  state_code: string
  address: string
  phone: string
  logo_data: string
  signature_data: string
  session_invalidated?: boolean
}

export interface Product {
  id: number
  sku: string
  name: string
  stock_qty: number
  unit_price: number
  batch_no: string
  expiry_date: string
  serial_imei: string
}

export interface Warehouse {
  id: number
  name: string
  active: boolean
}

export interface WarehouseStock {
  warehouse_id: number
  warehouse_name: string
  product_id: number
  sku: string
  product_name: string
  quantity: number
}

export interface InvoiceItem {
  product_id: number
  name: string
  sku?: string
  unit_price: number
  quantity: number
  line_total: number
}

export interface Sale {
  id: number
  invoice_no: string
  invoice_date: string
  customer_name: string
  customer_phone: string
  place_of_supply_state: string
  items_json: string
  subtotal_amount: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  tax_amount: number
  total_amount: number
  amount_paid: number
  balance_due: number
  payment_mode: string
  payment_status: string
  vehicle_no: string
  warehouse_id: number | null
  created_by: string
}

export interface Quotation {
  id: number
  quote_no: string
  quote_date: string
  customer_name: string
  customer_phone: string
  items_json: string
  subtotal_amount: number
  gst_percent: number
  tax_amount: number
  total_amount: number
  status: string
}

export interface PaymentReceipt {
  id: number
  receipt_no: string
  sale_id: number
  invoice_no: string
  customer_name: string
  amount: number
  paid_at: string
  payment_mode: string
  reference: string
  received_by: string
}

export interface CreditNote {
  id: number
  cn_no: string
  cn_date: string
  invoice_no: string
  customer_name: string
  product_id: number
  product_name: string
  quantity: number
  refund_amount: number
  reason: string
}

export interface Customer {
  id: number
  name: string
  email: string
  phone: string
  state_code: string
  lead_status: 'New' | 'Follow-up' | 'Won'
  next_follow_up: string
  notes: string
}

export interface Employee {
  id: number
  name: string
  department: string
  designation: string
  salary: number
  attendance_days: number
}

export interface PurchaseOrder {
  id: number
  po_no: string
  po_date: string
  supplier_name: string
  supplier_phone: string
  product_id: number
  product_name: string
  quantity: number
  unit_cost: number
  total_cost: number
  payment_status: 'Pending' | 'Paid'
  warehouse_id: number | null
}

export interface StockTransfer {
  id: number
  challan_no: string
  transfer_date: string
  from_warehouse: string
  to_warehouse: string
  product_id: number
  product_name: string
  quantity: number
}

export interface Expense {
  id: number
  expense_date: string
  title: string
  category: string
  amount: number
}

export interface AuditLog {
  id: number
  timestamp: string
  username: string
  action: string
  details: string
}

export interface Analytics {
  total_revenue: number
  pending_receivables: number
  vendor_dues: number
  monthly_payroll: number
  other_expenses: number
  net_profit: number
  active_employees: number
  total_customers: number
  low_stock_alerts: number
  total_cgst: number
  total_sgst: number
  total_igst: number
  top_products: Record<string, number>
}

export interface BackupStatus {
  enabled: boolean
  schedule: string
  retention_days: number | null
  backup_count: number
  latest_backup: string | null
  latest_backup_at: string | null
  next_run: string
  last_error: string | null
}

export interface CustomerLedger {
  customer: {
    id: number
    name: string
    phone: string
    state_code: string
  }
  summary: {
    total_billed: number
    total_credit: number
    total_due: number
    aging: {
      '0_30': number
      '31_60': number
      '60_plus': number
    }
  }
  entries: Array<{
    date: string
    doc_no: string
    type: string
    debit: number
    credit: number
    due: number
    status: string
  }>
}

export interface StockLedgerEntry {
  date: string
  doc_no: string
  product_id: number | null
  product_name: string
  type: string
  qty_change: number
  ref: string
}

export interface ErpData {
  warehouses: Warehouse[]
  warehouseStock: WarehouseStock[]
  products: Product[]
  quotations: Quotation[]
  sales: Sale[]
  payments: PaymentReceipt[]
  creditNotes: CreditNote[]
  customers: Customer[]
  employees: Employee[]
  purchases: PurchaseOrder[]
  transfers: StockTransfer[]
  expenses: Expense[]
  users: UserRecord[]
  auditLogs: AuditLog[]
  analytics: Analytics | null
  backupStatus: BackupStatus | null
}
