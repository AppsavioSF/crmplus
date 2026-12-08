/** The signed-in frame: a sidebar of grouped screens on the left (an icon rail when folded, an overlay menu plus a
 *  bottom bar on a phone), a top bar with the command palette (Ctrl+K), notifications and the account menu, and the
 *  current screen.
 *
 *  Screens are grouped by the job they do: Sales, Operations, Work, Finance, Reports, Master data, Administration.
 *  Sections collapse, and the choice is remembered in this browser. Items are filtered by permission, so people only
 *  see what they can work on. */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import NotificationBell from './NotificationBell'
import { ToastHost } from './Toast'
import CommandPalette, { type Screen } from './CommandPalette'
import { REGISTERS } from '../pages/MasterData'
import { ThemeSwitch } from '../theme/ThemeProvider'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { useTableA11y } from '../ui/useTableA11y'

interface NavItem {
  to: string
  label: string
  icon: string
  permission?: string
  /** Shown when the user holds at least one of these. */
  anyOf?: string[]
  /** Only these roles see it (Admin always does). Used for the per-role dashboards. */
  roles?: string[]
  soon?: boolean
}

interface NavSection {
  id: string
  heading: string
  items: NavItem[]
  /** Collapsed unless the person opens it (or is on one of its screens). */
  startClosed?: boolean
  /** One link with no heading (Home). */
  flat?: boolean
}

const I = {
  deals: 'M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z',
  sc: 'M5 4h10l4 4v12H5zM9 13l2 2 4-4',
  dispatch: 'M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a1.5 1.5 0 1 0 0-.01M17 19a1.5 1.5 0 1 0 0-.01',
  leads: 'M5 4h14v4H5zM5 10h14v4H5zM5 16h9v4H5z',
  chart: 'M4 19V9M10 19V5M16 19v-7M22 19H2',
  people: 'M12 4.6a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8M5 20c1.4-3.4 4-5 7-5s5.6 1.6 7 5',
  grid: 'M6 4v16M10 4v16M14 4v16M18 4v16M4 8h16',
  card: 'M4 7h16v10H4zM4 11h16M8 15h3',
  doc: 'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h4',
  cash: 'M12 3v18M17 7H9.5a2.5 2.5 0 0 0 0 5h5a2.5 2.5 0 0 1 0 5H6',
  task: 'M5 4h14v16H5zM8 9l2 2 3-3M8 15h8',
  bank: 'M4 10l8-5 8 5M6 10v7M10 10v7M14 10v7M18 10v7M4 19h16',
  cheque: 'M3 7h18v10H3zM6 11h6M6 14h4M16 11h2',
  clock: 'M12 7v5l3 2M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16',
  factory: 'M4 20h16V9l-5 3V9l-5 3V4L4 7z',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  users: 'M9 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6M3 20c1.2-3 3.4-4.5 6-4.5S13.8 17 15 20M16 5.5a3 3 0 0 1 0 5.8M18 20c-.3-1.5-.9-2.7-1.7-3.6',
  audit: 'M7 4h7l4 4v12H7zM14 4v5h4M10 13h5M10 16h5',
  building: 'M5 21V5l7-2v18M12 8h7v13M8 8h1M8 12h1M8 16h1M15 12h1M15 16h1M3 21h18',
  spool: 'M6 5h12M6 19h12M8 5v14M16 5v14M8 9l8 2M8 13l8 2',
  pin: 'M12 21s6-5.5 6-11a6 6 0 1 0-12 0c0 5.5 6 11 6 11zM12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  truck: 'M5 17a2 2 0 1 0 0-.01M17 17a2 2 0 1 0 0-.01M3 17V8h11v9M14 11h4l3 3v3M7 12h4',
  home: 'M4 11l8-7 8 7M6 10v10h4v-6h4v6h4V10',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14M20 20l-4-4',
  menu: 'M4 6h16M4 12h16M4 18h16',
}

const ORDER = ['order.read', 'order.manage']
/** One sign per master data register, so the seven links are told apart at a glance. */
const REGISTER_ICON: Record<string, string> = {
  'business-units': I.building,
  'buyers-suppliers': I.people,
  counts: I.spool,
  transport: I.truck,
  'delivery-address': I.factory,
  locations: I.pin,
  'payment-terms': I.card,
}

const TASK = ['task.read', 'task.work', 'task.manage']

const NAV: NavSection[] = [
  { id: 'home', heading: 'Dashboard', flat: true, items: [{ to: '/', label: 'Dashboard', icon: I.home }] },
  {
    id: 'sales',
    heading: 'CRM',
    items: [
      { to: '/leads', label: 'Leads', icon: I.leads, anyOf: ['lead.manage', 'lead.qualify', 'lead.read'] },
      { to: '/deals', label: 'Deals', icon: I.deals, permission: 'deal.read' },
      { to: '/sales-confirmations', label: 'Sales Confirmation', icon: I.sc, anyOf: ['sc.read', 'sc.manage'] },
    ],
  },
  {
    id: 'ops',
    heading: 'Operations',
    items: [
      { to: '/orders', label: 'Dispatch and Billing', icon: I.dispatch, anyOf: ORDER },
      { to: '/transport-invoices', label: 'Transport Invoice', icon: I.truck, anyOf: ORDER },
      { to: '/transport-payments', label: 'Transport Payments', icon: I.cash, anyOf: ORDER },
      { to: '/transporter-type-details', label: 'Transporter Type Details', icon: I.truck, anyOf: ORDER },
    ],
  },
  {
    // monday's Tasks folder: the boards of day-to-day work (order of lib/taskBoards.ts)
    id: 'work',
    heading: 'Tasks',
    items: [
      { to: '/tasks/my', label: 'My tasks', icon: I.task, anyOf: ['task.work', 'task.manage'] },
      { to: '/tasks?view=visits', label: 'Monthly Visit', icon: I.clock, anyOf: TASK },
      { to: '/tasks?view=mill', label: 'Mill Invoice Delivery', icon: I.doc, anyOf: TASK },
      { to: '/tasks?view=freight', label: 'Transport Freight Invoice', icon: I.truck, anyOf: TASK },
      { to: '/tasks?view=samples', label: 'Sample Delivery', icon: I.factory, anyOf: TASK },
    ],
  },
  {
    id: 'fin',
    heading: 'Finance',
    items: [
      { to: '/commission-invoices', label: 'Commission Invoices', icon: I.bill, anyOf: ['commission.read', 'commission.manage'] },
      { to: '/tasks?view=commission', label: 'Commission Invoice Delivery', icon: I.bill, anyOf: TASK },
      { to: '/tasks?view=payments', label: 'Payment Collection', icon: I.cash, anyOf: TASK },
      { to: '/tasks?view=cheques', label: 'Cheque Collection', icon: I.cheque, anyOf: TASK },
      { to: '/collection-dashboard', label: 'Collection', icon: I.cash, anyOf: ORDER, roles: ['manager', 'billing', 'readonly'] },
    ],
  },
  {
    id: 'reports',
    heading: 'Reports',
    startClosed: true,
    items: [
      { to: '/sales-dashboard', label: 'Sales follow-up', icon: I.chart, anyOf: ['lead.manage', 'lead.qualify', 'deal.read', ...ORDER], roles: ['manager', 'sales', 'readonly'] },
      { to: '/billing-dashboard', label: 'Billing & dispatch', icon: I.bill, anyOf: ORDER, roles: ['manager', 'dispatch', 'billing', 'readonly'] },
      { to: '/staff-performance', label: 'Staff performance', icon: I.chart, permission: 'report.view' },
    ],
  },
  {
    id: 'mdm',
    heading: 'Master data',
    startClosed: true,
    // the seven MDM registers, each one a link of its own
    items: REGISTERS.map((r) => ({
      to: `/master-data/${r.key}`,
      label: r.label,
      icon: REGISTER_ICON[r.key] ?? I.grid,
      ...(r.anyOf.length > 0 ? { anyOf: r.anyOf } : {}),
    })),
  },
  {
    id: 'admin',
    heading: 'Administration',
    startClosed: true,
    items: [
      { to: '/staff-efficiency', label: 'Staff efficiency', icon: I.chart, permission: 'user.manage' },
      { to: '/users', label: 'Users and roles', icon: I.users, permission: 'user.manage' },
      { to: '/audit', label: 'Audit log', icon: I.audit, permission: 'audit.view' },
      { to: '/automation-log', label: 'Automation log', icon: I.audit, permission: 'audit.view' },
    ],
  },
]

function readOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem('nav.open') ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
}

const RAIL_KEY = 'nav.collapsed'

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

/** The sidebar sign (Bootstrap "layout-sidebar") on the fold / open buttons. Filled, unlike the stroked line icons. */
function SidebarIcon() {
  return (
    <svg className="sidebar-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M0 3a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2zm5-1v12h9a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1zM4 2H2a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h2z" />
    </svg>
  )
}

export function AppShell() {
  const { me, meta, can, canAny, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState<Record<string, boolean>>(() => readOpen())
  const [paletteOpen, setPaletteOpen] = useState(false)
  const contentRef = useRef<HTMLElement>(null)
  useTableA11y(contentRef)
  /** The overlay menu on a phone. */
  const [menuOpen, setMenuOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(RAIL_KEY, collapsed ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [collapsed])
  useEffect(() => {
    try {
      localStorage.setItem('nav.open', JSON.stringify(open))
    } catch {
      /* ignore */
    }
  }, [open])

  // Ctrl+K (or Cmd+K) opens the palette from anywhere; "/" does too when no field has the focus.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = /^(input|textarea|select)$/i.test((e.target as HTMLElement | null)?.tagName ?? '') || (e.target as HTMLElement | null)?.isContentEditable
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      } else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The phone menu closes when a screen is chosen, and on Escape.
  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname, location.search])
  useEffect(() => {
    if (!menuOpen) return
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [menuOpen])

  async function onSignOut() {
    await signOut()
    navigate('/login', { replace: true })
  }

  const allowed = useCallback(
    (item: NavItem) => (!item.permission || can(item.permission)) && (!item.anyOf || canAny(...item.anyOf)) && (!item.roles || !!me?.is_admin || item.roles.includes(me?.role ?? '')),
    [can, canAny, me?.is_admin, me?.role],
  )
  const isHere = (to: string) => {
    if (to === '/') return location.pathname === '/'
    const [path, query] = to.split('?')
    if (!query) return location.pathname.startsWith(path ?? to)
    const view = new URLSearchParams(location.search).get('view') ?? (path === '/tasks' ? 'visits' : null)
    return location.pathname === path && view === new URLSearchParams(query).get('view')
  }

  const screens: Screen[] = useMemo(
    () => NAV.flatMap((sec) => sec.items.filter(allowed).map((i) => ({ to: i.to, label: i.label, group: sec.flat ? 'Dashboard' : sec.heading, icon: i.icon }))),
    [allowed],
  )

  // Where the person is, for the breadcrumb: section / screen.
  const crumb = useMemo(() => {
    let best: { group: string; label: string; len: number } | null = null
    for (const sec of NAV) {
      for (const it of sec.items) {
        if (!allowed(it)) continue
        const [path] = it.to.split('?')
        const here = it.to === '/' ? location.pathname === '/' : it.to.includes('?') ? isHere(it.to) : location.pathname.startsWith(path ?? it.to)
        if (here && (!best || (path ?? '').length > best.len)) best = { group: sec.flat ? '' : sec.heading, label: it.label, len: (path ?? '').length }
      }
    }
    return best
  }, [location.pathname, location.search, allowed])

  const renderItem = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.to === '/'}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) => {
        const active = item.to.includes('?') ? isHere(item.to) : isActive
        return active ? 'nav-item active' : 'nav-item'
      }}
    >
      <Icon d={item.icon} />
      <span>{item.label}</span>
      {item.soon && <em className="tag">next</em>}
    </NavLink>
  )

  // The bottom bar on a phone: the four things most people reach for, then the full menu.
  const tabs: { to: string; label: string; icon: string }[] = []
  tabs.push({ to: '/', label: 'Dashboard', icon: I.home })
  if (canAny('task.work', 'task.manage')) tabs.push({ to: '/tasks/my', label: 'My tasks', icon: I.task })
  if (can('deal.read')) tabs.push({ to: '/deals', label: 'Deals', icon: I.deals })
  else if (canAny('lead.manage', 'lead.qualify')) tabs.push({ to: '/leads', label: 'Leads', icon: I.leads })

  return (
    <div className={`shell${collapsed ? ' rail-collapsed' : ''}${menuOpen ? ' menu-open' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to the main content</a>
      <aside className="rail" id="main-rail" aria-label="Sidebar">
        <div className="rail-brand">
          <button
            type="button"
            className="btn ghost rail-toggle"
            aria-label={collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'}
            onClick={() => setCollapsed((c) => !c)}
          >
            <SidebarIcon />
          </button>
          <span className="rail-name">Commission Desk</span>
        </div>
        <nav className="nav" aria-label="Main">
          {NAV.map((section) => {
            const items = section.items.filter(allowed)
            if (items.length === 0) return null
            if (section.flat) {
              return (
                <div className="nav-section flat" key={section.id}>
                  {items.map((item) => renderItem(item))}
                </div>
              )
            }
            const containsHere = items.some((i) => isHere(i.to))
            const isOpen = open[section.id] ?? (!section.startClosed || containsHere)
            return (
              <div className="nav-section" key={section.id}>
                <button
                  type="button"
                  className="nav-heading"
                  aria-expanded={isOpen}
                  onClick={() => setOpen((p) => ({ ...p, [section.id]: !isOpen }))}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" className={isOpen ? 'chev' : 'chev closed'}><path d="M7 9.5h10L12 16z" /></svg>
                  <span className="nav-heading-text">{section.heading}</span>
                </button>
                <div className={isOpen ? 'nav-items' : 'nav-items folded'}>{items.map((item) => renderItem(item))}</div>
              </div>
            )
          })}
        </nav>
      </aside>
      <button type="button" className="rail-backdrop" aria-label="Close the menu" tabIndex={-1} onClick={() => setMenuOpen(false)} />
      <div className="main">
        <header className="topbar">
          <div className="topbar-start">
            <button
              type="button"
              className="btn ghost nav-burger"
              aria-label="Open the menu"
              aria-expanded={menuOpen}
              aria-controls="main-rail"
              onClick={() => setMenuOpen(true)}
            >
              <SidebarIcon />
            </button>
            {crumb && (
              <nav className="crumbs" aria-label="You are here">
                {crumb.group && <span className="crumb-group">{crumb.group}</span>}
                {crumb.group && <span className="crumb-sep" aria-hidden="true">/</span>}
                <span className="crumb-here" aria-current="page">{crumb.label}</span>
              </nav>
            )}
          </div>
          <button type="button" className="cmdk-trigger" onClick={() => setPaletteOpen(true)} aria-label="Search and jump to a screen (Ctrl K)">
            <Icon d={I.search} />
            <span className="cmdk-trigger-text">Search or jump to…</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="topbar-end">
            <NotificationBell />
            <UserMenu
              name={me?.name ?? ''}
              sub={meta?.roles.find((r) => r.key === me?.role)?.label ?? me?.job_title ?? ''}
              onSignOut={() => void onSignOut()}
            />
          </div>
        </header>
        <main className="content" id="main-content" ref={contentRef} tabIndex={-1}>
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
        <nav className="tabbar" aria-label="Quick navigation">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === '/'} className={({ isActive }) => (isActive ? 'tab active' : 'tab')}>
              <Icon d={t.icon} />
              <span>{t.label}</span>
            </NavLink>
          ))}
          <button type="button" className="tab" onClick={() => setPaletteOpen(true)}>
            <Icon d={I.search} />
            <span>Search</span>
          </button>
          <button type="button" className="tab" onClick={() => setMenuOpen(true)} aria-expanded={menuOpen} aria-controls="main-rail">
            <Icon d={I.menu} />
            <span>Menu</span>
          </button>
        </nav>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} screens={screens} />
      <ToastHost />
    </div>
  )
}

function UserMenu({ name, sub, onSignOut }: { name: string; sub: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, open, () => setOpen(false))
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('').toUpperCase() || '?'
  return (
    <div className="menu-anchor" ref={ref}>
      <button type="button" className="avatar as-button" aria-haspopup="menu" aria-expanded={open} aria-label="Account" onClick={() => setOpen((o) => !o)}>
        {initials}
      </button>
      {open && (
        <div className="pop-menu right" role="menu">
          <div className="pop-head">
            <strong>{name}</strong>
            <span className="small muted">{sub}</span>
          </div>
          <Link role="menuitem" className="pop-item" to="/account" onClick={() => setOpen(false)}>My account</Link>
          <div className="pop-theme">
            <span className="small muted">Theme</span>
            <ThemeSwitch compact />
          </div>
          <button role="menuitem" type="button" className="pop-item" onClick={onSignOut}>Sign out</button>
        </div>
      )}
    </div>
  )
}

function useOutside(ref: RefObject<HTMLElement | null>, active: boolean, close: () => void) {
  useEffect(() => {
    if (!active) return
    function away(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    function esc(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [ref, active, close])
}
