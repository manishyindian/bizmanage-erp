import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Download, Save, UserPlus } from 'lucide-react'
import { api } from '../lib/api'
import { formatCurrency, formatDate } from '../lib/format'
import { printRecord } from '../lib/print'
import type {
  Analytics,
  AuditLog,
  BackupStatus,
  CompanySettings,
  Customer,
  CustomerLedger,
  Employee,
  Expense,
  Sale,
  User,
  UserRecord,
} from '../types'

type ManagementPageId = 'crm' | 'gst' | 'hr' | 'finance' | 'settings'

interface ManagementPagesProps {
  page: ManagementPageId
  user: User
  onSignOut: () => void
  company: CompanySettings | null
  onCompanyUpdated: (company: CompanySettings) => void
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.'
}

function PageTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="page-heading">
      <div><h2>{title}</h2><p>{description}</p></div>
    </div>
  )
}

function StatusBadge({ children }: { children: string }) {
  const tone = children === 'Won' || children === 'Paid' || children === 'ACTIVE'
    ? 'badge-success'
    : children === 'Follow-up' || children === 'Pending'
      ? 'badge-warning'
      : 'badge-info'
  return <span className={`badge ${tone}`}>{children}</span>
}

function SectionCard({
  title,
  description,
  children,
  action,
}: {
  title: string
  description?: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="card management-card">
      <div className="card-heading">
        <div><h3>{title}</h3>{description && <p>{description}</p>}</div>
        {action}
      </div>
      {children}
    </section>
  )
}

export function ManagementPages({
  page,
  user,
  onSignOut,
  company,
  onCompanyUpdated,
}: ManagementPagesProps) {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [users, setUsers] = useState<UserRecord[]>([])
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [backup, setBackup] = useState<BackupStatus | null>(null)
  const [ledger, setLedger] = useState<CustomerLedger | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [todayText] = useState(() => {
    const today = new Date()
    return new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  })
  const [customerForm, setCustomerForm] = useState({
    name: '',
    email: '',
    phone: '',
    state_code: '07',
    lead_status: 'New',
    next_follow_up: '',
    notes: '',
  })
  const [employeeForm, setEmployeeForm] = useState({
    name: '',
    department: '',
    designation: '',
    salary: '',
  })
  const [expenseForm, setExpenseForm] = useState({
    title: '',
    category: 'Rent & Utilities',
    amount: '',
  })
  const [settingsForm, setSettingsForm] = useState({
    company_name: '',
    gstin: '',
    state_code: '07',
    address: '',
    phone: '',
    new_admin_password: '',
    logo_data: '',
    signature_data: '',
  })
  const [userForm, setUserForm] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'staff',
  })

  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      if (page === 'crm') {
        const [customerRows, salesRows] = await Promise.all([
          api.get<Customer[]>('/api/customers'),
          api.get<Sale[]>('/api/sales'),
        ])
        setCustomers(customerRows)
        setSales(salesRows)
      } else if (page === 'gst') {
        const [salesRows, metrics] = await Promise.all([
          api.get<Sale[]>('/api/sales'),
          api.get<Analytics>('/api/analytics'),
        ])
        setSales(salesRows)
        setAnalytics(metrics)
      } else if (page === 'hr') {
        setEmployees(await api.get<Employee[]>('/api/employees'))
      } else if (page === 'finance') {
        setExpenses(await api.get<Expense[]>('/api/expenses'))
      } else if (page === 'settings') {
        const [settings, userRows, auditRows, backupStatus] = await Promise.all([
          api.get<CompanySettings>('/api/settings'),
          api.get<UserRecord[]>('/api/users'),
          api.get<AuditLog[]>('/api/audit-logs'),
          api.get<BackupStatus>('/api/backup/status'),
        ])
        onCompanyUpdated(settings)
        setSettingsForm((current) => ({
          ...current,
          company_name: settings.company_name || '',
          gstin: settings.gstin || '',
          state_code: settings.state_code || '07',
          address: settings.address || '',
          phone: (settings.phone || '').match(/^(?:\+?91[\s-]?)([6-9]\d{9})$/)?.[1]
            || (settings.phone || '').replace(/\D/g, '').slice(0, 10),
        }))
        setUsers(userRows)
        setLogs(auditRows)
        setBackup(backupStatus)
      }
    } catch (loadError) {
      setError(getErrorMessage(loadError))
    } finally {
      setLoading(false)
    }
  }, [page, onCompanyUpdated])

  useEffect(() => {
    void Promise.resolve().then(() => reload())
  }, [reload])

  const perform = async (action: () => Promise<void>, successMessage: string) => {
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(successMessage)
      await reload()
    } catch (actionError) {
      setError(getErrorMessage(actionError))
    }
  }

  const saveCustomer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await perform(async () => {
      await api.post('/api/customers', {
        ...customerForm,
        name: customerForm.name.trim(),
        email: customerForm.email.trim(),
        phone: customerForm.phone.trim(),
        notes: customerForm.notes.trim(),
      })
      setCustomerForm({
        name: '', email: '', phone: '', state_code: '07',
        lead_status: 'New', next_follow_up: '', notes: '',
      })
    }, 'Customer saved.')
  }

  const updateCustomer = async (
    customerId: number,
    update: Partial<Pick<Customer, 'lead_status' | 'next_follow_up' | 'notes'>>,
  ) => perform(async () => {
    await api.patch(`/api/customers/${customerId}`, update)
  }, 'Customer updated.')

  const deleteCustomer = async (customer: Customer) => {
    if (!window.confirm(`Delete ${customer.name}?`)) return
    await perform(async () => {
      await api.delete(`/api/customers/${customer.id}`)
    }, 'Customer deleted.')
  }

  const showLedger = async (customerId: number) => {
    setError('')
    try {
      setLedger(await api.get<CustomerLedger>(`/api/customers/${customerId}/ledger`))
    } catch (ledgerError) {
      setError(getErrorMessage(ledgerError))
    }
  }

  const saveEmployee = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await perform(async () => {
      await api.post('/api/employees', {
        ...employeeForm,
        salary: Number(employeeForm.salary),
        attendance_days: 26,
      })
      setEmployeeForm({ name: '', department: '', designation: '', salary: '' })
    }, 'Employee added.')
  }

  const updateAttendance = async (employeeId: number, days: number) => {
    await perform(async () => {
      await api.patch(`/api/employees/${employeeId}/attendance`, { attendance_days: days })
    }, 'Attendance updated.')
  }

  const deleteEmployee = async (employee: Employee) => {
    if (!window.confirm(`Delete employee ${employee.name}?`)) return
    await perform(async () => {
      await api.delete(`/api/employees/${employee.id}`)
    }, 'Employee deleted.')
  }

  const printSalarySlip = (employee: Employee) => {
    const netPay = Math.round(((employee.salary || 0) / 26) * (employee.attendance_days || 0))
    try {
      printRecord(
        `Salary slip — ${employee.name}`,
        company?.company_name || 'BizManage ERP',
        [
          ['Employee', employee.name],
          ['Department', employee.department],
          ['Designation', employee.designation],
          ['Base salary', formatCurrency(employee.salary)],
          ['Attendance days', `${employee.attendance_days} / 26`],
          ['Net pay', formatCurrency(netPay)],
        ],
      )
    } catch (printError) {
      setError(getErrorMessage(printError))
    }
  }

  const saveExpense = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await perform(async () => {
      await api.post('/api/expenses', {
        ...expenseForm,
        title: expenseForm.title.trim(),
        amount: Number(expenseForm.amount),
      })
      setExpenseForm({ title: '', category: 'Rent & Utilities', amount: '' })
    }, 'Expense recorded.')
  }

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setNotice('')
    if (settingsForm.phone.replace(/\D/g, '').length !== 10) {
      setError('Enter exactly 10 digits for the company mobile number.')
      return
    }
    try {
      const payload = {
        ...settingsForm,
        logo_data: settingsForm.logo_data || undefined,
        signature_data: settingsForm.signature_data || undefined,
      }
      const saved = await api.post<CompanySettings & { session_invalidated?: boolean }>(
        '/api/settings',
        payload,
      )
      onCompanyUpdated(saved)
      setSettingsForm((current) => ({ ...current, new_admin_password: '' }))
      if (saved.session_invalidated) {
        setNotice('Password changed. Please sign in again.')
        await onSignOut()
        return
      }
      setNotice('Company settings saved.')
      await reload()
    } catch (saveError) {
      setError(getErrorMessage(saveError))
    }
  }

  const readImage = (file: File | undefined, field: 'logo_data' | 'signature_data') => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSettingsForm((current) => ({ ...current, [field]: reader.result as string }))
      }
    }
    reader.onerror = () => setError('Could not read the selected image.')
    reader.readAsDataURL(file)
  }

  const restoreBackup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const file = (event.currentTarget.elements.namedItem('restoreFile') as HTMLInputElement).files?.[0]
    if (!file) {
      setError('Select a JSON backup file first.')
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(await file.text())
    } catch {
      setError('The selected file is not valid JSON.')
      return
    }
    setError('')
    setNotice('')
    try {
      await api.post('/api/restore', payload)
      setNotice('Backup restored. Please sign in again.')
      await onSignOut()
    } catch (restoreError) {
      setError(getErrorMessage(restoreError))
    }
  }

  const saveUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await perform(async () => {
      await api.post('/api/users', {
        ...userForm,
        username: userForm.username.trim(),
        full_name: userForm.full_name.trim(),
      })
      setUserForm({ username: '', full_name: '', password: '', role: 'staff' })
    }, 'User created.')
  }

  const toggleUser = async (record: UserRecord) => perform(async () => {
    await api.patch(`/api/users/${record.id}/toggle`, {})
  }, `User ${record.is_active ? 'disabled' : 'enabled'}.`)

  const downloadStockSalesCsv = () => {
    const headers = ['Invoice', 'Date', 'Customer', 'Taxable amount', 'CGST', 'SGST', 'IGST', 'Total']
    const rows = sales.map((sale) => [
      sale.invoice_no,
      sale.invoice_date,
      sale.customer_name,
      sale.subtotal_amount,
      sale.cgst_amount,
      sale.sgst_amount,
      sale.igst_amount,
      sale.total_amount,
    ])
    const csv = [headers, ...rows].map((row) => row.map((field) => {
      const value = String(field ?? '')
      return `"${value.replace(/"/g, '""')}"`
    }).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `gst_sales_${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  if (page === 'crm') {
    const visibleCustomers = customers.filter((customer) => (
      customer.name.toLowerCase().includes(search.toLowerCase())
      || (customer.phone || '').includes(search)
    ))
    const overdueCount = customers.filter((customer) => customer.next_follow_up && customer.next_follow_up < todayText).length
    const dueTodayCount = customers.filter((customer) => customer.next_follow_up === todayText).length

    return (
      <>
        <PageTitle title="Customer relationships" description="Keep customer context, follow-ups and account balances together." />
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        {notice && <div className="notice" role="status">{notice}</div>}
        <SectionCard title="Add customer or lead">
          <form className="card-body form-grid" onSubmit={(event) => void saveCustomer(event)}>
            <div className="field"><label htmlFor="customer-name">Name</label><input id="customer-name" maxLength={120} required value={customerForm.name} onChange={(event) => setCustomerForm({ ...customerForm, name: event.target.value })} /></div>
            <div className="field"><label htmlFor="customer-email">Email</label><input id="customer-email" maxLength={254} type="email" value={customerForm.email} onChange={(event) => setCustomerForm({ ...customerForm, email: event.target.value })} /></div>
            <div className="field"><label htmlFor="customer-phone">Mobile</label><input id="customer-phone" inputMode="numeric" maxLength={10} value={customerForm.phone} onChange={(event) => setCustomerForm({ ...customerForm, phone: event.target.value.replace(/\D/g, '') })} /></div>
            <div className="field"><label htmlFor="customer-state">State code</label><input id="customer-state" maxLength={2} value={customerForm.state_code} onChange={(event) => setCustomerForm({ ...customerForm, state_code: event.target.value })} /></div>
            <div className="field"><label htmlFor="customer-stage">Lead stage</label><select id="customer-stage" value={customerForm.lead_status} onChange={(event) => setCustomerForm({ ...customerForm, lead_status: event.target.value })}><option>New</option><option>Follow-up</option><option>Won</option></select></div>
            <div className="field"><label htmlFor="customer-followup">Next follow-up</label><input id="customer-followup" type="date" value={customerForm.next_follow_up} onChange={(event) => setCustomerForm({ ...customerForm, next_follow_up: event.target.value })} /></div>
            <div className="field span-2"><label htmlFor="customer-notes">Notes</label><input id="customer-notes" value={customerForm.notes} onChange={(event) => setCustomerForm({ ...customerForm, notes: event.target.value })} /></div>
            <div className="field align-end"><button className="button" type="submit"><UserPlus size={15} /> Save customer</button></div>
          </form>
        </SectionCard>
        <SectionCard
          title="Directory, reminders and account history"
          description={`${overdueCount} overdue follow-up(s); ${dueTodayCount} due today.`}
        >
          <div className="card-body filter-strip"><div className="field"><label htmlFor="customer-search">Search</label><input id="customer-search" placeholder="Name or phone" value={search} onChange={(event) => setSearch(event.target.value)} /></div></div>
          {loading ? <div className="card-body muted">Loading customers…</div> : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Customer</th><th>Phone</th><th>Balance due</th><th>Stage</th><th>Next contact</th><th>Actions</th></tr></thead>
                <tbody>{visibleCustomers.map((customer) => {
                  const due = sales
                    .filter((sale) => sale.customer_name.toLowerCase() === customer.name.toLowerCase())
                    .reduce((sum, sale) => sum + (sale.balance_due || 0), 0)
                  const overdue = customer.next_follow_up && customer.next_follow_up < todayText
                  const phone = (customer.phone || '').replace(/\D/g, '')
                  const reminder = encodeURIComponent(`Namaste ${customer.name}, a reminder from ${company?.company_name || 'BizManage ERP'} about your pending balance of ${formatCurrency(due)}.`)
                  return (
                    <tr key={customer.id}>
                      <td><strong>{customer.name}</strong><div className="muted">{customer.notes}</div></td>
                      <td>{customer.phone || '—'}</td>
                      <td className={due > 0 ? 'amount-due' : ''}>{formatCurrency(due)}</td>
                      <td><select aria-label={`Stage for ${customer.name}`} value={customer.lead_status} onChange={(event) => void updateCustomer(customer.id, { lead_status: event.target.value as Customer['lead_status'] })}><option>New</option><option>Follow-up</option><option>Won</option></select></td>
                      <td><input aria-label={`Follow-up date for ${customer.name}`} type="date" value={customer.next_follow_up || ''} onChange={(event) => void updateCustomer(customer.id, { next_follow_up: event.target.value })} />{overdue && <span className="badge badge-danger">Overdue</span>}</td>
                      <td><div className="table-actions">
                        <button className="button button-quiet" onClick={() => void showLedger(customer.id)} type="button">History</button>
                        <button className="button button-quiet" onClick={() => {
                          const notes = window.prompt('Customer notes', customer.notes || '')
                          if (notes !== null) void updateCustomer(customer.id, { notes })
                        }} type="button">Notes</button>
                        {due > 0 && phone && <a className="button button-quiet" href={`https://wa.me/${phone}?text=${reminder}`} target="_blank" rel="noreferrer">WhatsApp</a>}
                        {user.role === 'admin' && <button className="button button-danger" onClick={() => void deleteCustomer(customer)} type="button">Delete</button>}
                      </div></td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          )}
        </SectionCard>
        {ledger && (
          <SectionCard
            title={`${ledger.customer.name} — account ledger`}
            action={<button className="button button-quiet" onClick={() => setLedger(null)} type="button">Close</button>}
          >
            <div className="card-body ledger-summary">
              <div><span>0–30 days</span><strong>{formatCurrency(ledger.summary.aging['0_30'])}</strong></div>
              <div><span>31–60 days</span><strong>{formatCurrency(ledger.summary.aging['31_60'])}</strong></div>
              <div><span>60+ days</span><strong>{formatCurrency(ledger.summary.aging['60_plus'])}</strong></div>
              <div><span>Total due</span><strong>{formatCurrency(ledger.summary.total_due)}</strong></div>
            </div>
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Document</th><th>Type</th><th>Debit</th><th>Credit</th><th>Due</th></tr></thead><tbody>
              {ledger.entries.map((entry, index) => <tr key={`${entry.doc_no}-${index}`}><td>{formatDate(entry.date)}</td><td>{entry.doc_no}</td><td>{entry.type}</td><td>{formatCurrency(entry.debit)}</td><td>{formatCurrency(entry.credit)}</td><td>{formatCurrency(entry.due)} · {entry.status}</td></tr>)}
            </tbody></table></div>
          </SectionCard>
        )}
      </>
    )
  }

  if (page === 'gst') {
    return (
      <>
        <PageTitle title="GST reports" description="Review tax collected, invoice breakups and e-way bill readiness." />
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        <div className="grid grid-kpis">
          {[
            ['CGST', analytics?.total_cgst],
            ['SGST', analytics?.total_sgst],
            ['IGST', analytics?.total_igst],
          ].map(([label, amount]) => <article className="card kpi-card" key={String(label)}><div className="kpi-topline">{label}</div><div className="kpi-value">{formatCurrency(Number(amount || 0))}</div><div className="kpi-meta">Tax on recorded sales</div></article>)}
        </div>
        <SectionCard
          title="GSTR-1, tax CSV and e-way bill readiness"
          description="Invoices of ₹50,000 or more may require e-way bill and transport details."
          action={<div className="page-heading-actions"><a className="button button-secondary" href="/api/export/gstr1-json"><Download size={15} /> GSTR-1 JSON</a><button className="button button-secondary" onClick={downloadStockSalesCsv} type="button">Download tax CSV</button></div>}
        >
          {loading ? <div className="card-body muted">Loading tax data…</div> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Taxable amount</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Total</th><th>Vehicle / e-way</th></tr></thead><tbody>
            {sales.slice().reverse().map((sale) => <tr key={sale.id}><td><strong>{sale.invoice_no}</strong></td><td>{formatDate(sale.invoice_date)}</td><td>{sale.customer_name}</td><td>{formatCurrency(sale.subtotal_amount)}</td><td>{formatCurrency(sale.cgst_amount)}</td><td>{formatCurrency(sale.sgst_amount)}</td><td>{formatCurrency(sale.igst_amount)}</td><td>{formatCurrency(sale.total_amount)}</td><td>{sale.vehicle_no || (sale.total_amount >= 50000 ? <StatusBadge>Pending</StatusBadge> : '—')}</td></tr>)}
          </tbody></table></div>}
        </SectionCard>
      </>
    )
  }

  if (page === 'hr') {
    return (
      <>
        <PageTitle title="People and payroll" description="Manage employee records, attendance and earned pay." />
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        {notice && <div className="notice" role="status">{notice}</div>}
        <SectionCard title="Add employee">
          <form className="card-body form-grid" onSubmit={(event) => void saveEmployee(event)}>
            <div className="field"><label htmlFor="employee-name">Full name</label><input id="employee-name" required value={employeeForm.name} onChange={(event) => setEmployeeForm({ ...employeeForm, name: event.target.value })} /></div>
            <div className="field"><label htmlFor="employee-dept">Department</label><input id="employee-dept" value={employeeForm.department} onChange={(event) => setEmployeeForm({ ...employeeForm, department: event.target.value })} /></div>
            <div className="field"><label htmlFor="employee-designation">Designation</label><input id="employee-designation" value={employeeForm.designation} onChange={(event) => setEmployeeForm({ ...employeeForm, designation: event.target.value })} /></div>
            <div className="field"><label htmlFor="employee-salary">Base salary</label><input id="employee-salary" min="0" required type="number" value={employeeForm.salary} onChange={(event) => setEmployeeForm({ ...employeeForm, salary: event.target.value })} /></div>
            <div className="field align-end"><button className="button" type="submit">Add employee</button></div>
          </form>
        </SectionCard>
        <SectionCard title="Attendance and payroll" description="Net pay is calculated as base salary ÷ 26 × attendance days.">
          {loading ? <div className="card-body muted">Loading employees…</div> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Employee</th><th>Department / role</th><th>Base pay</th><th>Days worked</th><th>Net pay</th><th>Actions</th></tr></thead><tbody>
            {employees.map((employee) => <tr key={employee.id}><td><strong>{employee.name}</strong></td><td>{employee.department} · {employee.designation}</td><td>{formatCurrency(employee.salary)}</td><td><input aria-label={`Attendance days for ${employee.name}`} max="31" min="0" type="number" value={employee.attendance_days} onChange={(event) => {
              const days = Number(event.target.value)
              setEmployees((current) => current.map((item) => item.id === employee.id ? { ...item, attendance_days: days } : item))
            }} onBlur={(event) => void updateAttendance(employee.id, Number(event.target.value || 0))} /></td><td><strong>{formatCurrency(Math.round(((employee.salary || 0) / 26) * (employee.attendance_days || 0)))}</strong></td><td><div className="table-actions"><button className="button button-quiet" onClick={() => printSalarySlip(employee)} type="button">Salary slip</button><button className="button button-danger" onClick={() => void deleteEmployee(employee)} type="button">Delete</button></div></td></tr>)}
          </tbody></table></div>}
        </SectionCard>
      </>
    )
  }

  if (page === 'finance') {
    return (
      <>
        <PageTitle title="Finance" description="Record and review business operating expenses." />
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        {notice && <div className="notice" role="status">{notice}</div>}
        <SectionCard title="Record an expense">
          <form className="card-body form-grid" onSubmit={(event) => void saveExpense(event)}>
            <div className="field"><label htmlFor="expense-title">Title</label><input id="expense-title" required value={expenseForm.title} onChange={(event) => setExpenseForm({ ...expenseForm, title: event.target.value })} /></div>
            <div className="field"><label htmlFor="expense-category">Category</label><select id="expense-category" value={expenseForm.category} onChange={(event) => setExpenseForm({ ...expenseForm, category: event.target.value })}><option>Rent & Utilities</option><option>Marketing</option><option>Software & Cloud</option><option>Operations</option></select></div>
            <div className="field"><label htmlFor="expense-amount">Amount</label><input id="expense-amount" min="0.01" required step="0.01" type="number" value={expenseForm.amount} onChange={(event) => setExpenseForm({ ...expenseForm, amount: event.target.value })} /></div>
            <div className="field align-end"><button className="button" type="submit">Record expense</button></div>
          </form>
        </SectionCard>
        <SectionCard title="Expense ledger" action={<a className="button button-secondary" href="/api/export/expenses">Export CSV</a>}>
          {loading ? <div className="card-body muted">Loading expenses…</div> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Title</th><th>Category</th><th>Amount</th><th>Action</th></tr></thead><tbody>
            {expenses.slice().reverse().map((expense) => <tr key={expense.id}><td>{formatDate(expense.expense_date)}</td><td><strong>{expense.title}</strong></td><td>{expense.category}</td><td>{formatCurrency(expense.amount)}</td><td><button className="button button-danger" onClick={() => {
              if (window.confirm(`Delete expense "${expense.title}"?`)) void perform(async () => { await api.delete(`/api/expenses/${expense.id}`) }, 'Expense deleted.')
            }} type="button">Delete</button></td></tr>)}
          </tbody></table></div>}
        </SectionCard>
      </>
    )
  }

  return (
    <>
      <PageTitle title="Settings and administration" description="Company details, team access, backups and audit activity." />
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      <SectionCard title="Company branding and security">
        <form className="card-body form-grid settings-grid" onSubmit={(event) => void saveSettings(event)}>
          <div className="field"><label htmlFor="settings-company">Company name</label><input id="settings-company" required value={settingsForm.company_name} onChange={(event) => setSettingsForm({ ...settingsForm, company_name: event.target.value })} /></div>
          <div className="field"><label htmlFor="settings-gstin">GSTIN</label><input id="settings-gstin" value={settingsForm.gstin} onChange={(event) => setSettingsForm({ ...settingsForm, gstin: event.target.value })} /></div>
          <div className="field"><label htmlFor="settings-state">State code</label><input id="settings-state" value={settingsForm.state_code} onChange={(event) => setSettingsForm({ ...settingsForm, state_code: event.target.value })} /></div>
          <div className="field"><label htmlFor="settings-phone">Company mobile</label><input id="settings-phone" inputMode="numeric" maxLength={10} required value={settingsForm.phone} onChange={(event) => setSettingsForm({ ...settingsForm, phone: event.target.value.replace(/\D/g, '') })} /></div>
          <div className="field span-full"><label htmlFor="settings-address">Address</label><textarea id="settings-address" rows={2} value={settingsForm.address} onChange={(event) => setSettingsForm({ ...settingsForm, address: event.target.value })} /></div>
          <div className="field"><label htmlFor="settings-logo">Company logo</label><input accept="image/*" id="settings-logo" type="file" onChange={(event) => readImage(event.target.files?.[0], 'logo_data')} />{settingsForm.logo_data && <img alt="Selected logo preview" className="image-preview" src={settingsForm.logo_data} />}</div>
          <div className="field"><label htmlFor="settings-signature">Signature</label><input accept="image/*" id="settings-signature" type="file" onChange={(event) => readImage(event.target.files?.[0], 'signature_data')} />{settingsForm.signature_data && <img alt="Selected signature preview" className="image-preview" src={settingsForm.signature_data} />}</div>
          <div className="field"><label htmlFor="settings-password">New admin password (optional)</label><input autoComplete="new-password" id="settings-password" minLength={8} type="password" value={settingsForm.new_admin_password} onChange={(event) => setSettingsForm({ ...settingsForm, new_admin_password: event.target.value })} /></div>
          <div className="field align-end"><button className="button" type="submit"><Save size={15} /> Save settings</button></div>
        </form>
      </SectionCard>
      <SectionCard title="Automatic backup and restore" description={backup ? (backup.enabled ? `Schedule: ${backup.schedule}; retention ${backup.retention_days} days; ${backup.backup_count} backups.` : `${backup.schedule}. Remember to download a manual backup.`) : 'Loading backup status…'} action={<a className="button button-secondary" href="/api/backup"><Download size={15} /> Download backup</a>}>
        {backup?.latest_backup_at && <p className="card-body muted">Latest backup: {formatDate(backup.latest_backup_at)}{backup.last_error ? ` · Last error: ${backup.last_error}` : ''}</p>}
        <form className="card-body form-grid" onSubmit={(event) => void restoreBackup(event)}>
          <div className="field"><label htmlFor="restoreFile">Choose a JSON backup</label><input accept=".json,application/json" id="restoreFile" name="restoreFile" type="file" /></div>
          <div className="field align-end"><button className="button button-danger" type="submit">Validate and restore</button></div>
        </form>
      </SectionCard>
      <SectionCard title="Team access">
        <form className="card-body form-grid" onSubmit={(event) => void saveUser(event)}>
          <div className="field"><label htmlFor="user-name">Username</label><input id="user-name" required value={userForm.username} onChange={(event) => setUserForm({ ...userForm, username: event.target.value })} /></div>
          <div className="field"><label htmlFor="user-full-name">Full name</label><input id="user-full-name" value={userForm.full_name} onChange={(event) => setUserForm({ ...userForm, full_name: event.target.value })} /></div>
          <div className="field"><label htmlFor="user-password">Password</label><input autoComplete="new-password" id="user-password" minLength={8} required type="password" value={userForm.password} onChange={(event) => setUserForm({ ...userForm, password: event.target.value })} /></div>
          <div className="field"><label htmlFor="user-role">Role</label><select id="user-role" value={userForm.role} onChange={(event) => setUserForm({ ...userForm, role: event.target.value })}><option value="staff">Staff</option><option value="admin">Admin</option></select></div>
          <div className="field align-end"><button className="button" type="submit"><UserPlus size={15} /> Create user</button></div>
        </form>
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Status</th><th>Action</th></tr></thead><tbody>
          {users.map((record) => <tr key={record.id}><td><strong>{record.username}</strong></td><td>{record.full_name}</td><td>{record.role}</td><td><StatusBadge>{record.is_active ? 'ACTIVE' : 'DISABLED'}</StatusBadge></td><td>{record.username === 'admin' || record.username === user.username ? '—' : <button className="button button-secondary" onClick={() => void toggleUser(record)} type="button">{record.is_active ? 'Disable' : 'Enable'}</button>}</td></tr>)}
        </tbody></table></div>
      </SectionCard>
      <SectionCard title="System audit log" description="Most recent administrative and business events.">
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Details</th></tr></thead><tbody>
          {logs.map((entry) => <tr key={entry.id}><td>{formatDate(entry.timestamp)}</td><td><strong>{entry.username}</strong></td><td><StatusBadge>{entry.action}</StatusBadge></td><td>{entry.details}</td></tr>)}
        </tbody></table></div>
      </SectionCard>
    </>
  )
}
