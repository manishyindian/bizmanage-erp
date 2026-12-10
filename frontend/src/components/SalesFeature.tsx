import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { formatCurrency, formatDate } from '../lib/format'
import { printRecord } from '../lib/print'
import type {
  CreditNote,
  InvoiceItem,
  PaymentReceipt,
  Product,
  Quotation,
  Role,
  Sale,
  Warehouse,
} from '../types'

export type SalesFeaturePage = 'quotations' | 'sales' | 'returns'

interface SalesFeatureProps {
  page: SalesFeaturePage
  userRole: Role
}

interface CartItem {
  product_id: number
  quantity: number
}

interface PageData {
  products: Product[]
  quotations: Quotation[]
  sales: Sale[]
  payments: PaymentReceipt[]
  creditNotes: CreditNote[]
  warehouses: Warehouse[]
}

const emptyData: PageData = {
  products: [],
  quotations: [],
  sales: [],
  payments: [],
  creditNotes: [],
  warehouses: [],
}

const paymentModes = ['UPI', 'Cash', 'Bank Transfer', 'Cheque']

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function parseItems(itemsJson: string): InvoiceItem[] {
  try {
    const items: unknown = JSON.parse(itemsJson || '[]')
    if (!Array.isArray(items)) return []
    return items.filter((item): item is InvoiceItem => (
      typeof item === 'object'
      && item !== null
      && 'product_id' in item
      && typeof item.product_id === 'number'
      && 'quantity' in item
      && typeof item.quantity === 'number'
      && 'name' in item
      && typeof item.name === 'string'
      && 'unit_price' in item
      && typeof item.unit_price === 'number'
      && 'line_total' in item
      && typeof item.line_total === 'number'
    ))
  } catch {
    return []
  }
}

function validMobile(phone: string): boolean {
  return !phone.trim() || /^[6-9]\d{9}$/.test(phone.trim())
}

function numberValue(value: string, fallback = 0): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return <div className="field"><label>{label}</label>{children}</div>
}

export function SalesFeature({ page, userRole }: SalesFeatureProps) {
  const [data, setData] = useState<PageData>(emptyData)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cart, setCart] = useState<CartItem[]>([])
  const [productId, setProductId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [gstPercent, setGstPercent] = useState('18')
  const [saleState, setSaleState] = useState('07')
  const [vehicleNo, setVehicleNo] = useState('')
  const [amountPaid, setAmountPaid] = useState('')
  const [paymentMode, setPaymentMode] = useState('UPI')
  const [warehouseId, setWarehouseId] = useState('')
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [paymentSaleId, setPaymentSaleId] = useState<number | null>(null)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [returnInvoice, setReturnInvoice] = useState('')
  const [returnProduct, setReturnProduct] = useState('')
  const [returnQuantity, setReturnQuantity] = useState('1')
  const [returnReason, setReturnReason] = useState('')
  const [barcode, setBarcode] = useState('')

  const loadData = useCallback(async (background = false) => {
    if (background) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const [products, quotations, sales, payments, creditNotes, warehouses] = await Promise.all([
        api.get<Product[]>('/api/products'),
        page === 'quotations' ? api.get<Quotation[]>('/api/quotations') : Promise.resolve([]),
        page === 'sales' || page === 'returns' ? api.get<Sale[]>('/api/sales') : Promise.resolve([]),
        page === 'sales' ? api.get<PaymentReceipt[]>('/api/payments') : Promise.resolve([]),
        page === 'returns' ? api.get<CreditNote[]>('/api/credit-notes') : Promise.resolve([]),
        page === 'sales' ? api.get<Warehouse[]>('/api/warehouses') : Promise.resolve([]),
      ])
      setData({ products, quotations, sales, payments, creditNotes, warehouses })
    } catch (loadError) {
      setError(messageFrom(loadError))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [page])

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [loadData])

  const heading = page === 'quotations'
    ? ['Quotations & estimates', 'Prepare estimates and convert accepted quotations into invoices.']
    : page === 'sales'
      ? ['Sales & invoices', 'Create GST invoices, collect payments and view customer invoices.']
      : ['Returns & credit notes', 'Record returned items and review issued credit notes.']

  const visibleSales = useMemo(() => {
    const query = search.trim().toLowerCase()
    return data.sales.filter((sale) => {
      const textMatches = !query
        || sale.invoice_no.toLowerCase().includes(query)
        || sale.customer_name.toLowerCase().includes(query)
      return textMatches
        && (!dateFrom || sale.invoice_date >= dateFrom)
        && (!dateTo || sale.invoice_date <= dateTo)
    }).slice().reverse()
  }, [data.sales, dateFrom, dateTo, search])

  const selectedReturnSale = data.sales.find((sale) => sale.invoice_no === returnInvoice)
  const returnableItems = selectedReturnSale ? parseItems(selectedReturnSale.items_json) : []
  const returnableProductIds = new Set(returnableItems.map((item) => item.product_id))

  const productLabel = (product: Product) =>
    `${product.sku} — ${product.name} (${formatCurrency(product.unit_price)} · stock ${product.stock_qty})`

  const addCartItem = () => {
    const id = Number(productId)
    const qty = Number(quantity)
    if (!data.products.some((product) => product.id === id) || !Number.isInteger(qty) || qty < 1) {
      setError('Select a product and enter a quantity of at least one.')
      return
    }
    setError('')
    setCart((current) => {
      const found = current.find((item) => item.product_id === id)
      return found
        ? current.map((item) => item.product_id === id ? { ...item, quantity: item.quantity + qty } : item)
        : [...current, { product_id: id, quantity: qty }]
    })
    setProductId('')
    setQuantity('1')
  }

  const runMutation = async (action: () => Promise<void>, successMessage: string) => {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(successMessage)
      await loadData(true)
    } catch (mutationError) {
      setError(messageFrom(mutationError))
    } finally {
      setSaving(false)
    }
  }

  const scanBarcode = () => {
    const scanned = barcode.trim().toLowerCase()
    if (!scanned) return
    const product = data.products.find((candidate) => candidate.sku.toLowerCase() === scanned)
    if (!product) {
      setError(`No product found for SKU ${barcode.trim()}.`)
      return
    }
    setError('')
    setCart((current) => {
      const existing = current.find((item) => item.product_id === product.id)
      return existing
        ? current.map((item) => item.product_id === product.id ? { ...item, quantity: item.quantity + 1 } : item)
        : [...current, { product_id: product.id, quantity: 1 }]
    })
    setBarcode('')
  }

  const deleteQuotation = (quote: Quotation) => {
    if (!window.confirm(`Delete quotation ${quote.quote_no}?`)) return
    void runMutation(
      async () => { await api.delete(`/api/quotations/${quote.id}`) },
      'Quotation deleted.',
    )
  }

  const cancelInvoice = (sale: Sale) => {
    if (!window.confirm(`Cancel invoice ${sale.invoice_no} and restore item stock?`)) return
    void runMutation(
      async () => { await api.post(`/api/sales/${sale.id}/cancel`) },
      `Invoice ${sale.invoice_no} cancelled.`,
    )
  }

  const deleteInvoice = (sale: Sale) => {
    if (!window.confirm(`Delete invoice ${sale.invoice_no}?`)) return
    void runMutation(
      async () => { await api.delete(`/api/sales/${sale.id}`) },
      `Invoice ${sale.invoice_no} deleted.`,
    )
  }

  const shareInvoice = (sale: Sale, channel: 'whatsapp' | 'sms') => {
    const phone = (sale.customer_phone || '').replace(/\D/g, '')
    const invoiceUrl = `${window.location.origin}/invoice/${encodeURIComponent(sale.invoice_no)}`
    const company = document.title.split(' — ')[0] || 'BizManage ERP'
    const message = channel === 'whatsapp'
      ? `Hello ${sale.customer_name}, Invoice ${sale.invoice_no} from ${company}. Total: ${formatCurrency(sale.total_amount)} (Due: ${formatCurrency(sale.balance_due)}). View/print: ${invoiceUrl}`
      : `${company}: Inv ${sale.invoice_no} Total ${formatCurrency(sale.total_amount)}, Due ${formatCurrency(sale.balance_due)}. ${invoiceUrl}`
    if (channel === 'whatsapp') {
      const target = phone ? `https://wa.me/${phone}` : 'https://wa.me/'
      window.open(`${target}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
      return
    }
    window.location.href = `sms:${phone}?body=${encodeURIComponent(message)}`
  }

  const printReceipt = (receipt: PaymentReceipt) => {
    try {
      printRecord(
        `Payment receipt ${receipt.receipt_no}`,
        document.title.split(' — ')[0] || 'BizManage ERP',
        [
          ['Receipt number', receipt.receipt_no],
          ['Date', formatDate(receipt.paid_at)],
          ['Invoice', receipt.invoice_no],
          ['Customer', receipt.customer_name],
          ['Amount received', formatCurrency(receipt.amount)],
          ['Payment mode', receipt.payment_mode],
          ['Reference', receipt.reference || '—'],
          ['Received by', receipt.received_by],
        ],
      )
    } catch (printError) {
      setError(messageFrom(printError))
    }
  }

  const createQuotation = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const gst = numberValue(gstPercent, Number.NaN)
    if (!customerName.trim() || cart.length === 0) {
      setError('Enter a customer name and add at least one product.')
      return
    }
    if (!validMobile(customerPhone)) {
      setError('Mobile number must be exactly 10 digits and start with 6, 7, 8, or 9.')
      return
    }
    if (!Number.isFinite(gst) || gst < 0) {
      setError('GST rate cannot be negative.')
      return
    }
    await runMutation(async () => {
      await api.post<Quotation>('/api/quotations', {
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        items: cart,
        gst_percent: gst,
      })
      setCustomerName('')
      setCustomerPhone('')
      setCart([])
    }, 'Quotation saved.')
  }

  const createSale = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const gst = numberValue(gstPercent, Number.NaN)
    const paid = numberValue(amountPaid)
    if (!customerName.trim() || cart.length === 0) {
      setError('Enter a customer name and add at least one product.')
      return
    }
    if (!validMobile(customerPhone)) {
      setError('Mobile number must be exactly 10 digits and start with 6, 7, 8, or 9.')
      return
    }
    if (!Number.isFinite(gst) || gst < 0 || !Number.isFinite(paid) || paid < 0) {
      setError('Enter a valid non-negative GST rate and amount paid.')
      return
    }
    const subtotal = cart.reduce((total, item) => {
      const product = data.products.find((candidate) => candidate.id === item.product_id)
      return total + (product?.unit_price || 0) * item.quantity
    }, 0)
    if (paid > subtotal * (1 + gst / 100)) {
      setError('Amount paid cannot exceed the estimated invoice total.')
      return
    }
    await runMutation(async () => {
      await api.post<Sale>('/api/sales', {
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        place_of_supply_state: saleState.trim(),
        vehicle_no: vehicleNo.trim(),
        items: cart,
        gst_percent: gst,
        amount_paid: paid,
        payment_mode: paymentMode,
        warehouse_id: warehouseId ? Number(warehouseId) : null,
      })
      setCustomerName('')
      setCustomerPhone('')
      setVehicleNo('')
      setAmountPaid('')
      setCart([])
    }, 'Invoice created.')
  }

  const convertQuotation = (quote: Quotation) => {
    void runMutation(
      async () => { await api.post<Sale>(`/api/quotations/${quote.id}/convert`) },
      `${quote.quote_no} converted to an invoice.`,
    )
  }

  const collectPayment = async (event: React.FormEvent<HTMLFormElement>, sale: Sale) => {
    event.preventDefault()
    const amount = numberValue(paymentAmount, Number.NaN)
    if (!Number.isFinite(amount) || amount <= 0 || amount > sale.balance_due) {
      setError(`Enter a payment greater than zero and no more than ${formatCurrency(sale.balance_due)}.`)
      return
    }
    await runMutation(async () => {
      await api.post<PaymentReceipt>(`/api/sales/${sale.id}/payments`, {
        amount,
        payment_mode: paymentMode,
        reference: paymentReference.trim(),
      })
      setPaymentSaleId(null)
      setPaymentAmount('')
      setPaymentReference('')
    }, `Payment recorded for ${sale.invoice_no}.`)
  }

  const createCreditNote = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const productIdValue = Number(returnProduct)
    const qty = Number(returnQuantity)
    if (!returnInvoice || !productIdValue || !Number.isInteger(qty) || qty < 1) {
      setError('Select an invoice and returned product, then enter a quantity of at least one.')
      return
    }
    if (!returnableProductIds.has(productIdValue)) {
      setError('The selected product is not on this invoice.')
      return
    }
    await runMutation(async () => {
      await api.post<CreditNote>('/api/credit-notes', {
        invoice_no: returnInvoice,
        product_id: productIdValue,
        quantity: qty,
        reason: returnReason.trim() || 'Customer Return',
      })
      setReturnInvoice('')
      setReturnProduct('')
      setReturnQuantity('1')
      setReturnReason('')
    }, 'Credit note issued and return recorded.')
  }

  const addItemControls = (
    <div className="form-grid">
      <Field label="Product">
        <select className="control" value={productId} onChange={(event) => setProductId(event.target.value)}>
          <option value="">Select product…</option>
          {data.products.map((product) => <option key={product.id} value={product.id}>{productLabel(product)}</option>)}
        </select>
      </Field>
      <Field label="Quantity">
        <input className="control" type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
      </Field>
      <div className="field"><span className="field-label">&nbsp;</span><button className="button button-secondary" type="button" onClick={addCartItem}>Add item</button></div>
    </div>
  )

  const cartTotal = cart.reduce((total, item) => {
    const product = data.products.find((candidate) => candidate.id === item.product_id)
    return total + (product?.unit_price || 0) * item.quantity
  }, 0)

  return (
    <>
      <div className="page-heading">
        <div><h2>{heading[0]}</h2><p>{heading[1]}</p></div>
        <div className="page-heading-actions">
          <button className="button button-secondary" type="button" onClick={() => void loadData(true)} disabled={loading || refreshing || saving}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      {loading && <div className="notice" role="status">Loading {heading[0].toLowerCase()}…</div>}

      {!loading && page === 'quotations' && (
        <>
          <section className="card">
            <div className="card-heading"><div><h3>Create quotation</h3><p>Customer details, products and GST are used to calculate the estimate.</p></div></div>
            <form className="card-body" onSubmit={(event) => void createQuotation(event)}>
              <div className="form-grid">
                <Field label="Customer name *"><input className="control" value={customerName} onChange={(event) => setCustomerName(event.target.value)} required /></Field>
                <Field label="Mobile number"><input className="control" type="tel" inputMode="numeric" maxLength={10} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value.replace(/\D/g, '').slice(0, 10))} /></Field>
                <Field label="GST %"><input className="control" type="number" min="0" step="0.01" value={gstPercent} onChange={(event) => setGstPercent(event.target.value)} /></Field>
              </div>
              {addItemControls}
              <CartTable cart={cart} products={data.products} onRemove={(id) => setCart((items) => items.filter((item) => item.product_id !== id))} />
              <div className="table-actions">
                <strong>Subtotal: {formatCurrency(cartTotal)}</strong>
                <button className="button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save quotation'}</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-heading"><div><h3>Saved quotations</h3><p>{data.quotations.length} quotation{data.quotations.length === 1 ? '' : 's'}</p></div></div>
            {data.quotations.length ? (
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Quote #</th><th>Date</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{data.quotations.slice().reverse().map((quote) => (
                  <tr key={quote.id}>
                    <td><strong>{quote.quote_no}</strong></td><td>{formatDate(quote.quote_date)}</td><td>{quote.customer_name}</td>
                    <td>{parseItems(quote.items_json).map((item) => `${item.name} (×${item.quantity})`).join(', ') || '—'}</td>
                    <td>{formatCurrency(quote.total_amount)}</td>
                    <td><span className={`badge ${quote.status === 'Converted' ? 'badge-success' : 'badge-info'}`}>{quote.status}</span></td>
                    <td><div className="table-actions">{quote.status !== 'Converted' && <button className="button button-secondary" type="button" disabled={saving} onClick={() => convertQuotation(quote)}>Convert to invoice</button>}{userRole === 'admin' && <button className="button button-danger" type="button" disabled={saving} onClick={() => deleteQuotation(quote)}>Delete</button>}</div></td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <div className="empty-state"><strong>No quotations yet</strong>Save a quotation above to see it here.</div>}
          </section>
        </>
      )}

      {!loading && page === 'sales' && (
        <>
          <section className="card">
            <div className="card-heading">
              <div><h3>Create GST invoice</h3><p>Choose products and collect an optional initial payment.</p></div>
              <div className="barcode-entry"><input aria-label="Scan or enter product SKU" placeholder="Scan SKU + Enter" value={barcode} onChange={(event) => setBarcode(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); scanBarcode() } }} /><button className="button button-secondary" onClick={scanBarcode} type="button">Scan</button></div>
            </div>
            <form className="card-body" onSubmit={(event) => void createSale(event)}>
              <div className="form-grid">
                <Field label="Customer name *"><input className="control" value={customerName} onChange={(event) => setCustomerName(event.target.value)} required /></Field>
                <Field label="Mobile number"><input className="control" type="tel" inputMode="numeric" maxLength={10} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value.replace(/\D/g, '').slice(0, 10))} /></Field>
                <Field label="Place of supply state code"><input className="control" value={saleState} onChange={(event) => setSaleState(event.target.value)} /></Field>
                <Field label="Vehicle / E-Way number"><input className="control" value={vehicleNo} onChange={(event) => setVehicleNo(event.target.value)} /></Field>
              </div>
              {addItemControls}
              <CartTable cart={cart} products={data.products} onRemove={(id) => setCart((items) => items.filter((item) => item.product_id !== id))} />
              <div className="form-grid">
                <Field label="GST %"><input className="control" type="number" min="0" step="0.01" value={gstPercent} onChange={(event) => setGstPercent(event.target.value)} /></Field>
                <Field label="Initial payment mode"><select className="control" value={paymentMode} onChange={(event) => setPaymentMode(event.target.value)}>{paymentModes.map((mode) => <option key={mode}>{mode}</option>)}</select></Field>
                <Field label="Amount paid (0 = pending)"><input className="control" type="number" min="0" step="0.01" value={amountPaid} onChange={(event) => setAmountPaid(event.target.value)} /></Field>
                <Field label="Warehouse"><select className="control" value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}><option value="">Default warehouse</option>{data.warehouses.filter((warehouse) => warehouse.active).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></Field>
              </div>
              <div className="table-actions"><strong>Subtotal: {formatCurrency(cartTotal)} · Estimated total with GST: {formatCurrency(cartTotal * (1 + numberValue(gstPercent) / 100))}</strong><button className="button" type="submit" disabled={saving}>{saving ? 'Creating…' : 'Generate invoice'}</button></div>
            </form>
          </section>

          <section className="card">
            <div className="card-heading"><div><h3>Invoices</h3><p>Collect outstanding payments or open the same-origin invoice for viewing and printing.</p></div></div>
            <div className="card-body filter-strip">
              <Field label="Search invoice or customer"><input className="control" value={search} onChange={(event) => setSearch(event.target.value)} /></Field>
              <Field label="From"><input className="control" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></Field>
              <Field label="To"><input className="control" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></Field>
            </div>
            {visibleSales.length ? (
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Items</th><th>Total</th><th>Paid / due</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{visibleSales.map((sale) => {
                  const statusClass = sale.payment_status === 'Paid' ? 'badge-success' : sale.payment_status === 'Cancelled' ? 'badge-danger' : sale.payment_status === 'Partially Paid' ? 'badge-info' : 'badge-warning'
                  return (
                    <tr key={sale.id}>
                      <td><a href={`/invoice/${encodeURIComponent(sale.invoice_no)}`} target="_blank" rel="noreferrer"><strong>{sale.invoice_no}</strong></a></td>
                      <td>{formatDate(sale.invoice_date)}</td><td>{sale.customer_name}<br /><span className="muted">{sale.customer_phone || ''}</span></td>
                      <td>{parseItems(sale.items_json).map((item) => `${item.name} (×${item.quantity})`).join(', ') || '—'}</td>
                      <td>{formatCurrency(sale.total_amount)}</td><td>Paid {formatCurrency(sale.amount_paid)}<br />Due {formatCurrency(sale.balance_due)}</td>
                      <td><span className={`badge ${statusClass}`}>{sale.payment_status}</span></td>
                      <td><div className="table-actions">
                        {sale.balance_due > 0 && sale.payment_status !== 'Cancelled' && <button className="button button-secondary" type="button" onClick={() => { setPaymentSaleId(paymentSaleId === sale.id ? null : sale.id); setPaymentAmount(String(sale.balance_due)); setError('') }}>Collect payment</button>}
                        <button className="button button-quiet" type="button" onClick={() => shareInvoice(sale, 'whatsapp')}>WA link</button>
                        <button className="button button-quiet" type="button" onClick={() => shareInvoice(sale, 'sms')}>SMS link</button>
                        <a className="button button-quiet" href={`/invoice/${encodeURIComponent(sale.invoice_no)}`} target="_blank" rel="noreferrer">View / print</a>
                        {sale.payment_status !== 'Cancelled' && <button className="button button-secondary" type="button" disabled={saving} onClick={() => cancelInvoice(sale)}>Cancel</button>}
                        {userRole === 'admin' && <button className="button button-danger" type="button" disabled={saving} onClick={() => deleteInvoice(sale)}>Delete</button>}
                      </div></td>
                    </tr>
                  )
                })}</tbody>
              </table></div>
            ) : <div className="empty-state"><strong>{data.sales.length ? 'No matching invoices' : 'No invoices yet'}</strong>{data.sales.length ? 'Try changing the search or date filters.' : 'New invoices will appear here after they are created.'}</div>}
            {paymentSaleId !== null && (() => {
              const sale = data.sales.find((record) => record.id === paymentSaleId)
              if (!sale) return null
              return <form className="card-body form-grid" onSubmit={(event) => void collectPayment(event, sale)}>
                <Field label={`Amount (outstanding ${formatCurrency(sale.balance_due)})`}><input className="control" type="number" min="0.01" max={sale.balance_due} step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} required /></Field>
                <Field label="Payment mode"><select className="control" value={paymentMode} onChange={(event) => setPaymentMode(event.target.value)}>{paymentModes.map((mode) => <option key={mode}>{mode}</option>)}</select></Field>
                <Field label="Reference (optional)"><input className="control" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} /></Field>
                <div className="field"><span className="field-label">&nbsp;</span><button className="button" type="submit" disabled={saving}>{saving ? 'Recording…' : 'Record payment'}</button></div>
              </form>
            })()}
          </section>

          <section className="card">
            <div className="card-heading"><div><h3>Payment receipts</h3><p>Recorded collections for these invoices.</p></div></div>
            {data.payments.length ? (
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Receipt</th><th>Date</th><th>Invoice</th><th>Customer</th><th>Amount</th><th>Mode</th><th>Reference</th><th>Received by</th><th>Action</th></tr></thead>
                <tbody>{data.payments.slice().reverse().map((receipt) => <tr key={receipt.id}>
                  <td><strong>{receipt.receipt_no}</strong></td><td>{formatDate(receipt.paid_at)}</td><td>{receipt.invoice_no}</td><td>{receipt.customer_name}</td>
                  <td>{formatCurrency(receipt.amount)}</td><td>{receipt.payment_mode}</td><td>{receipt.reference || '—'}</td><td>{receipt.received_by}</td><td><button className="button button-quiet" onClick={() => printReceipt(receipt)} type="button">Print</button></td>
                </tr>)}</tbody>
              </table></div>
            ) : <div className="empty-state"><strong>No payment receipts yet</strong>Collections recorded against invoices will appear here.</div>}
          </section>
        </>
      )}

      {!loading && page === 'returns' && (
        <>
          <section className="card">
            <div className="card-heading"><div><h3>Issue credit note / sales return</h3><p>Returns are validated against the invoice and restore stock through the existing API.</p></div></div>
            <form className="card-body" onSubmit={(event) => void createCreditNote(event)}>
              <div className="form-grid">
                <Field label="Invoice number *"><select className="control" required value={returnInvoice} onChange={(event) => { setReturnInvoice(event.target.value); setReturnProduct('') }}>
                  <option value="">Select invoice…</option>{data.sales.filter((sale) => sale.payment_status !== 'Cancelled').map((sale) => <option key={sale.id} value={sale.invoice_no}>{sale.invoice_no} — {sale.customer_name}</option>)}
                </select></Field>
                <Field label="Returned product *"><select className="control" required value={returnProduct} onChange={(event) => setReturnProduct(event.target.value)} disabled={!selectedReturnSale}>
                  <option value="">Select invoiced product…</option>{returnableItems.map((item) => <option key={item.product_id} value={item.product_id}>{item.name} (invoiced ×{item.quantity})</option>)}
                </select></Field>
                <Field label="Return quantity *"><input className="control" type="number" min="1" step="1" required value={returnQuantity} onChange={(event) => setReturnQuantity(event.target.value)} /></Field>
                <Field label="Reason"><input className="control" value={returnReason} onChange={(event) => setReturnReason(event.target.value)} /></Field>
              </div>
              <div className="table-actions"><button className="button button-secondary" type="submit" disabled={saving || !data.sales.length}>{saving ? 'Issuing…' : 'Issue credit note'}</button></div>
            </form>
          </section>
          <section className="card">
            <div className="card-heading"><div><h3>Credit notes register</h3><p>{data.creditNotes.length} credit note{data.creditNotes.length === 1 ? '' : 's'}</p></div></div>
            {data.creditNotes.length ? (
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Credit note</th><th>Date</th><th>Invoice</th><th>Customer</th><th>Product</th><th>Qty</th><th>Refund</th><th>Reason</th></tr></thead>
                <tbody>{data.creditNotes.slice().reverse().map((note) => <tr key={note.id}>
                  <td><strong>{note.cn_no}</strong></td><td>{formatDate(note.cn_date)}</td><td>{note.invoice_no}</td><td>{note.customer_name}</td><td>{note.product_name}</td>
                  <td>{note.quantity}</td><td>{formatCurrency(note.refund_amount)}</td><td>{note.reason || '—'}</td>
                </tr>)}</tbody>
              </table></div>
            ) : <div className="empty-state"><strong>No credit notes yet</strong>Issued sales returns will appear here.</div>}
          </section>
        </>
      )}
    </>
  )
}

function CartTable({
  cart,
  products,
  onRemove,
}: {
  cart: CartItem[]
  products: Product[]
  onRemove: (productId: number) => void
}) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>Product</th><th>Unit price</th><th>Qty</th><th>Line total</th><th>Action</th></tr></thead>
        <tbody>{cart.length ? cart.map((item) => {
          const product = products.find((candidate) => candidate.id === item.product_id)
          if (!product) return null
          return <tr key={item.product_id}>
            <td>{product.name}</td><td>{formatCurrency(product.unit_price)}</td><td>{item.quantity}</td><td>{formatCurrency(product.unit_price * item.quantity)}</td>
            <td><button className="button button-quiet" type="button" onClick={() => onRemove(item.product_id)}>Remove</button></td>
          </tr>
        }) : <tr><td colSpan={5}>No items added yet.</td></tr>}</tbody>
      </table>
    </div>
  )
}
