/** The dashboard before the `home_dashboard()` database function exists: the figures the older dashboards already
 *  return (and the task counts from the tasks table), with no series, so the cards work and the charts wait for the update. */

import { supabase } from './supabase'
import type { DashData, DashTasks } from './dash'

interface OldSales {
  leads?: { pending: number; overdue_follow_up: number; new: number }
  confirmations?: { pending: number; older_than_7_days: number; by_stage: Record<string, number> }
  dispatch?: { pending: number; overdue: number; balance_qty: number }
  revenue?: { this_month: number; last_month: number; invoices: number }
}
interface OldBilling {
  dispatch_today?: { dispatched_entries: number; dispatched_qty: number }
  commission_pending?: { pending: number; amount: number; older_than_7_days: number }
}
interface OldCollection {
  outstanding: { orders: number; amount: number; overdue_amount: number }
  today: { receipts: number; receipts_amount: number }
  cheques_pending: { count: number; amount: number; oldest_days: number; older_than_3_days: number }
  aging: { label: string; orders: number; amount: number }[]
}

const ok = <T,>(r: PromiseSettledResult<{ data: unknown; error: unknown }>): T | null =>
  r.status === 'fulfilled' && !r.value.error ? (r.value.data as T) : null

export async function loadFallback(canAllTasks: boolean, userId: string | undefined): Promise<DashData> {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)
  const [s, b, c, t] = await Promise.allSettled([
    supabase.rpc('sales_followup_dashboard'),
    supabase.rpc('billing_dispatch_dashboard'),
    supabase.rpc('collection_dashboard'),
    supabase.from('tasks').select('id,task_no,title,task_type,status,due_date,assigned_to').limit(3000),
  ])
  const sales = ok<OldSales>(s)
  const billing = ok<OldBilling>(b)
  const col = ok<OldCollection>(c)
  const rows = ok<{ id: string; task_no: string; title: string; task_type: string; status: string; due_date: string; assigned_to: string | null }[]>(t)

  const out: DashData = { as_of: today, from: today, to: today, previous_from: today, previous_to: today, days: 1, funnel: [], limited: true }
  if (sales?.revenue) out.revenue = { period: sales.revenue.this_month, previous: sales.revenue.last_month, invoices: sales.revenue.invoices, by_month: [] }
  if (col) {
    out.collection = {
      outstanding: col.outstanding.amount, overdue: col.outstanding.overdue_amount, orders: col.outstanding.orders, aging: col.aging, top_buyers: [],
      receipts_today: col.today.receipts_amount, receipts_period: col.today.receipts_amount, receipts_previous: 0, receipts_count: col.today.receipts,
      receipts_by_day: [], cheques: col.cheques_pending,
    }
  }
  if (sales?.dispatch || billing) {
    out.dispatch = {
      pending: sales?.dispatch?.pending ?? 0, overdue: sales?.dispatch?.overdue ?? 0, balance_qty: sales?.dispatch?.balance_qty ?? 0,
      dispatched_period: billing?.dispatch_today?.dispatched_qty ?? 0, dispatched_previous: 0, entries_period: billing?.dispatch_today?.dispatched_entries ?? 0,
      dispatched_today: billing?.dispatch_today?.dispatched_qty ?? 0, by_day: [],
      commission_pending: { count: billing?.commission_pending?.pending ?? 0, amount: billing?.commission_pending?.amount ?? 0, older_than_7_days: billing?.commission_pending?.older_than_7_days ?? 0 },
    }
  }
  if (sales?.leads) out.leads = { ...sales.leads, created_period: 0, created_previous: 0 }
  if (sales?.confirmations) {
    out.deals = { open: sales.confirmations.pending, by_status: sales.confirmations.by_stage, created_period: 0, created_previous: 0,
      confirmations_pending: sales.confirmations.pending, confirmations_older_7_days: sales.confirmations.older_than_7_days }
  }
  if (rows) {
    const open = rows.filter((r) => ['todo', 'in_progress', 'blocked'].includes(r.status))
    const types = [...new Set(rows.map((r) => r.task_type))].sort()
    const tasks: DashTasks = {
      scope: canAllTasks ? 'all' : 'own',
      open: open.length,
      overdue: open.filter((r) => r.due_date < today).length,
      due_today: open.filter((r) => r.due_date === today).length,
      done_period: 0,
      by_type: types.map((ty) => {
        const g = rows.filter((r) => r.task_type === ty)
        const n = (st: string) => g.filter((r) => r.status === st).length
        return { type: ty, todo: n('todo'), in_progress: n('in_progress'), blocked: n('blocked'), done: n('done'), overdue: g.filter((r) => ['todo', 'in_progress', 'blocked'].includes(r.status) && r.due_date < today).length }
      }),
      mine: open.filter((r) => r.assigned_to === userId).sort((a, z) => a.due_date.localeCompare(z.due_date)).slice(0, 6)
        .map((r) => ({ id: r.id, task_no: r.task_no, title: r.title, task_type: r.task_type, status: r.status, due_date: r.due_date, overdue: r.due_date < today })),
      recent: [],
    }
    out.tasks = tasks
  }
  return out
}
