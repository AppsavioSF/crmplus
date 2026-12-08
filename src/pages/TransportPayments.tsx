/** Transport Payments: payments received from buyers against Transport
 *  Invoices, Pharma ERP style. Invoices stay on the Transport Invoice page;
 *  payments are recorded here and split over the buyer's pending invoices;
 *  the Statement of Accounts shows both together.
 *
 *  Tabs: Payments (the register, "+ New payment", cancel with a reason) and
 *  Statement of Accounts (a buyer's ledger, PDF and Excel). */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { jsPDF } from 'jspdf'
import { useAuth } from '../auth/AuthProvider'
import { Drawer } from '../components/Drawer'
import { Loading } from '../components/Loading'
import { FieldInput } from '../components/mondayForm'
import type { Column } from '../components/MondayBoard'
import { loadBoard } from '../lib/boards'
import {
  MODES,
  buildStatement,
  cancelPayment,
  invoiceDues,
  readBuyers,
  readPayments,
  savePayment,
  type Buyer,
  type InvoiceDue,
  type Mode,
  type Payment,
  type Statement,
} from '../lib/transportPayments'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const inr = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—')
const dmy = (iso: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : iso || '—')
/** a buyer picker, as the app's other link pickers */
const BUYER_COL: Column = { id: 'buyer', title: 'Buyer', type: 'board_relation' }

interface Loaded {
  payments: Payment[]
  buyers: Buyer[]
  dues: InvoiceDue[]
}

export default function TransportPayments() {
  const { canAny, can } = useAuth()
  const allowed = canAny('order.read', 'order.manage')
  const canManage = can('order.manage')
  const [data, setData] = useState<Loaded | null>(null)
  const [notSetUp, setNotSetUp] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'payments' | 'statement'>('payments')
  const [formOpen, setFormOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    setLoading(true)
    try {
      const [payments, buyers, ti] = await Promise.all([readPayments(), readBuyers(), loadBoard('transport_invoice')])
      if (!payments) {
        setNotSetUp(true)
        setData({ payments: [], buyers, dues: [] })
        return
      }
      setNotSetUp(false)
      setData({ payments, buyers, dues: await invoiceDues(ti, payments, buyers) })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load payments')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (allowed) void load()
  }, [load, allowed])

  if (!allowed) {
    return (
      <div className="card pad narrow-card">
        <h2 className="card-title">Not available to your account</h2>
        <p className="muted">This screen needs an order permission. An administrator can grant it under Users.</p>
      </div>
    )
  }

  return (
    <div className="ttd-page">
      <header className="page-head">
        <div>
          <h1>Transport Payments</h1>
          <p className="page-sub">Payments received against transport invoices, and each buyer's statement of accounts.</p>
        </div>
        {canManage && !notSetUp && (
          <button className="btn primary" type="button" onClick={() => setFormOpen(true)} disabled={!data}>
            + New payment
          </button>
        )}
      </header>

      <nav className="mb-tabs" aria-label="Views">
        <button type="button" className={tab === 'payments' ? 'mb-tab on' : 'mb-tab'} aria-current={tab === 'payments'} onClick={() => setTab('payments')}>Payments</button>
        <button type="button" className={tab === 'statement' ? 'mb-tab on' : 'mb-tab'} aria-current={tab === 'statement'} onClick={() => setTab('statement')}>Statement of Accounts</button>
      </nav>

      {error && (
        <div className="alert">
          <span>{error}</span>
          <button className="btn ghost sm" type="button" onClick={() => void load()}>Try again</button>
        </div>
      )}
      {notSetUp && <div className="notice">The payments tables are not set up in the database yet (migration 20261203100000_transport_payments).</div>}
      {notice && (
        <div className="notice tp-notice">
          <span>{notice}</span>
          <button className="btn ghost sm" type="button" onClick={() => setNotice(null)}>Close</button>
        </div>
      )}

      {!data && !error ? (
        <Loading label="Loading" />
      ) : data && tab === 'payments' ? (
        <PaymentsTable data={data} canManage={canManage} loading={loading} reload={load} onNotice={setNotice} />
      ) : data ? (
        <StatementView data={data} />
      ) : null}

      {formOpen && data && (
        <PaymentForm
          data={data}
          onClose={() => setFormOpen(false)}
          onSaved={(no) => {
            setFormOpen(false)
            setNotice(`Payment ${no} saved.`)
            void load()
          }}
        />
      )}
    </div>
  )
}

/* ---- the register ---- */

function PaymentsTable({ data, canManage, loading, reload, onNotice }: { data: Loaded; canManage: boolean; loading: boolean; reload: () => Promise<void>; onNotice: (s: string) => void }) {
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const buyerName = useMemo(() => new Map(data.buyers.map((b) => [b.id, b.name])), [data.buyers])
  const invName = useMemo(() => new Map(data.dues.map((d) => [d.id, d.name])), [data.dues])
  const term = search.trim().toLowerCase()
  const rows = data.payments.filter((p) =>
    !term ||
    [p.receipt_no, buyerName.get(p.buyer_id) ?? '', p.mode, p.doc_no ?? '', p.remarks ?? '', ...p.allocations.map((a) => invName.get(a.invoice_item_id) ?? '')]
      .some((t) => t.toLowerCase().includes(term)),
  )

  async function cancel(p: Payment) {
    const reason = window.prompt(`Cancel payment ${p.receipt_no}? It will no longer count as paid.\n\nReason:`)
    if (reason === null) return
    if (!reason.trim()) {
      window.alert('A reason is needed to cancel a payment.')
      return
    }
    setBusy(p.id)
    try {
      await cancelPayment(p.id, reason)
      onNotice(`Payment ${p.receipt_no} cancelled.`)
      await reload()
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not cancel the payment.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="ttd-tools">
        <input className="toolbar-search" type="search" placeholder="Search payments" aria-label="Search payments" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="small muted">{rows.length} of {data.payments.length} payments</span>
        <button className="btn ghost sm" type="button" onClick={() => void reload()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Receipt No.</th>
              <th>Date</th>
              <th>Buyer</th>
              <th>Mode</th>
              <th className="num">Amount</th>
              <th>Doc No.</th>
              <th>Applied to</th>
              <th>Status</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="empty" colSpan={canManage ? 9 : 8}>No payments yet.</td></tr>
            ) : (
              rows.map((p) => {
                const applied = p.allocations.reduce((s, a) => s + a.amount, 0)
                const left = Math.round((p.amount - applied) * 100) / 100
                return (
                  <tr key={p.id} className={p.status === 'cancelled' ? 'tp-cancelled' : undefined}>
                    <td className="ttd-cell"><strong>{p.receipt_no}</strong></td>
                    <td className="ttd-cell">{dmy(p.payment_date)}</td>
                    <td className="ttd-cell">{buyerName.get(p.buyer_id) ?? '—'}</td>
                    <td className="ttd-cell">{p.mode}</td>
                    <td className="ttd-cell num">{inr(p.amount)}</td>
                    <td className="ttd-cell">
                      {p.doc_no || '—'}
                      {p.mode === 'Cheque' && (p.bank || p.cheque_date) && <span className="small muted"> · {[p.bank, p.cheque_date ? dmy(p.cheque_date) : ''].filter(Boolean).join(' · ')}</span>}
                    </td>
                    <td className="ttd-cell">
                      {p.allocations.map((a) => `${invName.get(a.invoice_item_id) ?? a.invoice_item_id} (${inr(a.amount)})`).join(', ') || '—'}
                      {left > 0 && <span className="small muted"> · {inr(left)} on account</span>}
                    </td>
                    <td className="ttd-cell">
                      {p.status === 'cancelled' ? <span className="chip bad" title={p.cancel_reason ?? ''}>Cancelled</span> : <span className="chip good">Active</span>}
                    </td>
                    {canManage && (
                      <td className="ttd-cell">
                        {p.status === 'active' && (
                          <button className="btn ghost sm" type="button" disabled={busy === p.id} onClick={() => void cancel(p)}>
                            {busy === p.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

/* ---- + New payment ---- */

function PaymentForm({ data, onClose, onSaved }: { data: Loaded; onClose: () => void; onSaved: (receiptNo: string) => void }) {
  const [buyerId, setBuyerId] = useState('')
  const [date, setDate] = useState(today())
  const [mode, setMode] = useState<Mode | ''>('')
  const [amount, setAmount] = useState('')
  const [docNo, setDocNo] = useState('')
  const [bank, setBank] = useState('')
  const [chequeDate, setChequeDate] = useState('')
  const [remarks, setRemarks] = useState('')
  const [apply, setApply] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // only buyers with transport invoices
  const buyers = useMemo(() => {
    const ids = new Set(data.dues.map((d) => d.buyerId).filter(Boolean))
    return data.buyers.filter((b) => ids.has(b.id))
  }, [data])
  const open = useMemo(
    () => data.dues.filter((d) => d.buyerId === buyerId && Number.isFinite(d.pending) && d.pending > 0).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)),
    [data.dues, buyerId],
  )
  const amt = parseFloat(amount)

  /** The amount over the buyer's invoices, oldest first. */
  function oldestFirst(total: number) {
    let left = Number.isFinite(total) ? total : 0
    const next: Record<string, string> = {}
    for (const d of open) {
      const put = Math.min(left, d.pending)
      next[d.id] = put > 0 ? String(Math.round(put * 100) / 100) : ''
      left -= put
    }
    setApply(next)
  }

  const applied = Math.round(open.reduce((s, d) => s + (parseFloat(apply[d.id] ?? '') || 0), 0) * 100) / 100
  const onAccount = Number.isFinite(amt) ? Math.round((amt - applied) * 100) / 100 : 0

  async function save() {
    setError(null)
    if (!buyerId) return setError('Choose a buyer.')
    if (!mode) return setError('Choose a mode of payment.')
    if (!Number.isFinite(amt) || amt <= 0) return setError('Enter an amount above 0.')
    if (mode === 'Cheque' && !docNo.trim()) return setError('Enter the cheque number.')
    for (const d of open) {
      const v = parseFloat(apply[d.id] ?? '')
      if (Number.isFinite(v) && v < 0) return setError(`The amount for ${d.name} cannot be negative.`)
      if (Number.isFinite(v) && v > d.pending + 0.004) return setError(`${d.name} has only ${inr(d.pending)} pending.`)
    }
    if (applied > amt + 0.004) return setError(`The amounts applied (${inr(applied)}) are more than the payment (${inr(amt)}).`)
    setBusy(true)
    try {
      const no = await savePayment({
        payment_date: date || today(),
        buyer_id: buyerId,
        mode,
        amount: amt,
        doc_no: docNo,
        bank: mode === 'Cheque' ? bank : '',
        cheque_date: mode === 'Cheque' ? chequeDate : '',
        remarks,
        allocations: open.map((d) => ({ invoice: d.id, amount: parseFloat(apply[d.id] ?? '') || 0 })).filter((a) => a.amount > 0),
      })
      onSaved(no)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the payment')
      setBusy(false)
    }
  }

  const docLabel = mode === 'Cheque' ? 'Cheque No.' : mode === 'RTGS' || mode === 'NEFT' || mode === 'UPI' ? 'UTR / Reference No.' : 'Receipt No.'

  return (
    <div className="ttd-modal">
      <Drawer title="New Transport Payment" onClose={onClose}>
        {error && <div className="alert"><span>{error}</span></div>}
        <section className="ttd-acc">
          <div className="ttd-grid ttd-acc-body">
            <div className="field ttd-field">
              <label htmlFor="tp-buyer">Buyer</label>
              <FieldInput
                id="tp-buyer"
                fieldKey="Buyer"
                col={BUYER_COL}
                value={{ id: buyerId }}
                options={buyers}
                onChange={(v) => {
                  setBuyerId(v.id ?? '')
                  setApply({})
                }}
              />
              <p className="field-hint">Buyers with transport invoices</p>
            </div>
            <div className="field ttd-field">
              <label htmlFor="tp-date">Date</label>
              <input id="tp-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field ttd-field">
              <label htmlFor="tp-mode">Mode of Payment</label>
              <select id="tp-mode" className={mode ? 'ttd-status on' : 'ttd-status'} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                <option value="">-- Select Mode --</option>
                {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div className="field ttd-field">
              <label htmlFor="tp-amount">Amount</label>
              <input
                id="tp-amount"
                type="number"
                step="any"
                min="0"
                placeholder="Enter Amount"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value)
                  oldestFirst(parseFloat(e.target.value))
                }}
              />
            </div>
            <div className="field ttd-field">
              <label htmlFor="tp-doc">{docLabel}</label>
              <input id="tp-doc" placeholder={`Enter ${docLabel}`} value={docNo} onChange={(e) => setDocNo(e.target.value)} />
            </div>
            {mode === 'Cheque' && (
              <>
                <div className="field ttd-field">
                  <label htmlFor="tp-bank">Bank</label>
                  <input id="tp-bank" placeholder="Enter Bank" value={bank} onChange={(e) => setBank(e.target.value)} />
                </div>
                <div className="field ttd-field">
                  <label htmlFor="tp-cdate">Cheque Date</label>
                  <input id="tp-cdate" type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} />
                </div>
              </>
            )}
            <div className="field ttd-field tp-wide">
              <label htmlFor="tp-remarks">Remarks</label>
              <textarea id="tp-remarks" rows={2} placeholder="Enter Remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </div>
          </div>
        </section>

        <section className="ttd-acc">
          <div className="tp-alloc-head">
            <strong>Pending invoices</strong>
            {open.length > 0 && (
              <button className="btn ghost sm" type="button" onClick={() => oldestFirst(amt)} disabled={!Number.isFinite(amt)}>
                Apply oldest first
              </button>
            )}
          </div>
          {!buyerId ? (
            <p className="ttd-acc-empty">Choose a buyer to see their pending invoices.</p>
          ) : open.length === 0 ? (
            <p className="ttd-acc-empty">This buyer has no pending invoices. The whole payment stays on account.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Date</th>
                    <th className="num">Total</th>
                    <th className="num">Paid</th>
                    <th className="num">Pending</th>
                    <th className="num">Apply</th>
                  </tr>
                </thead>
                <tbody>
                  {open.map((d) => (
                    <tr key={d.id}>
                      <td className="ttd-cell">{d.name}</td>
                      <td className="ttd-cell">{dmy(d.date)}</td>
                      <td className="ttd-cell num">{inr(d.total)}</td>
                      <td className="ttd-cell num">{inr(d.paid)}</td>
                      <td className="ttd-cell num">{inr(d.pending)}</td>
                      <td className="ttd-cell num">
                        <input
                          className="tp-apply"
                          type="number"
                          step="any"
                          min="0"
                          aria-label={`Amount for ${d.name}`}
                          value={apply[d.id] ?? ''}
                          onChange={(e) => setApply((p) => ({ ...p, [d.id]: e.target.value }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted tp-alloc-sum">
            Applied to invoices: <strong>{inr(applied)}</strong>
            {Number.isFinite(amt) && <> · Left on account: <strong className={onAccount < 0 ? 'tp-neg' : undefined}>{inr(onAccount)}</strong></>}
          </p>
        </section>

        <div className="drawer-actions">
          <button className="btn primary" type="button" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
          <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </Drawer>
    </div>
  )
}

/* ---- Statement of Accounts ---- */

/** A balance as accountants write it: what the buyer owes is Dr, an advance Cr. */
const drcr = (n: number) => (Math.abs(n) < 0.005 ? inr(0) : `${inr(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`)
const KIND_LABEL = { invoice: 'Invoice', receipt: 'Receipt', earlier: 'Payment' } as const

function StatementView({ data }: { data: Loaded }) {
  const buyers = useMemo(() => {
    const ids = new Set([...data.dues.map((d) => d.buyerId), ...data.payments.map((p) => p.buyer_id)].filter(Boolean))
    return data.buyers.filter((b) => ids.has(b.id))
  }, [data])
  const [buyerId, setBuyerId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState(today())
  const buyer = buyers.find((b) => b.id === buyerId)
  const st = useMemo(() => (buyerId ? buildStatement(buyerId, from, to, data.dues, data.payments) : null), [buyerId, from, to, data])

  return (
    <>
      <div className="soa-filters">
        <div className="field ttd-field soa-buyer">
          <label htmlFor="st-buyer">Buyer</label>
          <FieldInput id="st-buyer" fieldKey="Buyer" col={BUYER_COL} value={{ id: buyerId }} options={buyers} onChange={(v) => setBuyerId(v.id ?? '')} />
        </div>
        <div className="field ttd-field">
          <label htmlFor="st-from">From</label>
          <input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field ttd-field">
          <label htmlFor="st-to">To</label>
          <input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="soa-actions">
          <button className="btn ghost sm" type="button" disabled={!st || !buyer} onClick={() => st && buyer && statementCsv(buyer.name, from, to, st)}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="soa-ico"><path d="M6 3h9l4 4v14H6z" /><path d="M9 12l6 6M15 12l-6 6" /></svg>
            Excel
          </button>
          <button className="btn primary sm" type="button" disabled={!st || !buyer} onClick={() => st && buyer && statementPdf(buyer.name, from, to, st).save(`Statement of Accounts - ${safe(buyer.name)}.pdf`)}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="soa-ico"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14" /></svg>
            Download PDF
          </button>
        </div>
      </div>

      {!st || !buyer ? (
        <div className="soa-empty">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7zM14 3v4h4" /><path d="M9.5 12h5M9.5 15h5M9.5 18h3" /></svg>
          <p>Choose a buyer to see their statement of accounts.</p>
        </div>
      ) : (
        <article className="soa">
          <header className="soa-head">
            <div>
              <p className="soa-org">Kaarthika Transport</p>
              <h2 className="soa-title">Statement of Accounts</h2>
            </div>
            <dl className="soa-meta">
              <div><dt>Buyer</dt><dd className="soa-buyername">{buyer.name}</dd></div>
              <div><dt>Period</dt><dd>{period(from, to)}</dd></div>
              <div><dt>Generated</dt><dd>{dmy(today())}</dd></div>
            </dl>
          </header>

          <section className="soa-summary" aria-label="Summary">
            <div className="soa-stat"><span>Opening balance</span><strong>{drcr(st.opening)}</strong></div>
            <div className="soa-stat"><span>Invoiced</span><strong>{inr(st.debit)}</strong></div>
            <div className="soa-stat"><span>Received</span><strong className="soa-good">{inr(st.credit)}</strong></div>
            <div className="soa-stat soa-stat-key"><span>Closing balance</span><strong>{drcr(st.closing)}</strong></div>
          </section>

          <div className="soa-tablewrap">
            <table className="soa-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Particulars</th>
                  <th className="num">Debit</th>
                  <th className="num">Credit</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="soa-opening">
                  <td>{from ? dmy(from) : ''}</td>
                  <td>Opening balance</td>
                  <td className="num" />
                  <td className="num" />
                  <td className="num">{drcr(st.opening)}</td>
                </tr>
                {st.lines.length === 0 ? (
                  <tr><td className="soa-none" colSpan={5}>No invoices or payments in this period.</td></tr>
                ) : (
                  st.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="soa-date">{dmy(l.date)}</td>
                      <td>
                        <span className={`soa-tag soa-${l.kind}`}>{KIND_LABEL[l.kind]}</span>
                        <span className="soa-ref">{l.ref}</span>
                        {l.detail && <span className="soa-detail">{l.detail}</span>}
                      </td>
                      <td className="num">{l.debit ? inr(l.debit) : ''}</td>
                      <td className="num soa-good">{l.credit ? inr(l.credit) : ''}</td>
                      <td className="num soa-bal">{drcr(l.balance)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="soa-total">
                  <td />
                  <td>Total</td>
                  <td className="num">{inr(st.debit)}</td>
                  <td className="num">{inr(st.credit)}</td>
                  <td />
                </tr>
                <tr className="soa-closing">
                  <td />
                  <td>Closing balance {st.closing > 0.005 ? '(pending)' : st.closing < -0.005 ? '(advance)' : ''}</td>
                  <td />
                  <td />
                  <td className="num">{drcr(st.closing)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="soa-foot">Dr = amount due from the buyer · Cr = paid in advance. Cancelled receipts are not included.</p>
        </article>
      )}
    </>
  )
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-')
const period = (from: string, to: string) => `${from ? dmy(from) : 'Beginning'} to ${to ? dmy(to) : dmy(today())}`
const plain = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : '')

/** The statement as a PDF: header band, buyer and period, summary, ledger. */
function statementPdf(buyer: string, from: string, to: string, st: Statement): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const L = 14
  const R = 196
  const W = R - L
  const brand: [number, number, number] = [37, 45, 74]
  const soft: [number, number, number] = [243, 244, 248]
  const ink: [number, number, number] = [33, 37, 48]
  const muted: [number, number, number] = [110, 116, 132]
  const pdfInr = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')
  const pdfDrcr = (n: number) => (Math.abs(n) < 0.005 ? '0.00' : `${pdfInr(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`)
  let y = 14

  // header band
  doc.setFillColor(...brand).rect(L, y, W, 22, 'F')
  doc.setTextColor(255, 255, 255).setFont('helvetica', 'bold').setFontSize(16).text('Kaarthika Transport', L + 6, y + 10)
  doc.setFont('helvetica', 'normal').setFontSize(9).text('Transport invoices and payments', L + 6, y + 16)
  doc.setFont('helvetica', 'bold').setFontSize(13).text('STATEMENT OF ACCOUNTS', R - 6, y + 13, { align: 'right' })
  y += 28

  // buyer / period
  doc.setTextColor(...muted).setFont('helvetica', 'normal').setFontSize(8.5)
  doc.text('BUYER', L, y)
  doc.text('PERIOD', L + 110, y)
  doc.text('GENERATED', R, y, { align: 'right' })
  doc.setTextColor(...ink).setFont('helvetica', 'bold').setFontSize(11.5).text(buyer, L, y + 6)
  doc.setFont('helvetica', 'normal').setFontSize(9.5).text(period(from, to), L + 110, y + 6)
  doc.text(dmy(today()), R, y + 6, { align: 'right' })
  y += 12

  // summary
  const boxes: [string, string][] = [
    ['Opening balance', pdfDrcr(st.opening)],
    ['Invoiced', pdfInr(st.debit)],
    ['Received', pdfInr(st.credit)],
    ['Closing balance', pdfDrcr(st.closing)],
  ]
  const bw = (W - 9) / 4
  boxes.forEach(([k, v], i) => {
    const x = L + i * (bw + 3)
    const key = i === 3
    if (key) doc.setFillColor(...brand)
    else doc.setFillColor(...soft)
    doc.roundedRect(x, y, bw, 16, 1.5, 1.5, 'F')
    doc.setTextColor(...(key ? ([220, 224, 240] as [number, number, number]) : muted)).setFont('helvetica', 'normal').setFontSize(8).text(k.toUpperCase(), x + 4, y + 5.5)
    doc.setTextColor(...(key ? ([255, 255, 255] as [number, number, number]) : ink)).setFont('helvetica', 'bold').setFontSize(11).text(v, x + 4, y + 12)
  })
  y += 22

  // ledger
  const cols = [
    { t: 'DATE', x: L + 2, a: 'left' as const },
    { t: 'PARTICULARS', x: L + 26, a: 'left' as const },
    { t: 'DEBIT', x: L + 122, a: 'right' as const },
    { t: 'CREDIT', x: L + 152, a: 'right' as const },
    { t: 'BALANCE', x: R - 2, a: 'right' as const },
  ]
  const rowH = 8
  const header = () => {
    doc.setFillColor(...soft).rect(L, y, W, rowH, 'F')
    doc.setTextColor(...muted).setFont('helvetica', 'bold').setFontSize(8)
    cols.forEach((c) => doc.text(c.t, c.x, y + 5.3, { align: c.a }))
    y += rowH
  }
  const row = (cells: string[], style: 'normal' | 'bold' | 'opening' = 'normal', sub?: string) => {
    if (y + rowH > 280) {
      doc.addPage()
      y = 14
      header()
    }
    doc.setTextColor(...(style === 'opening' ? muted : ink)).setFont('helvetica', style === 'bold' ? 'bold' : 'normal').setFontSize(9)
    cells.forEach((c, i) => {
      if (!c) return
      const col = cols[i]!
      const text = i === 1 ? ((doc.splitTextToSize(c, 92) as string[])[0] ?? '') : c
      doc.text(text, col.x, y + 5.3, { align: col.a })
    })
    if (sub) {
      // measured in the row's own font, before switching to the smaller one
      const after = cols[1]!.x + doc.getTextWidth(cells[1] ?? '') + 2
      doc.setTextColor(...muted).setFont('helvetica', 'normal').setFontSize(7.5).text(sub, after, y + 5.3)
    }
    doc.setDrawColor(226, 228, 236).line(L, y + rowH, R, y + rowH)
    y += rowH
  }
  header()
  row([from ? dmy(from) : '', 'Opening balance', '', '', pdfDrcr(st.opening)], 'opening')
  for (const l of st.lines) {
    const label = `${KIND_LABEL[l.kind]} ${l.ref}`
    doc.setFontSize(9)
    row([dmy(l.date), label, l.debit ? pdfInr(l.debit) : '', l.credit ? pdfInr(l.credit) : '', pdfDrcr(l.balance)], 'normal', l.kind === 'receipt' && l.detail ? `  ${l.detail}` : undefined)
  }
  row(['', 'Total', pdfInr(st.debit), pdfInr(st.credit), ''], 'bold')
  if (y + rowH > 280) {
    doc.addPage()
    y = 14
  }
  doc.setFillColor(...brand).rect(L, y, W, rowH + 1, 'F')
  doc.setTextColor(255, 255, 255).setFont('helvetica', 'bold').setFontSize(10)
  doc.text(`Closing balance${st.closing > 0.005 ? ' (pending)' : st.closing < -0.005 ? ' (advance)' : ''}`, cols[1]!.x, y + 6)
  doc.text(pdfDrcr(st.closing), R - 2, y + 6, { align: 'right' })
  y += rowH + 7

  doc.setTextColor(...muted).setFont('helvetica', 'normal').setFontSize(7.5)
  doc.text('Dr = amount due from the buyer  ·  Cr = paid in advance  ·  Cancelled receipts are not included.', L, Math.min(y, 288))
  doc.text('This is a computer-generated statement.', R, Math.min(y, 288), { align: 'right' })
  return doc
}

/** The statement as a CSV file (opens in Excel). */
function statementCsv(buyer: string, from: string, to: string, st: Statement) {
  const q = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const lines = [
    ['Statement of Accounts'],
    ['Buyer', buyer],
    ['Period', period(from, to)],
    [],
    ['Date', 'Particulars', 'Debit', 'Credit', 'Balance'],
    [from ? dmy(from) : '', 'Opening balance', '', '', plain(st.opening)],
    ...st.lines.map((l) => [dmy(l.date), l.particulars, l.debit ? plain(l.debit) : '', l.credit ? plain(l.credit) : '', plain(l.balance)]),
    ['', 'Total', plain(st.debit), plain(st.credit), ''],
    ['', 'Closing balance (pending)', '', '', plain(st.closing)],
  ]
  const blob = new Blob(['﻿' + lines.map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `Statement of Accounts - ${safe(buyer)}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
