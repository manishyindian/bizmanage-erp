import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { AlertCircle, ArrowRightLeft, Package, RefreshCw, ShoppingCart } from 'lucide-react'
import JsBarcode from 'jsbarcode'
import { api } from '../lib/api'
import type {
  Product,
  PurchaseOrder,
  Role,
  StockLedgerEntry,
  StockTransfer,
  Warehouse,
  WarehouseStock,
} from '../types'
import { formatCurrency, formatDate } from '../lib/format'
import { printRecord } from '../lib/print'

export type InventoryOperationsPage = 'inventory' | 'transfers' | 'purchases'

interface InventoryOperationsProps {
  page: InventoryOperationsPage
  userRole: Role
}

interface ProductForm {
  sku: string
  name: string
  stock_qty: string
  unit_price: string
  batch_no: string
  expiry_date: string
  serial_imei: string
}

interface TransferForm {
  from_warehouse: string
  to_warehouse: string
  product_id: string
  quantity: string
}

interface PurchaseForm {
  supplier_name: string
  supplier_phone: string
  product_id: string
  warehouse_id: string
  quantity: string
  unit_cost: string
  payment_status: 'Pending' | 'Paid'
}

const emptyProductForm: ProductForm = {
  sku: '',
  name: '',
  stock_qty: '',
  unit_price: '',
  batch_no: '',
  expiry_date: '',
  serial_imei: '',
}

const emptyTransferForm: TransferForm = {
  from_warehouse: '',
  to_warehouse: '',
  product_id: '',
  quantity: '1',
}

const emptyPurchaseForm: PurchaseForm = {
  supplier_name: '',
  supplier_phone: '',
  product_id: '',
  warehouse_id: '',
  quantity: '',
  unit_cost: '',
  payment_status: 'Pending',
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function stockAt(
  stock: WarehouseStock[],
  warehouseId: number | string,
  productId: number | string,
): number {
  return stock.find((row) =>
    row.warehouse_id === Number(warehouseId) && row.product_id === Number(productId),
  )?.quantity ?? 0
}

export function InventoryOperations({ page, userRole }: InventoryOperationsProps) {
  const [products, setProducts] = useState<Product[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [warehouseStock, setWarehouseStock] = useState<WarehouseStock[]>([])
  const [transfers, setTransfers] = useState<StockTransfer[]>([])
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [productForm, setProductForm] = useState<ProductForm>(emptyProductForm)
  const [transferForm, setTransferForm] = useState<TransferForm>(emptyTransferForm)
  const [purchaseForm, setPurchaseForm] = useState<PurchaseForm>(emptyPurchaseForm)
  const [warehouseName, setWarehouseName] = useState('')

  const loadData = useCallback(async (active?: () => boolean) => {
    setLoading(true)
    setError('')
    try {
      if (page === 'inventory') {
        const [nextProducts, nextStock, nextWarehouses] = await Promise.all([
          api.get<Product[]>('/api/products'),
          api.get<WarehouseStock[]>('/api/warehouse-stock'),
          api.get<Warehouse[]>('/api/warehouses'),
        ])
        if (active && !active()) return
        setProducts(nextProducts)
        setWarehouseStock(nextStock)
        setWarehouses(nextWarehouses)
      } else if (page === 'transfers') {
        const [nextTransfers, nextProducts, nextWarehouses, nextStock] = await Promise.all([
          api.get<StockTransfer[]>('/api/transfers'),
          api.get<Product[]>('/api/products'),
          api.get<Warehouse[]>('/api/warehouses'),
          api.get<WarehouseStock[]>('/api/warehouse-stock'),
        ])
        if (active && !active()) return
        setTransfers(nextTransfers)
        setProducts(nextProducts)
        setWarehouses(nextWarehouses)
        setWarehouseStock(nextStock)
        const availableWarehouses = nextWarehouses.filter((item) => item.active)
        const firstWarehouse = availableWarehouses[0]?.name || ''
        const secondWarehouse = availableWarehouses.find((item) => item.name !== firstWarehouse)?.name || ''
        setTransferForm((current) => {
          const from = availableWarehouses.some((item) => item.name === current.from_warehouse)
            ? current.from_warehouse
            : firstWarehouse
          const to = availableWarehouses.some((item) =>
            item.name === current.to_warehouse && item.name !== from,
          ) ? current.to_warehouse : availableWarehouses.find((item) => item.name !== from)?.name || secondWarehouse
          return { ...current, from_warehouse: from, to_warehouse: to }
        })
      } else {
        const [nextPurchases, nextProducts, nextWarehouses, nextStock] = await Promise.all([
          api.get<PurchaseOrder[]>('/api/purchases'),
          api.get<Product[]>('/api/products'),
          api.get<Warehouse[]>('/api/warehouses'),
          api.get<WarehouseStock[]>('/api/warehouse-stock'),
        ])
        if (active && !active()) return
        setPurchases(nextPurchases)
        setProducts(nextProducts)
        setWarehouses(nextWarehouses)
        setWarehouseStock(nextStock)
        const availableWarehouses = nextWarehouses.filter((item) => item.active)
        setPurchaseForm((current) => ({
          ...current,
          warehouse_id: availableWarehouses.some((item) => String(item.id) === current.warehouse_id)
            ? current.warehouse_id
            : String(availableWarehouses[0]?.id || ''),
        }))
      }
    } catch (loadError) {
      if (!active || active()) setError(errorMessage(loadError))
    } finally {
      if (!active || active()) setLoading(false)
    }
  }, [page])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void loadData(() => active)
    })
    return () => {
      active = false
    }
  }, [loadData])

  const activeWarehouses = useMemo(
    () => warehouses.filter((warehouse) => warehouse.active),
    [warehouses],
  )

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLowerCase()
    return products.filter((product) =>
      !query || [product.sku, product.name, product.batch_no, product.serial_imei]
        .some((value) => (value || '').toLowerCase().includes(query)),
    )
  }, [products, search])

  const handleProductSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const stock_qty = Number(productForm.stock_qty)
    const unit_price = Number(productForm.unit_price)
    if (!productForm.sku.trim() || !productForm.name.trim()) {
      setError('Enter both a SKU and product name.')
      return
    }
    if (!Number.isInteger(stock_qty) || stock_qty < 0 || !Number.isFinite(unit_price) || unit_price < 0) {
      setError('Opening stock must be a non-negative whole number and price must be zero or more.')
      return
    }
    await mutate(async () => {
      await api.post<Product>('/api/products', {
        sku: productForm.sku.trim(),
        name: productForm.name.trim(),
        stock_qty,
        unit_price,
        batch_no: productForm.batch_no.trim() || 'BATCH-01',
        expiry_date: productForm.expiry_date,
        serial_imei: productForm.serial_imei.trim(),
      })
      setProductForm(emptyProductForm)
    })
  }

  const handleTransferSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const quantity = Number(transferForm.quantity)
    const productId = Number(transferForm.product_id)
    const source = activeWarehouses.find((warehouse) => warehouse.name === transferForm.from_warehouse)
    const available = source ? stockAt(warehouseStock, source.id, productId) : 0
    if (!source || !activeWarehouses.some((warehouse) => warehouse.name === transferForm.to_warehouse)) {
      setError('Select active source and destination warehouses.')
      return
    }
    if (transferForm.from_warehouse === transferForm.to_warehouse) {
      setError('Source and destination warehouses must be different.')
      return
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || !productId) {
      setError('Select a product and enter a positive whole-number quantity.')
      return
    }
    if (quantity > available) {
      setError(`Only ${available} units are available in ${source.name}.`)
      return
    }
    await mutate(async () => {
      await api.post<StockTransfer>('/api/transfers', {
        from_warehouse: transferForm.from_warehouse,
        to_warehouse: transferForm.to_warehouse,
        product_id: productId,
        quantity,
      })
      setTransferForm((current) => ({ ...emptyTransferForm, from_warehouse: current.from_warehouse, to_warehouse: current.to_warehouse }))
    })
  }

  const handlePurchaseSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const quantity = Number(purchaseForm.quantity)
    const unit_cost = Number(purchaseForm.unit_cost)
    const productId = Number(purchaseForm.product_id)
    const warehouseId = Number(purchaseForm.warehouse_id)
    if (!purchaseForm.supplier_name.trim() || !productId || !warehouseId) {
      setError('Enter a supplier name and select a product and warehouse.')
      return
    }
    if (purchaseForm.supplier_phone && !/^[6-9]\d{9}$/.test(purchaseForm.supplier_phone)) {
      setError('Enter a valid 10-digit supplier mobile number or leave it blank.')
      return
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(unit_cost) || unit_cost < 0) {
      setError('Quantity must be a positive whole number and unit cost must be zero or more.')
      return
    }
    await mutate(async () => {
      await api.post<PurchaseOrder>('/api/purchases', {
        supplier_name: purchaseForm.supplier_name.trim(),
        supplier_phone: purchaseForm.supplier_phone,
        product_id: productId,
        quantity,
        unit_cost,
        payment_status: purchaseForm.payment_status,
        warehouse_id: warehouseId,
      })
      setPurchaseForm((current) => ({
        ...emptyPurchaseForm,
        warehouse_id: current.warehouse_id,
      }))
    })
  }

  const mutate = async (operation: () => Promise<void>) => {
    setSaving(true)
    setError('')
    try {
      await operation()
      await loadData()
    } catch (mutationError) {
      setError(errorMessage(mutationError))
    } finally {
      setSaving(false)
    }
  }

  const addWarehouse = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!warehouseName.trim()) {
      setError('Enter a warehouse name.')
      return
    }
    await mutate(async () => {
      await api.post<Warehouse>('/api/warehouses', { name: warehouseName.trim() })
      setWarehouseName('')
    })
  }

  const toggleWarehouse = async (warehouse: Warehouse) => mutate(async () => {
    await api.patch(`/api/warehouses/${warehouse.id}`, { active: !warehouse.active })
  })

  const deleteProduct = async (product: Product) => {
    if (!window.confirm(`Delete product ${product.name}?`)) return
    await mutate(async () => {
      await api.delete(`/api/products/${product.id}`)
    })
  }

  const togglePurchasePayment = async (purchase: PurchaseOrder) => mutate(async () => {
    await api.patch(`/api/purchases/${purchase.id}/toggle`, {})
  })

  const returnPurchase = async (purchase: PurchaseOrder) => {
    const quantityText = window.prompt(`Return quantity for ${purchase.po_no} (maximum ${purchase.quantity}):`, '1')
    if (quantityText === null) return
    const quantity = Number(quantityText)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > purchase.quantity) {
      setError(`Enter a whole number between 1 and ${purchase.quantity}.`)
      return
    }
    const reason = window.prompt('Return reason:', 'Damaged / Excess Stock') || 'Purchase Return'
    await mutate(async () => {
      await api.post(`/api/purchases/${purchase.id}/return`, { quantity, reason })
    })
  }

  const exportStockLedger = async () => {
    setError('')
    try {
      const entries = await api.get<StockLedgerEntry[]>('/api/stock-ledger')
      if (!entries.length) {
        setError('No stock movement entries found.')
        return
      }
      const rows = [
        ['Date', 'Document', 'Product', 'Type', 'Quantity change', 'Reference'],
        ...entries.map((entry) => [
          entry.date,
          entry.doc_no,
          entry.product_name,
          entry.type,
          entry.qty_change,
          entry.ref,
        ]),
      ]
      const csv = rows.map((row) => row.map((value) => {
        const text = String(value ?? '')
        return `"${text.replace(/"/g, '""')}"`
      }).join(',')).join('\r\n')
      const objectUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = `stock_ledger_${new Date().toISOString().slice(0, 10)}.csv`
      link.click()
      URL.revokeObjectURL(objectUrl)
    } catch (exportError) {
      setError(errorMessage(exportError))
    }
  }

  const printBarcode = (product: Product) => {
    try {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      JsBarcode(svg, product.sku, { format: 'CODE128', width: 2, height: 45, displayValue: true })
      printRecord(
        'Product barcode label',
        'BizManage ERP',
        [['Product', product.name], ['SKU', product.sku], ['Price', formatCurrency(product.unit_price)]],
        svg,
      )
    } catch (printError) {
      setError(errorMessage(printError))
    }
  }

  const pageTitle = page === 'inventory'
    ? 'Inventory'
    : page === 'transfers' ? 'Warehouse transfers' : 'Purchases'
  const selectedSource = activeWarehouses.find((warehouse) =>
    warehouse.name === transferForm.from_warehouse,
  )
  const selectedTransferStock = selectedSource && transferForm.product_id
    ? stockAt(warehouseStock, selectedSource.id, transferForm.product_id)
    : null
  const selectedPurchaseWarehouse = activeWarehouses.find((warehouse) =>
    String(warehouse.id) === purchaseForm.warehouse_id,
  )

  return (
    <>
      <header className="page-heading">
        <div>
          <h2>{pageTitle}</h2>
          <p>
            {page === 'inventory'
              ? 'Track products, batches and stock across warehouses.'
              : page === 'transfers'
                ? 'Move stock between active warehouses with availability checks.'
                : 'Record supplier orders and review received stock by warehouse.'}
          </p>
        </div>
        <div className="page-heading-actions">
          {page === 'inventory' && <button className="button button-secondary" onClick={() => void exportStockLedger()} type="button">Export stock ledger</button>}
          <button className="button button-secondary" disabled={loading || saving} onClick={() => void loadData()} type="button">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      {error && <div className="notice notice-error" role="alert"><AlertCircle size={16} />{error}</div>}
      {loading && <div className="notice" role="status">Loading {pageTitle.toLowerCase()}…</div>}

      {page === 'inventory' && (
        <>
          {userRole === 'admin' && (
            <section className="card">
              <div className="card-heading"><div><h3>Warehouse management</h3><p>Manage active locations used by purchases, invoices and transfers.</p></div></div>
              <div className="card-body">
                <form className="form-grid" onSubmit={(event) => void addWarehouse(event)}>
                  <div className="field"><label htmlFor="warehouse-name">New warehouse</label><input id="warehouse-name" required value={warehouseName} onChange={(event) => setWarehouseName(event.target.value)} /></div>
                  <div className="field align-end"><button className="button" disabled={saving} type="submit">Add warehouse</button></div>
                </form>
                <div className="table-wrap">
                  <table className="data-table"><thead><tr><th>Warehouse</th><th>Status</th><th>Action</th></tr></thead><tbody>
                    {warehouses.map((warehouse) => <tr key={warehouse.id}><td><strong>{warehouse.name}</strong></td><td>{warehouse.active ? 'Active' : 'Inactive'}</td><td>{warehouse.name === 'Main Godown' ? 'Primary location' : <button className="button button-secondary" disabled={saving} onClick={() => void toggleWarehouse(warehouse)} type="button">{warehouse.active ? 'Deactivate' : 'Activate'}</button>}</td></tr>)}
                  </tbody></table>
                </div>
              </div>
            </section>
          )}
          <section className="card">
            <div className="card-heading">
              <div><h3>Add product</h3><p>Create a product with initial stock in Main Godown.</p></div>
            </div>
            <div className="card-body">
              <form className="form-grid" onSubmit={(event) => void handleProductSubmit(event)}>
                <div className="field"><label htmlFor="inventory-sku">SKU / barcode</label><input id="inventory-sku" required value={productForm.sku} onChange={(event) => setProductForm({ ...productForm, sku: event.target.value })} /></div>
                <div className="field"><label htmlFor="inventory-name">Product name</label><input id="inventory-name" required value={productForm.name} onChange={(event) => setProductForm({ ...productForm, name: event.target.value })} /></div>
                <div className="field"><label htmlFor="inventory-quantity">Opening stock</label><input id="inventory-quantity" type="number" min="0" step="1" required value={productForm.stock_qty} onChange={(event) => setProductForm({ ...productForm, stock_qty: event.target.value })} /></div>
                <div className="field"><label htmlFor="inventory-price">Unit price</label><input id="inventory-price" type="number" min="0" step="0.01" required value={productForm.unit_price} onChange={(event) => setProductForm({ ...productForm, unit_price: event.target.value })} /></div>
                <div className="field"><label htmlFor="inventory-batch">Batch number</label><input id="inventory-batch" value={productForm.batch_no} onChange={(event) => setProductForm({ ...productForm, batch_no: event.target.value })} /></div>
                <div className="field"><label htmlFor="inventory-expiry">Expiry date</label><input id="inventory-expiry" type="date" value={productForm.expiry_date} onChange={(event) => setProductForm({ ...productForm, expiry_date: event.target.value })} /></div>
                <div className="field"><label htmlFor="inventory-serial">Serial / IMEI</label><input id="inventory-serial" value={productForm.serial_imei} onChange={(event) => setProductForm({ ...productForm, serial_imei: event.target.value })} /></div>
                <div className="field"><span className="field-label">&nbsp;</span><button className="button" disabled={saving || loading} type="submit">{saving ? 'Saving…' : 'Add product'}</button></div>
              </form>
            </div>
          </section>

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-heading">
              <div><h3>Product stock</h3><p>Choose a warehouse to see its product quantities. All warehouses shows combined stock.</p></div>
            </div>
            <div className="card-body">
              <div className="filter-strip">
                <div className="field">
                  <label htmlFor="inventory-warehouse-filter">Warehouse</label>
                  <select id="inventory-warehouse-filter" value={warehouseFilter} onChange={(event) => setWarehouseFilter(event.target.value)}>
                    <option value="">All warehouses</option>
                    {activeWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="inventory-search">Search products</label>
                  <input id="inventory-search" placeholder="SKU, name, batch or serial" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
              </div>
              {loading ? null : visibleProducts.length ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>SKU</th><th>Product</th><th>Batch / expiry</th><th>Serial / IMEI</th><th className="number-cell">Unit price</th><th className="number-cell">{warehouseFilter ? 'Warehouse stock' : 'Total stock'}</th><th>Action</th></tr></thead>
                    <tbody>
                      {visibleProducts.map((product) => {
                        const quantity = warehouseFilter
                          ? stockAt(warehouseStock, warehouseFilter, product.id)
                          : warehouseStock.filter((row) => row.product_id === product.id)
                            .reduce((total, row) => total + row.quantity, 0)
                        return (
                          <tr key={product.id}>
                            <td><strong>{product.sku}</strong></td>
                            <td>{product.name}</td>
                            <td>{product.batch_no || '—'}<br />{product.expiry_date ? formatDate(product.expiry_date) : 'No expiry date'}</td>
                            <td>{product.serial_imei || '—'}</td>
                            <td className="number-cell">{formatCurrency(product.unit_price)}</td>
                            <td className="number-cell">{quantity}</td>
                            <td><div className="table-actions"><button className="button button-secondary" onClick={() => printBarcode(product)} type="button">Barcode</button>{userRole === 'admin' && <button className="button button-danger" disabled={saving} onClick={() => void deleteProduct(product)} type="button">Delete</button>}</div></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <div className="empty-state"><Package size={22} /><strong>{products.length ? 'No matching products' : 'No products yet'}</strong><span>{products.length ? 'Change your search to see other products.' : 'Add a product to begin tracking inventory.'}</span></div>}
              <h3 style={{ margin: '22px 0 10px' }}>Stock by warehouse</h3>
              {!loading && (
                warehouseStock.filter((row) => !warehouseFilter || row.warehouse_id === Number(warehouseFilter)).length ? (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead><tr><th>Warehouse</th><th>SKU</th><th>Product</th><th className="number-cell">Available</th></tr></thead>
                      <tbody>
                        {warehouseStock.filter((row) => !warehouseFilter || row.warehouse_id === Number(warehouseFilter)).map((row) => (
                          <tr key={`${row.warehouse_id}-${row.product_id}`}><td>{row.warehouse_name}</td><td><strong>{row.sku}</strong></td><td>{row.product_name}</td><td className="number-cell">{row.quantity}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <div className="empty-state"><strong>No warehouse stock records</strong><span>Stock will appear once products are added.</span></div>
              )}
            </div>
          </section>
        </>
      )}

      {page === 'transfers' && (
        <>
          <section className="card">
            <div className="card-heading"><div><h3>Create stock transfer</h3><p>Only quantities available at the selected source can be moved.</p></div></div>
            <div className="card-body">
              {activeWarehouses.length < 2 && <div className="notice" role="status">At least two active warehouses are needed to create a transfer.</div>}
              <form className="form-grid" onSubmit={(event) => void handleTransferSubmit(event)}>
                <div className="field"><label htmlFor="transfer-from">From warehouse</label><select id="transfer-from" required value={transferForm.from_warehouse} onChange={(event) => setTransferForm((current) => ({ ...current, from_warehouse: event.target.value, to_warehouse: current.to_warehouse === event.target.value ? activeWarehouses.find((warehouse) => warehouse.name !== event.target.value)?.name || '' : current.to_warehouse }))}><option value="">Select source…</option>{activeWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.name}>{warehouse.name}</option>)}</select></div>
                <div className="field"><label htmlFor="transfer-to">To warehouse</label><select id="transfer-to" required value={transferForm.to_warehouse} onChange={(event) => setTransferForm({ ...transferForm, to_warehouse: event.target.value })}><option value="">Select destination…</option>{activeWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.name} disabled={warehouse.name === transferForm.from_warehouse}>{warehouse.name}</option>)}</select></div>
                <div className="field"><label htmlFor="transfer-product">Product</label><select id="transfer-product" required value={transferForm.product_id} onChange={(event) => setTransferForm({ ...transferForm, product_id: event.target.value })}><option value="">Select product…</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name} ({selectedSource ? stockAt(warehouseStock, selectedSource.id, product.id) : 0} available)</option>)}</select></div>
                <div className="field"><label htmlFor="transfer-quantity">Quantity</label><input id="transfer-quantity" type="number" min="1" step="1" required value={transferForm.quantity} onChange={(event) => setTransferForm({ ...transferForm, quantity: event.target.value })} /></div>
                {selectedTransferStock !== null && <div className="field"><span className="field-label">Source availability</span><div className="notice" role="status">{selectedTransferStock} units available at {selectedSource?.name}.</div></div>}
                <div className="field"><span className="field-label">&nbsp;</span><button className="button" disabled={saving || loading || activeWarehouses.length < 2 || !products.length} type="submit">{saving ? 'Creating…' : 'Create transfer'}</button></div>
              </form>
            </div>
          </section>
          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-heading"><div><h3>Transfer challans</h3><p>{transfers.length} recorded transfer{transfers.length === 1 ? '' : 's'}</p></div></div>
            {loading ? null : transfers.length ? (
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Challan</th><th>Date</th><th>From</th><th>To</th><th>Product</th><th className="number-cell">Quantity</th></tr></thead>
                <tbody>{transfers.slice().reverse().map((transfer) => <tr key={transfer.id}><td><strong>{transfer.challan_no}</strong></td><td>{formatDate(transfer.transfer_date)}</td><td>{transfer.from_warehouse}</td><td>{transfer.to_warehouse}</td><td>{transfer.product_name}</td><td className="number-cell">{transfer.quantity}</td></tr>)}</tbody>
              </table></div>
            ) : <div className="empty-state"><ArrowRightLeft size={22} /><strong>No transfers yet</strong><span>Created transfer challans will appear here.</span></div>}
          </section>
        </>
      )}

      {page === 'purchases' && (
        <>
          <section className="card">
            <div className="card-heading"><div><h3>Record supplier purchase order</h3><p>Received quantities are added to the selected warehouse.</p></div></div>
            <div className="card-body">
              <form className="form-grid" onSubmit={(event) => void handlePurchaseSubmit(event)}>
                <div className="field"><label htmlFor="purchase-supplier">Supplier name</label><input id="purchase-supplier" required value={purchaseForm.supplier_name} onChange={(event) => setPurchaseForm({ ...purchaseForm, supplier_name: event.target.value })} /></div>
                <div className="field"><label htmlFor="purchase-phone">Supplier mobile (optional)</label><input id="purchase-phone" type="tel" inputMode="numeric" maxLength={10} pattern="[6-9][0-9]{9}" value={purchaseForm.supplier_phone} onChange={(event) => setPurchaseForm({ ...purchaseForm, supplier_phone: event.target.value.replace(/\D/g, '').slice(0, 10) })} /></div>
                <div className="field"><label htmlFor="purchase-product">Product</label><select id="purchase-product" required value={purchaseForm.product_id} onChange={(event) => setPurchaseForm({ ...purchaseForm, product_id: event.target.value })}><option value="">Select product…</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}</option>)}</select></div>
                <div className="field"><label htmlFor="purchase-warehouse">Receive into</label><select id="purchase-warehouse" required value={purchaseForm.warehouse_id} onChange={(event) => setPurchaseForm({ ...purchaseForm, warehouse_id: event.target.value })}><option value="">Select warehouse…</option>{activeWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></div>
                <div className="field"><label htmlFor="purchase-quantity">Quantity</label><input id="purchase-quantity" type="number" min="1" step="1" required value={purchaseForm.quantity} onChange={(event) => setPurchaseForm({ ...purchaseForm, quantity: event.target.value })} /></div>
                <div className="field"><label htmlFor="purchase-cost">Unit cost</label><input id="purchase-cost" type="number" min="0" step="0.01" required value={purchaseForm.unit_cost} onChange={(event) => setPurchaseForm({ ...purchaseForm, unit_cost: event.target.value })} /></div>
                <div className="field"><label htmlFor="purchase-status">Payment status</label><select id="purchase-status" value={purchaseForm.payment_status} onChange={(event) => setPurchaseForm({ ...purchaseForm, payment_status: event.target.value as PurchaseForm['payment_status'] })}><option value="Pending">Pending</option><option value="Paid">Paid</option></select></div>
                {selectedPurchaseWarehouse && purchaseForm.product_id && <div className="field"><span className="field-label">Current stock at {selectedPurchaseWarehouse.name}</span><div className="notice" role="status">{stockAt(warehouseStock, selectedPurchaseWarehouse.id, purchaseForm.product_id)} units on hand before receipt.</div></div>}
                <div className="field"><span className="field-label">&nbsp;</span><button className="button" disabled={saving || loading || !products.length || !activeWarehouses.length} type="submit">{saving ? 'Recording…' : 'Record purchase'}</button></div>
              </form>
            </div>
          </section>
          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-heading"><div><h3>Supplier ledger</h3><p>{purchases.length} purchase order{purchases.length === 1 ? '' : 's'}</p></div></div>
            {loading ? null : purchases.length ? (
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>PO</th><th>Date</th><th>Supplier</th><th>Product</th><th>Warehouse</th><th className="number-cell">Quantity</th><th className="number-cell">Total</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{purchases.slice().reverse().map((purchase) => {
                  const warehouse = warehouses.find((item) => item.id === purchase.warehouse_id)
                  return <tr key={purchase.id}><td><strong>{purchase.po_no}</strong></td><td>{formatDate(purchase.po_date)}</td><td>{purchase.supplier_name}<br />{purchase.supplier_phone}</td><td>{purchase.product_name}</td><td>{warehouse?.name || '—'}</td><td className="number-cell">{purchase.quantity}</td><td className="number-cell">{formatCurrency(purchase.total_cost)}</td><td><span className={`badge ${purchase.payment_status === 'Paid' ? 'badge-success' : 'badge-warning'}`}>{purchase.payment_status}</span></td><td><div className="table-actions"><button className="button button-secondary" disabled={saving} onClick={() => void togglePurchasePayment(purchase)} type="button">Toggle payment</button>{purchase.quantity > 0 && <button className="button button-secondary" disabled={saving} onClick={() => void returnPurchase(purchase)} type="button">Return stock</button>}{userRole === 'admin' && <button className="button button-danger" disabled={saving} onClick={() => { if (window.confirm(`Delete purchase ${purchase.po_no}?`)) void mutate(async () => { await api.delete(`/api/purchases/${purchase.id}`) }) }} type="button">Delete</button>}</div></td></tr>
                })}</tbody>
              </table></div>
            ) : <div className="empty-state"><ShoppingCart size={22} /><strong>No purchase orders yet</strong><span>Recorded supplier orders will appear here.</span></div>}
          </section>
        </>
      )}
    </>
  )
}
