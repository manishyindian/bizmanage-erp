import { useEffect, useRef } from 'react'
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js'
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  CircleDollarSign,
  ContactRound,
  Package,
  UsersRound,
} from 'lucide-react'
import type { Analytics, Sale, User, UserRecord, Warehouse } from '../types'
import { formatCurrency, formatDate } from '../lib/format'

Chart.register(
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
)

interface DashboardProps {
  user: User
  analytics: Analytics | null
  warehouses: Warehouse[]
  sales: Sale[]
  salespeople: UserRecord[]
  loading: boolean
  error: string
  onFilterChange: (filters: {
    date_from: string
    date_to: string
    warehouse_id: string
    salesperson: string
  }) => void
}

const currencyTooltip = (value: number) => formatCurrency(value)

export function Dashboard({
  user,
  analytics,
  warehouses,
  sales,
  salespeople,
  loading,
  error,
  onFilterChange,
}: DashboardProps) {
  const financeCanvas = useRef<HTMLCanvasElement>(null)
  const productsCanvas = useRef<HTMLCanvasElement>(null)
  const filters = useRef({
    date_from: '',
    date_to: '',
    warehouse_id: '',
    salesperson: '',
  })

  useEffect(() => {
    if (!financeCanvas.current || !analytics) return
    const chart = new Chart(financeCanvas.current, {
      type: 'bar',
      data: {
        labels: ['Revenue', 'Payroll', 'Expenses', 'Net profit'],
        datasets: [{
          data: [
            analytics.total_revenue,
            analytics.monthly_payroll,
            analytics.other_expenses,
            analytics.net_profit,
          ],
          backgroundColor: ['#138f83', '#5b8def', '#eea34f', '#62b68b'],
          borderRadius: 6,
          maxBarThickness: 45,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (context) => currencyTooltip(Number(context.raw ?? 0)),
            },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false } },
          y: {
            beginAtZero: true,
            border: { display: false },
            grid: { color: '#edf0f3' },
            ticks: {
              callback: (value) => {
                const amount = Number(value)
                return amount >= 100000
                  ? `₹${(amount / 100000).toFixed(1)}L`
                  : `₹${(amount / 1000).toFixed(0)}k`
              },
            },
          },
        },
      },
    })
    return () => chart.destroy()
  }, [analytics])

  useEffect(() => {
    if (!productsCanvas.current || !analytics) return
    const products = Object.entries(analytics.top_products || {})
      .sort((left, right) => right[1] - left[1])
      .slice(0, 5)
    const chart = new Chart(productsCanvas.current, {
      type: 'doughnut',
      data: {
        labels: products.map(([name]) => name),
        datasets: [{
          data: products.map(([, total]) => total),
          backgroundColor: ['#138f83', '#5b8def', '#eea34f', '#8b74cc', '#e77d83'],
          borderWidth: 3,
          borderColor: '#fff',
          hoverOffset: 4,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { usePointStyle: true, pointStyle: 'circle', padding: 16 },
          },
          tooltip: {
            callbacks: {
              label: (context) => `${context.label}: ${currencyTooltip(Number(context.raw ?? 0))}`,
            },
          },
        },
      },
    })
    return () => chart.destroy()
  }, [analytics])

  const updateFilter = (key: keyof typeof filters.current, value: string) => {
    filters.current = { ...filters.current, [key]: value }
    onFilterChange(filters.current)
  }

  const statCards = [
    ...(user.role === 'admin'
      ? [
          {
            label: 'Total revenue',
            value: formatCurrency(analytics?.total_revenue),
            icon: CircleDollarSign,
            tone: 'teal',
            detail: 'Sales for selected period',
          },
          {
            label: 'Customer dues',
            value: formatCurrency(analytics?.pending_receivables),
            icon: Banknote,
            tone: 'amber',
            detail: 'Pending receivables',
          },
          {
            label: 'Vendor dues',
            value: formatCurrency(analytics?.vendor_dues),
            icon: ArrowDownRight,
            tone: 'rose',
            detail: 'Pending supplier payments',
          },
          {
            label: 'Net profit',
            value: formatCurrency(analytics?.net_profit),
            icon: ArrowUpRight,
            tone: 'blue',
            detail: 'After payroll and expenses',
          },
        ]
      : []),
    {
      label: 'Customers',
      value: String(analytics?.total_customers ?? 0),
      icon: UsersRound,
      tone: 'violet',
      detail: 'Registered customers',
    },
    {
      label: 'Low stock',
      value: String(analytics?.low_stock_alerts ?? 0),
      icon: Package,
      tone: 'amber',
      detail: 'Items at or below reorder level',
    },
  ]

  return (
    <>
      <div className="page-heading">
        <div>
          <h2>Business overview</h2>
          <p>Monitor sales, cash flow and inventory performance.</p>
        </div>
        <div className="page-heading-actions">
          <a className="button button-secondary" href="/api/export/sales" target="_blank" rel="noreferrer">
            Export sales
          </a>
          {user.role === 'admin' && (
            <a className="button button-secondary" href="/api/export/expenses" target="_blank" rel="noreferrer">
              Export expenses
            </a>
          )}
        </div>
      </div>

      <section className="card card-body dashboard-filters" aria-label="Dashboard filters">
        <div className="filter-strip">
          <div className="field">
            <label htmlFor="dashboard-from">From</label>
            <input id="dashboard-from" type="date" onChange={(event) => updateFilter('date_from', event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="dashboard-to">To</label>
            <input id="dashboard-to" type="date" onChange={(event) => updateFilter('date_to', event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="dashboard-warehouse">Warehouse</label>
            <select id="dashboard-warehouse" onChange={(event) => updateFilter('warehouse_id', event.target.value)}>
              <option value="">All warehouses</option>
              {warehouses.filter((warehouse) => warehouse.active).map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
              ))}
            </select>
          </div>
          {user.role === 'admin' && (
            <div className="field">
              <label htmlFor="dashboard-salesperson">Sales executive</label>
              <select id="dashboard-salesperson" onChange={(event) => updateFilter('salesperson', event.target.value)}>
                <option value="">All executives</option>
                {salespeople.map((salesperson) => (
                  <option key={salesperson.id} value={salesperson.username}>
                    {salesperson.full_name || salesperson.username} ({salesperson.role})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {loading && <div className="notice" role="status">Updating dashboard…</div>}

      <section className="grid grid-kpis" aria-label="Key business metrics">
        {statCards.map(({ label, value, icon: Icon, tone, detail }) => (
          <article className="card kpi-card" key={label}>
            <div className="kpi-topline">
              <span>{label}</span>
              <span className={`kpi-icon ${tone}`}><Icon size={17} /></span>
            </div>
            <div className="kpi-value">{value}</div>
            <div className="kpi-meta">{detail}</div>
          </article>
        ))}
      </section>

      {analytics && (
        <div className="grid grid-two dashboard-charts">
          <section className="card chart-card">
            <div className="card-heading">
              <div>
                <h3>Revenue and costs</h3>
                <p>Financial summary for the selected filters</p>
              </div>
              <CircleDollarSign size={17} className="muted" />
            </div>
            <div className="card-body chart-canvas-wrap">
              <canvas ref={financeCanvas} aria-label="Bar chart comparing revenue and costs" role="img" />
            </div>
          </section>
          <section className="card chart-card">
            <div className="card-heading">
              <div>
                <h3>Top selling products</h3>
                <p>Sales value by product</p>
              </div>
              <ContactRound size={17} className="muted" />
            </div>
            <div className="card-body chart-canvas-wrap">
              {Object.keys(analytics.top_products || {}).length
                ? <canvas ref={productsCanvas} aria-label="Doughnut chart of top selling products" role="img" />
                : <div className="empty-state"><Package size={23} /><strong>No sales data yet</strong></div>}
            </div>
          </section>
        </div>
      )}

      <section className="card dashboard-sales">
        <div className="card-heading">
          <div>
            <h3>Recent invoices</h3>
            <p>The latest sales activity</p>
          </div>
          <a className="button button-quiet" href="/api/export/sales" target="_blank" rel="noreferrer">
            Export
          </a>
        </div>
        {sales.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Status</th><th className="number-cell">Total</th></tr>
              </thead>
              <tbody>
                {sales.slice(-6).reverse().map((sale) => (
                  <tr key={sale.id}>
                    <td><strong>{sale.invoice_no}</strong></td>
                    <td>{formatDate(sale.invoice_date)}</td>
                    <td>{sale.customer_name}</td>
                    <td><span className={`badge ${sale.payment_status === 'Paid' ? 'badge-success' : 'badge-warning'}`}>{sale.payment_status}</span></td>
                    <td className="number-cell">{formatCurrency(sale.total_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state"><AlertTriangle size={22} /><strong>No invoices to display</strong><span>Sales will appear here after the first invoice is created.</span></div>
        )}
      </section>
    </>
  )
}
