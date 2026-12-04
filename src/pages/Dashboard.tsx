/** The landing dashboard: what needs attention, the numbers that matter with their trends, and the way into every list.
 *
 *  One database call (`home_dashboard`) returns only the blocks the signed-in person may see, so the page is simply a layout of
 *  whatever came back. If the database function has not been added yet, the cards fall back to the older dashboards' figures
 *  (no charts) and say so. Animation: numbers count up and charts draw in when a card first scrolls into view; everything stops
 *  with the toggle in the header or the system's "reduce motion" setting. */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { Loading } from '../components/Loading'
import { errMessage } from '../lib/party'
import { formatDate, formatDateTime } from '../lib/format'
import { TASK_BOARDS, boardForType } from '../lib/taskBoards'
import {
  PERIODS, change, count, dayLabel, greeting, inrShort, periodRange, qty,
  type DashData, type PeriodKey,
} from '../lib/dash'
import { loadFallback } from '../lib/dashFallback'
import { Icon3D, type IconName, type IconTone } from '../components/dash/Icon3D'
import { useCountUp, useInView, useMotion } from '../components/dash/hooks'
import { AreaChart, BarChart, Donut, Funnel, HBars, Sparkline, StackedBars, type StackRow } from '../components/dash/charts'
import '../styles/dashboard.css'

const FUNNEL_ORDER = ['leads', 'deals', 'confirmations', 'dispatch', 'invoices', 'receipts']
const TASK_VIEW = (type: string) => TASK_BOARDS.find((b) => b.taskType === type || (type === 'delivery_note' && b.taskType === 'mill_invoice_delivery'))?.key ?? 'visits'
const taskHref = (type: string, id?: string) => `/tasks?view=${TASK_VIEW(type)}${id ? `&task=${id}` : ''}`

const KIND_VERB: Record<string, string> = { created: 'created', status: 'changed status', payment: 'recorded a payment on', proof: 'added proof to', assigned: 'assigned' }

/** True when the database has not got `home_dashboard()` yet. */
const functionMissing = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST202' || e.code === '42883' || /could not find the function|schema cache/i.test(e.message ?? '')

/* ----------------------------------------------------------------- small pieces */

function Delta({ now, before, label }: { now: number; before: number; label?: string }) {
  const c = change(now, before)
  if (!c) return <span className="muted small">{label ?? 'nothing to compare with yet'}</span>
  return (
    <span className={`delta ${c.up ? 'up' : 'down'}`}>
      {c.up ? '▲' : '▼'} {Math.abs(c.pct).toFixed(0)}%<span className="muted"> vs previous</span>
    </span>
  )
}

function KpiCard({
  i, icon, tone, title, value, format, sub, to, spark, sparkColor, motion,
}: {
  i: number; icon: IconName; tone: IconTone; title: string; value: number; format: (n: number) => string
  sub: ReactNode; to: string; spark?: number[]; sparkColor?: string; motion: boolean
}) {
  const [ref, seen] = useInView<HTMLAnchorElement>()
  const shown = useCountUp(value, motion && seen)
  return (
    <Link ref={ref} to={to} className={`dash-card kpi${seen ? ' seen' : ''}`} style={{ '--i': i } as CSSProperties}>
      <span className="kpi-top">
        <Icon3D name={icon} tone={tone} size={46} float={motion} />
        <span className="kpi-title">{title}</span>
      </span>
      <span className="kpi-value">{format(shown)}</span>
      <span className="kpi-sub">{sub}</span>
      {spark && spark.length > 1 && <span className="kpi-spark"><Sparkline values={spark} color={sparkColor} /></span>}
      <span className="kpi-go" aria-hidden="true">→</span>
    </Link>
  )
}

function Panel({ i, title, sub, to, link, wide, children }: { i: number; title: string; sub?: ReactNode; to?: string; link?: string; wide?: boolean; children: ReactNode }) {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} className={`dash-card panel${wide ? ' wide' : ''}${seen ? ' seen' : ''}`} style={{ '--i': i } as CSSProperties}>
      <header className="panel-head">
        <div>
          <h2>{title}</h2>
          {sub && <p className="muted small">{sub}</p>}
        </div>
        {to && <Link to={to} className="small">{link ?? 'Open'} →</Link>}
      </header>
      {children}
    </section>
  )
}

/* ----------------------------------------------------------------- the page */

export default function Dashboard() {
  const { me, can } = useAuth()
  const [period, setPeriod] = useState<PeriodKey>('30')
  const [d, setD] = useState<DashData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [updated, setUpdated] = useState<Date | null>(null)
  const [motion, setMotion] = useMotion()
  const last = useRef(0)

  const load = useCallback(async () => {
    setBusy(true)
    const { from, to } = periodRange(period)
    const r = await supabase.rpc('home_dashboard', { p_from: from, p_to: to })
    if (!r.error) {
      setError(null)
      setD(r.data as DashData)
    } else if (functionMissing(r.error)) {
      setError(null)
      setD(await loadFallback(can('task.read') || can('task.manage'), me?.id))
    } else {
      setError(errMessage(r.error, 'Could not load the dashboard'))
    }
    setUpdated(new Date())
    last.current = Date.now()
    setBusy(false)
  }, [period, can, me?.id])

  useEffect(() => { void load() }, [load])
  // a fresh look when the tab comes back, at most once a minute
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 60000) void load() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [load])

  const view = useMemo(() => {
    if (!d) return null
    const R = d.revenue, C = d.collection, D = d.dispatch, L = d.leads, P = d.deals, T = d.tasks
    // the things that need someone today
    const attention: { key: string; icon: IconName; tone: IconTone; n: string; label: string; to: string }[] = []
    if (T && T.overdue > 0) {
      const worst = [...T.by_type].sort((a, z) => z.overdue - a.overdue)[0]
      attention.push({ key: 'tasks', icon: 'alert', tone: 'red', n: count(T.overdue), label: T.overdue === 1 ? 'overdue task' : 'overdue tasks', to: taskHref(worst?.type ?? 'monthly_visit') })
    }
    if (C && C.cheques.count > 0) attention.push({ key: 'chq', icon: 'cheque', tone: C.cheques.older_than_3_days > 0 ? 'red' : 'amber', n: count(C.cheques.count), label: `cheque${C.cheques.count === 1 ? '' : 's'} to deposit (${inrShort(C.cheques.amount)})`, to: '/tasks?view=cheques' })
    if (C && C.overdue > 0) attention.push({ key: 'due', icon: 'collection', tone: 'red', n: inrShort(C.overdue), label: 'collection overdue', to: '/collection-dashboard' })
    if (D && (can('commission.read') || can('commission.manage')) && D.commission_pending.count > 0) attention.push({ key: 'bill', icon: 'billing', tone: D.commission_pending.older_than_7_days > 0 ? 'red' : 'purple', n: count(D.commission_pending.count), label: `commission bill${D.commission_pending.count === 1 ? '' : 's'} to raise (${inrShort(D.commission_pending.amount)})`, to: '/pending-commission-bills' })
    if (D && D.overdue > 0) attention.push({ key: 'disp', icon: 'dispatch', tone: 'amber', n: count(D.overdue), label: `dispatch${D.overdue === 1 ? '' : 'es'} past the date`, to: '/pending-dispatches' })
    if (P && P.confirmations_older_7_days > 0) attention.push({ key: 'conf', icon: 'confirm', tone: 'amber', n: count(P.confirmations_older_7_days), label: 'deals waiting over 7 days for a confirmation', to: '/deals' })
    if (L && L.overdue_follow_up > 0) attention.push({ key: 'lead', icon: 'leads', tone: 'amber', n: count(L.overdue_follow_up), label: `lead follow-up${L.overdue_follow_up === 1 ? '' : 's'} overdue`, to: '/leads' })
    const funnel = FUNNEL_ORDER.map((k) => d.funnel.find((f) => f.key === k)).filter((x): x is { key: string; label: string; count: number } => !!x)
    const stack: StackRow[] = (T?.by_type ?? []).map((r) => ({
      label: boardForType(r.type)?.title ?? r.type,
      href: undefined,
      parts: [
        { key: 'overdue', label: 'Overdue', value: r.overdue, color: 'var(--crit)' },
        { key: 'todo', label: 'To do', value: Math.max(r.todo + r.blocked - r.overdue, 0), color: 'var(--c3)' },
        { key: 'prog', label: 'In progress', value: r.in_progress, color: 'var(--c1)' },
        { key: 'done', label: 'Done', value: r.done, color: 'var(--good)' },
      ],
    }))
    return { R, C, D, L, P, T, attention, funnel, stack }
  }, [d])

  if (!d && !error) return <Loading label="Loading your dashboard" />
  if (!d) return <div className="alert" role="alert">{error}</div>
  const { R, C, D, L, P, T, attention, funnel, stack } = view!
  const limited = !!d.limited
  const none = !R && !C && !D && !L && !P && !T
  const first = (me?.name ?? '').split(' ')[0]
  let k = 0

  return (
    <div className={`dash${motion ? '' : ' dash-still'}`}>
      <header className="dash-head">
        <div>
          <h1>{greeting()}{first ? `, ${first}` : ''}</h1>
          <p className="muted">
            {formatDate(d.as_of)}
            {!limited && <> · {formatDate(d.from)} to {formatDate(d.to)}</>}
            {updated && <> · updated {updated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })}</>}
          </p>
        </div>
        <div className="dash-tools">
          {!limited && (
            <div className="dash-tabs" role="tablist" aria-label="Period">
              {PERIODS.map((p) => (
                <button key={p.key} type="button" role="tab" aria-selected={period === p.key} className={period === p.key ? 'on' : ''} onClick={() => setPeriod(p.key)}>{p.label}</button>
              ))}
            </div>
          )}
          <button type="button" className="btn ghost sm" onClick={() => void load()} disabled={busy} aria-label="Refresh the dashboard">{busy ? '…' : '↻ Refresh'}</button>
          <label className="dash-toggle" title="Turn the animations off or on">
            <input type="checkbox" checked={motion} onChange={(e) => setMotion(e.target.checked)} /> Animations
          </label>
        </div>
      </header>

      {error && <div className="alert" role="alert">{error}</div>}
      {limited && (
        <div className="notice">
          Showing the figures of the older dashboards. The trend graphs and the period switch appear after the dashboard update (<code>20261203100000_home_dashboard.sql</code>) is applied to the database.
        </div>
      )}

      {none && (
        <div className="card pad dash-empty">
          <Icon3D name="people" tone="blue" size={56} />
          <div>
            <h2>Nothing to show yet</h2>
            <p className="muted">Your account has no dashboard figures set up. Ask an administrator for the permissions you need.</p>
          </div>
        </div>
      )}

      {!none && (
        <section className="attn" aria-label="Needs your attention">
          {attention.length === 0 ? (
            <div className="attn-item clear dash-card seen"><Icon3D name="confirm" tone="green" size={44} /><span><strong>All clear</strong><br /><span className="muted small">Nothing overdue or waiting today.</span></span></div>
          ) : (
            attention.map((a, i) => (
              <Link key={a.key} to={a.to} className={`attn-item dash-card seen tone-${a.tone}`} style={{ '--i': i } as CSSProperties}>
                <Icon3D name={a.icon} tone={a.tone} size={44} float={motion} />
                <span><strong className="attn-n">{a.n}</strong><br /><span className="small">{a.label}</span></span>
              </Link>
            ))
          )}
        </section>
      )}

      {/* the numbers */}
      <div className="kpis">
        {R && (
          <KpiCard i={k++} icon="revenue" tone="green" title={limited ? 'Revenue this month' : 'Revenue (commission invoiced)'} value={R.period} format={inrShort} motion={motion}
            to="/commission-invoices" spark={R.by_month.map((m) => m.amount)} sparkColor="var(--good)"
            sub={<><Delta now={R.period} before={R.previous} label="no earlier figure" /> · {count(R.invoices)} invoice{R.invoices === 1 ? '' : 's'}</>} />
        )}
        {C && (
          <KpiCard i={k++} icon="collection" tone="amber" title="Outstanding collection" value={C.outstanding} format={inrShort} motion={motion} to="/collection-dashboard"
            sub={C.overdue > 0 ? <span className="delta down">{inrShort(C.overdue)} overdue</span> : <span className="delta up">nothing overdue</span>} />
        )}
        {C && (
          <KpiCard i={k++} icon="revenue" tone="teal" title={limited ? 'Receipts today' : 'Receipts'} value={C.receipts_period} format={inrShort} motion={motion} to="/collection-activity"
            spark={C.receipts_by_day.map((x) => x.amount)} sparkColor="var(--c2)"
            sub={limited ? <span className="muted small">{count(C.receipts_count)} recorded today</span> : <><Delta now={C.receipts_period} before={C.receipts_previous} label="no earlier receipts" /> · {inrShort(C.receipts_today)} today</>} />
        )}
        {D && (
          <KpiCard i={k++} icon="dispatch" tone="blue" title={limited ? 'Dispatched today' : 'Dispatched'} value={D.dispatched_period} format={qty} motion={motion} to="/orders"
            spark={D.by_day.map((x) => x.qty)} sparkColor="var(--c1)"
            sub={<>{limited ? '' : <><Delta now={D.dispatched_period} before={D.dispatched_previous} label="no earlier dispatch" /> · </>}{count(D.pending)} item{D.pending === 1 ? '' : 's'} pending{D.overdue > 0 && <span className="delta down"> ({D.overdue} late)</span>}</>} />
        )}
        {(P || L) && (
          <KpiCard i={k++} icon="deals" tone="purple" title={P ? 'Open deals' : 'Leads to follow up'} value={P ? P.open : (L?.pending ?? 0)} format={count} motion={motion} to={P ? '/deals' : '/leads'}
            sub={<>{L ? `${count(L.pending)} lead${L.pending === 1 ? '' : 's'} pending` : ''}{P && L ? ' · ' : ''}{P ? `${count(P.confirmations_pending)} awaiting confirmation` : ''}</>} />
        )}
        {T && (
          <KpiCard i={k++} icon="tasks" tone="blue" title={T.scope === 'own' ? 'My open tasks' : 'Open tasks'} value={T.open} format={count} motion={motion} to={taskHref(T.by_type[0]?.type ?? 'monthly_visit')}
            sub={<>{T.overdue > 0 ? <span className="delta down">{count(T.overdue)} overdue</span> : <span className="delta up">none overdue</span>} · {count(T.due_today)} due today</>} />
        )}
        {C && (
          <KpiCard i={k++} icon="cheque" tone="pink" title="Cheques to deposit" value={C.cheques.count} format={count} motion={motion} to="/tasks?view=cheques"
            sub={<>{inrShort(C.cheques.amount)}{C.cheques.count > 0 && <> · oldest {C.cheques.oldest_days} day{C.cheques.oldest_days === 1 ? '' : 's'}</>}</>} />
        )}
        {D && (can('commission.read') || can('commission.manage')) && (
          <KpiCard i={k++} icon="billing" tone="purple" title="Commission bills to raise" value={D.commission_pending.count} format={count} motion={motion} to="/pending-commission-bills"
            sub={<>{inrShort(D.commission_pending.amount)}{D.commission_pending.older_than_7_days > 0 && <span className="delta down"> · {D.commission_pending.older_than_7_days} over 7 days</span>}</>} />
        )}
      </div>

      {/* the graphs */}
      {!limited && (
        <div className="charts">
          {R && (
            <Panel i={k++} title="Revenue, last 6 months" sub="Commission invoiced; cancelled invoices left out" to="/commission-invoices" link="Invoices" wide>
              <AreaChart wide title="Commission invoiced by month" format={inrShort} color="var(--good)"
                data={R.by_month.map((m) => ({ label: m.label, value: m.amount, hint: `${m.invoices} invoice${m.invoices === 1 ? '' : 's'}` }))} />
            </Panel>
          )}
          {C && (
            <Panel i={k++} title="Collection aging" sub={`${inrShort(C.outstanding)} outstanding on ${count(C.orders)} orders`} to="/collection-dashboard" link="Collection">
              <BarChart title="Outstanding by days overdue" format={inrShort} tones={['var(--good)', 'var(--c3)', 'var(--warn)', 'var(--crit)', '#7a1f12']}
                data={C.aging.map((a) => ({ label: a.label.replace(' days', 'd').replace('Not yet due', 'Not due'), value: a.amount, hint: `${a.orders} order${a.orders === 1 ? '' : 's'}` }))} />
            </Panel>
          )}
          {D && (
            <Panel i={k++} title="Dispatched, last 14 days" sub="Quantity sent per day" to="/orders" link="Dispatch and Billing">
              <BarChart title="Quantity dispatched per day" format={qty} color="var(--c1)" showEvery={2}
                data={D.by_day.map((x) => ({ label: dayLabel(x.date), value: x.qty, hint: `${x.entries} entr${x.entries === 1 ? 'y' : 'ies'}` }))} />
            </Panel>
          )}
          {C && (
            <Panel i={k++} title="Receipts, last 14 days" sub="Buyer receipts recorded per day" to="/collection-activity" link="Activity">
              <BarChart title="Receipts per day" format={inrShort} color="var(--c2)" showEvery={2}
                data={C.receipts_by_day.map((x) => ({ label: dayLabel(x.date), value: x.amount }))} />
            </Panel>
          )}
          {funnel.length > 1 && (
            <Panel i={k++} title="From enquiry to cash" sub={`In this period (${formatDate(d.from)} to ${formatDate(d.to)})`}>
              <Funnel steps={funnel} />
            </Panel>
          )}
          {T && (
            <Panel i={k++} title="Tasks by board" sub={T.scope === 'own' ? 'Your tasks' : 'All tasks'} to={taskHref(T.by_type[0]?.type ?? 'monthly_visit')} link="Tasks">
              <div className="tasks-split">
                <Donut centre={count(T.open)} sub="open"
                  slices={[{ label: 'Overdue', value: T.overdue, color: 'var(--crit)' }, { label: 'Due today', value: T.due_today, color: 'var(--c3)' }, { label: 'On track', value: Math.max(T.open - T.overdue - T.due_today, 0), color: 'var(--good)' }]} />
                <div className="tasks-bars">
                  <StackedBars title="Tasks by board and status" rows={stack} />
                  <p className="legend small muted"><i style={{ background: 'var(--crit)' }} />Overdue <i style={{ background: 'var(--c3)' }} />To do <i style={{ background: 'var(--c1)' }} />In progress <i style={{ background: 'var(--good)' }} />Done</p>
                </div>
              </div>
            </Panel>
          )}
          {C && C.top_buyers.length > 0 && (
            <Panel i={k++} title="Highest outstanding" sub="Top buyers by amount still to collect" to="/collection-dashboard" link="Collection">
              <HBars rows={C.top_buyers.map((b) => ({ label: b.name ?? 'Unknown buyer', value: b.amount }))} format={inrShort} />
            </Panel>
          )}
        </div>
      )}

      {/* the lists */}
      {T && (T.mine.length > 0 || T.recent.length > 0) && (
        <div className="charts">
          {T.mine.length > 0 && (
            <Panel i={k++} title="My work" sub="Your open tasks, soonest first" to="/tasks/my" link="Field view">
              <ul className="work">
                {T.mine.map((t) => (
                  <li key={t.id}>
                    <Link to={taskHref(t.task_type, t.id)}>
                      <span className="work-title">{t.title}</span>
                      <span className={`chip ${t.overdue ? 'bad' : ''}`}>{t.overdue ? 'Overdue · ' : 'Due '}{formatDate(t.due_date)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {T.recent.length > 0 && (
            <Panel i={k++} title="Recent activity" sub="Latest changes on tasks">
              <ul className="activity">
                {T.recent.map((e, i) => (
                  <li key={`${e.task_id}-${e.at}-${i}`}>
                    <span className="act-dot" aria-hidden="true" />
                    <span><strong>{e.by ?? 'The system'}</strong> {KIND_VERB[e.kind] ?? e.kind} <Link to={`/tasks?task=${e.task_id}`}>{e.title}</Link><br /><span className="muted small">{formatDateTime(e.at)}</span></span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}

      <p className="muted small dash-foot">
        Amounts are in Indian rupees (L = lakh, Cr = crore). Details of each figure are on its own page: <Link to="/sales-dashboard">Sales follow-up</Link> · <Link to="/billing-dashboard">Billing &amp; dispatch</Link> · <Link to="/collection-dashboard">Collection</Link>.
      </p>
    </div>
  )
}
