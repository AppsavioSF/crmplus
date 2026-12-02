/** The dashboard's data (what `home_dashboard()` returns) and the number formats it uses. */

export interface DashRevenue { period: number; previous: number; invoices: number; by_month: { month: string; label: string; amount: number; invoices: number }[] }
export interface DashAging { label: string; orders: number; amount: number }
export interface DashCollection {
  outstanding: number; overdue: number; orders: number; aging: DashAging[]
  top_buyers: { buyer_id: string | null; name: string | null; amount: number; orders: number }[]
  receipts_today: number; receipts_period: number; receipts_previous: number; receipts_count: number
  receipts_by_day: { date: string; amount: number }[]
  cheques: { count: number; amount: number; oldest_days: number; older_than_3_days: number }
}
export interface DashDispatch {
  pending: number; overdue: number; balance_qty: number
  dispatched_period: number; dispatched_previous: number; entries_period: number; dispatched_today: number
  by_day: { date: string; qty: number; entries: number }[]
  commission_pending: { count: number; amount: number; older_than_7_days: number }
}
export interface DashLeads { pending: number; overdue_follow_up: number; new: number; created_period: number; created_previous: number }
export interface DashDeals {
  open: number; by_status: Record<string, number>; created_period: number; created_previous: number
  confirmations_pending: number; confirmations_older_7_days: number
}
export interface DashTasks {
  scope: 'all' | 'own'; open: number; overdue: number; due_today: number; done_period: number
  by_type: { type: string; todo: number; in_progress: number; blocked: number; done: number; overdue: number }[]
  mine: { id: string; task_no: string; title: string; task_type: string; status: string; due_date: string; overdue: boolean }[]
  recent: { task_id: string; task_no: string; title: string; kind: string; note: string | null; at: string; by: string | null }[]
}
export interface DashData {
  as_of: string; from: string; to: string; previous_from: string; previous_to: string; days: number
  revenue?: DashRevenue
  collection?: DashCollection
  dispatch?: DashDispatch
  leads?: DashLeads
  deals?: DashDeals
  tasks?: DashTasks
  funnel: { key: string; label: string; count: number }[]
  /** set when the page had to use the older dashboards (the database update has not been run): no charts */
  limited?: boolean
}

/** ₹ with Indian grouping: 12,34,567 */
export const inr = (n: number): string => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN')

/** ₹ in the short Indian form for cards and axes: ₹4.2 L, ₹1.3 Cr, ₹850. */
export function inrShort(n: number): string {
  const v = Number(n) || 0
  const a = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(a >= 1e8 ? 1 : 2).replace(/\.?0+$/, '')} Cr`
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2).replace(/\.?0+$/, '')} L`
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(1).replace(/\.0$/, '')} K`
  return `${sign}₹${Math.round(a)}`
}

/** Plain count with Indian grouping. */
export const count = (n: number): string => Math.round(Number(n) || 0).toLocaleString('en-IN')

/** Quantities keep up to 2 decimals. */
export const qty = (n: number): string => (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })

/** Change versus the previous period: null when there is nothing to compare with. */
export function change(now: number, before: number): { pct: number; up: boolean } | null {
  if (!(before > 0)) return null
  const pct = ((now - before) / before) * 100
  return { pct, up: pct >= 0 }
}

/** The greeting for the India-time hour. */
export function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(now))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export type PeriodKey = '7' | '30' | '90' | 'month'
export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: '7', label: '7 days' },
  { key: '30', label: '30 days' },
  { key: '90', label: '90 days' },
  { key: 'month', label: 'This month' },
]

/** From / To (YYYY-MM-DD, India time) for a period button. */
export function periodRange(key: PeriodKey): { from: string; to: string } {
  const ist = new Date(Date.now() + 5.5 * 3600e3)
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const to = iso(ist)
  if (key === 'month') return { from: to.slice(0, 8) + '01', to }
  const from = new Date(ist.getTime() - (Number(key) - 1) * 86400e3)
  return { from: iso(from), to }
}

/** Short day label for a chart axis: 3 Dec. */
export function dayLabel(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z')
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`
}
