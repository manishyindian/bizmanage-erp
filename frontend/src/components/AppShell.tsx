import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  Building2,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  Download,
  FileCheck2,
  HandCoins,
  LogOut,
  Menu,
  PackageOpen,
  ReceiptText,
  RotateCcw,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  UsersRound,
  X,
} from 'lucide-react'
import { api, ApiError } from '../lib/api'
import type { Analytics, CompanySettings, Sale, User, UserRecord, Warehouse } from '../types'

const Dashboard = lazy(() => import('./Dashboard').then((module) => ({ default: module.Dashboard })))
const ManagementPages = lazy(() => import('./ManagementPages').then((module) => ({ default: module.ManagementPages })))
const SalesFeature = lazy(() => import('./SalesFeature').then((module) => ({ default: module.SalesFeature })))
const InventoryOperations = lazy(() => import('./InventoryOperations').then((module) => ({ default: module.InventoryOperations })))

const pageTitles = {
  dashboard: 'Dashboard',
  quotations: 'Quotations',
  sales: 'Sales & billing',
  returns: 'Returns',
  inventory: 'Inventory',
  transfers: 'Warehouse transfers',
  purchases: 'Purchases',
  crm: 'Customer relationships',
  gst: 'GST reports',
  hr: 'People & payroll',
  finance: 'Finance',
  settings: 'Settings',
} as const

type PageId = keyof typeof pageTitles
type ManagementPageId = 'crm' | 'gst' | 'hr' | 'finance' | 'settings'

const pageIcons = {
  dashboard: BarChart3,
  quotations: ClipboardList,
  sales: ReceiptText,
  returns: RotateCcw,
  inventory: Boxes,
  transfers: ArrowLeftRight,
  purchases: ShoppingCart,
  crm: UsersRound,
  gst: FileCheck2,
  hr: UsersRound,
  finance: HandCoins,
  settings: Settings2,
} satisfies Record<PageId, typeof BarChart3>

function isManagementPage(page: PageId): page is ManagementPageId {
  return page === 'crm' || page === 'gst' || page === 'hr' || page === 'finance' || page === 'settings'
}

function isSalesPage(page: PageId): page is 'quotations' | 'sales' | 'returns' {
  return page === 'quotations' || page === 'sales' || page === 'returns'
}

function isInventoryPage(page: PageId): page is 'inventory' | 'transfers' | 'purchases' {
  return page === 'inventory' || page === 'transfers' || page === 'purchases'
}

const defaultCompanyName = 'BizManage ERP'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

export function AppShell() {
  const [user, setUser] = useState<User | null>(null)
  const [company, setCompany] = useState<CompanySettings | null>(null)
  const [starting, setStarting] = useState(true)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState('')
  const [page, setPage] = useState<PageId>('dashboard')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null)
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [salespeople, setSalespeople] = useState<UserRecord[]>([])
  const [dashboardLoading, setDashboardLoading] = useState(false)
  const [dashboardError, setDashboardError] = useState('')
  const [filters, setFilters] = useState({
    date_from: '',
    date_to: '',
    warehouse_id: '',
    salesperson: '',
  })

  useEffect(() => {
    let active = true
    const loadInitialState = async () => {
      try {
        const settings = await api.get<CompanySettings>('/api/settings')
        if (active) setCompany(settings)
      } catch (error) {
        if (active) setLoginError(`Could not load company details: ${messageFrom(error)}`)
      }

      try {
        const currentUser = await api.get<User>('/api/session')
        if (active) setUser(currentUser)
      } catch (error) {
        if (active && !(error instanceof ApiError && error.status === 401)) {
          setLoginError(`Could not restore your session: ${messageFrom(error)}`)
        }
      } finally {
        if (active) setStarting(false)
      }
    }

    void loadInitialState()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const expireSession = () => {
      setUser(null)
      setSalespeople([])
      setPage('dashboard')
      setLoginError('Your session has expired. Please sign in again.')
    }
    window.addEventListener('erp:session-expired', expireSession)
    return () => window.removeEventListener('erp:session-expired', expireSession)
  }, [])

  useEffect(() => {
    document.title = `${company?.company_name || defaultCompanyName} — ERP`
  }, [company?.company_name])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileMenuOpen])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/sw.js')
      .catch((error: unknown) => setLoginError(`Could not register offline support: ${messageFrom(error)}`))
  }, [])

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as InstallPromptEvent)
    }
    const handleInstalled = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', handleInstallPrompt)
    window.addEventListener('appinstalled', handleInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  const loadDashboard = useCallback(async () => {
    if (!user) return
    setDashboardLoading(true)
    setDashboardError('')
    const query = new URLSearchParams()
    Object.entries(filters).forEach(([key, value]) => {
      if (value) query.set(key, value)
    })

    try {
      const [nextAnalytics, nextWarehouses, nextSales] = await Promise.all([
        api.get<Analytics>(`/api/analytics?${query.toString()}`),
        api.get<Warehouse[]>('/api/warehouses'),
        api.get<Sale[]>('/api/sales'),
      ])
      setAnalytics(nextAnalytics)
      setWarehouses(nextWarehouses)
      setSales(nextSales)
    } catch (error) {
      setDashboardError(messageFrom(error))
    } finally {
      setDashboardLoading(false)
    }
  }, [filters, user])

  useEffect(() => {
    void Promise.resolve().then(() => loadDashboard())
  }, [loadDashboard])

  useEffect(() => {
    if (!user || user.role !== 'admin') {
      return
    }
    let active = true
    api.get<UserRecord[]>('/api/users')
      .then((records) => {
        if (active) setSalespeople(records)
      })
      .catch((error: unknown) => {
        if (active) setDashboardError(`Could not load sales executives: ${messageFrom(error)}`)
      })
    return () => {
      active = false
    }
  }, [user])

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoginError('')
    try {
      const signedInUser = await api.post<User>('/api/login', { username, password })
      setUser(signedInUser)
      setPassword('')
    } catch (error) {
      setLoginError(messageFrom(error))
    }
  }

  const signOut = async () => {
    try {
      await api.post<{ ok: boolean }>('/api/logout')
      setUser(null)
      setSalespeople([])
      setPage('dashboard')
      setPassword('')
      setLoginError('')
    } catch (error) {
      setDashboardError(`Could not confirm logout: ${messageFrom(error)}`)
    }
  }

  const installApp = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
      await installPrompt.userChoice
      setInstallPrompt(null)
    } catch (error) {
      setDashboardError(`Could not start app installation: ${messageFrom(error)}`)
    }
  }

  const navigate = (nextPage: PageId) => {
    setPage(nextPage)
    setMobileMenuOpen(false)
  }

  if (starting) {
    return <main className="login-loader"><span className="loader-ring" />Checking your session…</main>
  }

  if (!user) {
    return (
      <main className="login-screen">
        <section className="login-visual">
          <div className="login-brand">
            <span className="brand-mark"><Building2 size={20} /></span>
            <span>{company?.company_name || defaultCompanyName}</span>
          </div>
          <div className="login-visual-copy">
            <div className="eyebrow"><ShieldCheck size={14} /> BUSINESS OPERATIONS, SIMPLIFIED</div>
            <h1>Everything in sync.<br />Business in control.</h1>
            <p>Sales, inventory and customer relationships in one clear workspace.</p>
            <div className="login-highlights">
              <span><BarChart3 size={15} /> Real-time business view</span>
              <span><Boxes size={15} /> Warehouse-aware inventory</span>
              <span><ReceiptText size={15} /> GST-ready billing</span>
            </div>
          </div>
          <div className="login-footnote">BizManage ERP <span>•</span> Secure business workspace</div>
        </section>

        <section className="login-panel">
          <form className="login-card" onSubmit={(event) => void signIn(event)}>
            <div className="login-card-icon"><PackageOpen size={20} /></div>
            <h2>Welcome back</h2>
            <p>Sign in to continue to your workspace.</p>
            {loginError && <div className="notice notice-error" role="alert">{loginError}</div>}
            <div className="login-form">
              <div className="field">
                <label htmlFor="username">Username</label>
                <input
                  autoComplete="username"
                  id="username"
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  value={username}
                />
              </div>
              <div className="field">
                <label htmlFor="password">Password</label>
                <input
                  autoComplete="current-password"
                  id="password"
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </div>
              <button className="button" type="submit">Sign in to dashboard</button>
            </div>
            <div className="login-security"><ShieldCheck size={14} /> Your session is protected by secure sign-in.</div>
          </form>
        </section>
      </main>
    )
  }

  const sidebar = (
    <aside className="sidebar" id="workspace-sidebar">
      <div className="brand-lockup">
        <span className="brand-mark"><Building2 size={19} /></span>
        <span className="brand-name">{company?.company_name || defaultCompanyName}<small>Business workspace</small></span>
      </div>

      <div className="nav-label">Workspace</div>
      <nav className="nav-list" id="workspace-navigation" aria-label="Main navigation">
        <button
          aria-current={page === 'dashboard' ? 'page' : undefined}
          className={`nav-link ${page === 'dashboard' ? 'active' : ''}`}
          onClick={() => navigate('dashboard')}
          type="button"
        >
          <BarChart3 aria-hidden="true" size={17} />
          <span>Dashboard</span>
        </button>
        {Object.entries(pageTitles).filter(([id]) => id !== 'dashboard').map(([id, title]) => {
          const currentPage = id as PageId
          const Icon = pageIcons[currentPage]
          const adminOnly = ['gst', 'hr', 'finance', 'settings'].includes(currentPage)
          const available = isManagementPage(currentPage) || isSalesPage(currentPage) || isInventoryPage(currentPage)
          if (adminOnly && user.role !== 'admin') return null
          return (
            <button
              aria-current={page === currentPage ? 'page' : undefined}
              aria-disabled={available ? undefined : true}
              className={`nav-link ${page === currentPage ? 'active' : ''} ${available ? '' : 'nav-link-disabled'}`}
              key={id}
              onClick={() => {
                if (available) navigate(currentPage)
                else setDashboardError(`${title} is being migrated and is not available in this preview yet.`)
              }}
              type="button"
            >
              <Icon aria-hidden="true" size={17} />
              <span>{title}</span>
            </button>
          )
        })}
      </nav>

      <div className="sidebar-bottom">
        <div className="sidebar-user">
          <div className="avatar">{user.full_name.slice(0, 1).toUpperCase()}</div>
          <div className="sidebar-user-copy">
            <strong>{user.full_name}</strong>
            <span>{user.role}</span>
          </div>
          <ChevronDown size={14} className="muted" />
        </div>
        <button className="logout-button" onClick={() => void signOut()} type="button">
          <LogOut size={15} /> Sign out
        </button>
        {installPrompt && <button className="logout-button" onClick={() => void installApp()} type="button"><Download size={15} /> Install app</button>}
        <button className="logout-button help-link" onClick={() => setDashboardError('Contact your administrator if you need help accessing the ERP.')} type="button">
          <CircleHelp size={15} /> Help
        </button>
      </div>
    </aside>
  )

  return (
    <div className="app-shell">
      {mobileMenuOpen && <button aria-label="Close navigation" className="overlay" onClick={() => setMobileMenuOpen(false)} type="button" />}
      <div className={`sidebar-wrap ${mobileMenuOpen ? 'sidebar-wrap-open' : ''}`}>
        <button aria-label="Close navigation" className="mobile-close" onClick={() => setMobileMenuOpen(false)} type="button">
          <X size={18} />
        </button>
        {sidebar}
      </div>
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-title">
            <button
              aria-controls="workspace-sidebar"
              aria-expanded={mobileMenuOpen}
              aria-label="Open navigation"
              className="mobile-menu"
              onClick={() => setMobileMenuOpen(true)}
              type="button"
            >
              <Menu size={19} />
            </button>
            <div>
              <h1>{pageTitles[page]}</h1>
              <div className="topbar-subtitle">{company?.company_name || defaultCompanyName}</div>
            </div>
          </div>
          <div className="topbar-actions">
            <span className="role-pill">{user.role}</span>
            <button className="icon-button" aria-label="Sign out" onClick={() => void signOut()} type="button">
              <LogOut size={16} />
            </button>
          </div>
        </header>
        <div className="workspace">
          <Suspense fallback={<div className="notice" role="status">Loading workspace…</div>}>
          {page === 'dashboard' ? (
            <Dashboard
              analytics={analytics}
              error={dashboardError}
              loading={dashboardLoading}
              onFilterChange={setFilters}
              sales={sales}
              salespeople={salespeople}
              user={user}
              warehouses={warehouses}
            />
          ) : isManagementPage(page)
            && (page === 'crm' || user.role === 'admin') ? (
              <ManagementPages
                company={company}
                onCompanyUpdated={setCompany}
                onSignOut={signOut}
                page={page}
                user={user}
              />
            ) : isSalesPage(page) ? (
              <SalesFeature page={page} userRole={user.role} />
            ) : isInventoryPage(page) ? (
              <InventoryOperations page={page} userRole={user.role} />
            ) : (
              <div className="notice" role="status">{pageTitles[page]} is being migrated for the new frontend preview.</div>
            )}
          </Suspense>
        </div>
      </main>
    </div>
  )
}
