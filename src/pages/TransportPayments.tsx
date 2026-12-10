/** Transport Payments: payments received from buyers against Transport
 *  Invoices, Pharma ERP style. Invoices stay on the Transport Invoice page;
 *  payments are recorded here and split over the buyer's pending invoices;
 *  the Statement of Accounts shows both together.
 *
 *  Tabs: Payments (the register, "+ New payment", cancel with a reason) and
 *  Statement of Accounts (a buyer's ledger, PDF and Excel). */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { jsPDF } from 'jspdf'
import { useAuth } from '../auth/AuthProvider'
import { Drawer } from '../components/Drawer'
import { Modal } from '../components/Modal'
import { BoardTabs } from '../components/board/BoardTabs'
import { CappedTableWrap } from '../components/CappedTableWrap'
import { GridPager, GridToolbar, usePaging, type FilterDef } from '../components/GridKit'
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
  return <TransportPaymentsView standalone />
}

/** The Transport Payments view. On the Transport Invoice page it is the tab beside
 *  Freight Invoice (`onChange` reloads that board after a payment is saved or
 *  cancelled); `standalone` adds the page heading for its own route. */
export function TransportPaymentsView({ standalone = false, onChange }: { standalone?: boolean; onChange?: () => void }) {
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

  const changed = async () => {
    await load()
    onChange?.()
  }
  const newPayment = canManage && !notSetUp ? (
    <button className="btn primary" type="button" onClick={() => setFormOpen(true)} disabled={!data}>
      + New payment
    </button>
  ) : null

  const body = (
    <>
      <BoardTabs
        variant="sub"
        label="Transport payments"
        tabs={[
          { key: 'payments', label: 'Payments' },
          { key: 'statement', label: 'Statement of Accounts' },
        ]}
        active={tab}
        onChange={(k) => setTab(k as 'payments' | 'statement')}
      />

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
        <PaymentsTable data={data} canManage={canManage} loading={loading} reload={changed} onNotice={setNotice} newButton={newPayment} />
      ) : data ? (
        <section className="card grid-card" aria-label="Statement of Accounts">
          <StatementView data={data} />
        </section>
      ) : null}

      {formOpen && data && (
        <PaymentForm
          data={data}
          onClose={() => setFormOpen(false)}
          onSaved={(no) => {
            setFormOpen(false)
            setNotice(`Payment ${no} saved.`)
            void changed()
          }}
        />
      )}
    </>
  )

  if (!standalone) return body
  return (
    <div className="ttd-page">
      <header className="page-head page-head-center">
        <h1 title="Payments received against transport invoices, and each buyer's statement of accounts.">Transport Payments</h1>
      </header>
      {body}
    </div>
  )
}

/* ---- the register ---- */

function PaymentsTable({ data, canManage, reload, onNotice, newButton }: { data: Loaded; canManage: boolean; loading?: boolean; reload: () => Promise<void>; onNotice: (s: string) => void; newButton?: ReactNode }) {
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const buyerName = useMemo(() => new Map(data.buyers.map((b) => [b.id, b.name])), [data.buyers])
  const invName = useMemo(() => new Map(data.dues.map((d) => [d.id, d.name])), [data.dues])
  const term = search.trim().toLowerCase()
  // Filter: the buyers who have payments
  const [filters, setFilters] = useState<Record<string, string>>({})
  const buyerFilter: FilterDef[] = useMemo(() => {
    const ids = [...new Set(data.payments.map((p) => p.buyer_id))]
    const options = ids.map((id) => ({ value: id, label: buyerName.get(id) ?? id })).sort((a, b) => a.label.localeCompare(b.label))
    return [{ name: 'buyer', label: 'Buyer', options, allLabel: 'All buyers' }]
  }, [data.payments, buyerName])
  const rows = data.payments.filter((p) =>
    (!filters.buyer || p.buyer_id === filters.buyer) && (!term ||
    [p.receipt_no, buyerName.get(p.buyer_id) ?? '', p.mode, p.doc_no ?? '', p.remarks ?? '', ...p.allocations.map((a) => invName.get(a.invoice_item_id) ?? '')]
      .some((t) => t.toLowerCase().includes(term))),
  )
  const paging = usePaging(rows, `${term}|${filters.buyer ?? ''}`)

  // the Cancel pop-up: the payment being cancelled, the reason typed, any error
  const [cancelling, setCancelling] = useState<Payment | null>(null)
  const [reason, setReason] = useState('')
  const [cancelError, setCancelError] = useState<string | null>(null)

  async function cancel() {
    const p = cancelling
    if (!p) return
    if (!reason.trim()) {
      setCancelError('A reason is needed to cancel a payment.')
      return
    }
    setBusy(p.id)
    setCancelError(null)
    try {
      await cancelPayment(p.id, reason)
      onNotice(`Payment ${p.receipt_no} cancelled.`)
      setCancelling(null)
      await reload()
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : 'Could not cancel the payment.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="card grid-card tp-pay-card" aria-label="Payments">
      <GridToolbar
        title="Payments"
        total={rows.length}
        singular="payment"
        plural="payments"
        query={search}
        onQuery={setSearch}
        searchPlaceholder="Search payments"
        filters={buyerFilter}
        values={filters}
        onFilter={(name, value) => setFilters((p) => ({ ...p, [name]: value }))}
        onClear={() => setFilters({})}
      >
        {newButton}
      </GridToolbar>
      <div className="bgroup board-flat ttd-board">
      <CappedTableWrap className="bgroup-table">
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
              <tr><td className="bgroup-empty muted" colSpan={canManage ? 9 : 8}>{term || filters.buyer ? 'No payment matches that search or filter.' : 'No payments yet.'}</td></tr>
            ) : (
              paging.visible.map((p) => {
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
                          <button className="btn ghost sm" type="button" disabled={busy === p.id} onClick={() => { setCancelling(p); setReason(''); setCancelError(null) }}>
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
      </CappedTableWrap>
      </div>
      <GridPager {...paging.pager} singular="payment" plural="payments" />

      {cancelling && (
        <Modal
          title={`Cancel payment ${cancelling.receipt_no}`}
          size="sm"
          portal
          onClose={() => !busy && setCancelling(null)}
          footer={
            <>
              <button className="btn" type="button" onClick={() => setCancelling(null)} disabled={!!busy}>
                Keep payment
              </button>
              <button className="btn tp-cx-btn" type="button" onClick={() => void cancel()} disabled={!!busy || !reason.trim()}>
                {busy ? 'Cancelling…' : 'Cancel payment'}
              </button>
            </>
          }
        >
          {cancelError && <div className="alert">{cancelError}</div>}
          <dl className="tp-cx-card">
            <div><dt>Receipt No.</dt><dd><strong>{cancelling.receipt_no}</strong></dd></div>
            <div><dt>Date</dt><dd>{dmy(cancelling.payment_date)}</dd></div>
            <div><dt>Buyer</dt><dd>{buyerName.get(cancelling.buyer_id) ?? '—'}</dd></div>
            <div><dt>Mode</dt><dd>{cancelling.mode}</dd></div>
            <div className="tp-cx-wide"><dt>Applied to</dt><dd>{cancelling.allocations.map((a) => `${invName.get(a.invoice_item_id) ?? a.invoice_item_id} (${inr(a.amount)})`).join(', ') || 'On account'}</dd></div>
            <div className="tp-cx-amt"><dt>Amount</dt><dd>₹ {inr(cancelling.amount)}</dd></div>
          </dl>
          <div className="tp-cx-warn" role="note">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.01" /></svg>
            <span>This payment will no longer count as paid. The invoices above go back to pending, and the receipt stays in the register marked Cancelled.</span>
          </div>
          <div className="field tp-cx-field">
            <label htmlFor="tp-cancel-reason">Reason for cancellation <span className="tp-cx-req">*</span></label>
            <textarea id="tp-cancel-reason" rows={3} placeholder="e.g. Cheque bounced, entered twice, wrong buyer" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            <p className="field-hint">Saved with the payment for the record.</p>
          </div>
        </Modal>
      )}
    </section>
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
  const [transferDate, setTransferDate] = useState('')
  const [upiId, setUpiId] = useState('')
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
  // the receipt number this payment will get: one after the highest TR- number in use
  const nextReceipt = useMemo(() => {
    const max = data.payments.reduce((m, p) => Math.max(m, parseInt(/(\d+)\s*$/.exec(p.receipt_no)?.[1] ?? '0', 10) || 0), 0)
    return `TR-${String(max + 1).padStart(3, '0')}`
  }, [data.payments])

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
        bank: mode === 'Cheque' || mode === 'RTGS' || mode === 'NEFT' ? bank : '',
        cheque_date: mode === 'Cheque' ? chequeDate : '',
        transfer_date: mode === 'RTGS' || mode === 'NEFT' ? transferDate : '',
        upi_id: mode === 'UPI' ? upiId : '',
        remarks,
        allocations: open.map((d) => ({ invoice: d.id, amount: parseFloat(apply[d.id] ?? '') || 0 })).filter((a) => a.amount > 0),
      })
      onSaved(no)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the payment')
      setBusy(false)
    }
  }

  const docLabel = mode === 'Cheque' ? 'Cheque No.' : mode === 'RTGS' || mode === 'NEFT' || mode === 'UPI' ? 'UTR / Reference No.' : 'Doc No.'

  return (
    <div className="ttd-modal">
      <Drawer title="New Transport Payment" onClose={onClose}>
        {error && <div className="alert"><span>{error}</span></div>}
        <section className="ttd-acc">
          <div className="ttd-grid ttd-acc-body">
            <div className="field ttd-field">
              <label htmlFor="tp-receipt">Receipt No.</label>
              <input id="tp-receipt" value={nextReceipt} readOnly />
              <p className="field-hint">Allocated automatically</p>
            </div>
            <div className="field ttd-field">
              <label htmlFor="tp-date">Date</label>
              <input id="tp-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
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
                inline
              />
              <p className="field-hint">Buyers with transport invoices</p>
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
            {/* Mode of Payment on its own line, with the fields of the chosen mode inside the same box */}
            <div className="tp-wide tp-mode-box">
              <div className="field ttd-field">
                <label htmlFor="tp-mode">Mode of Payment</label>
                <select id="tp-mode" className={mode ? 'ttd-status on' : 'ttd-status'} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                  <option value="">-- Select Mode --</option>
                  {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              {mode && (
                <div className={mode === 'Cheque' || mode === 'RTGS' || mode === 'NEFT' ? 'tp-mode-fields three' : 'tp-mode-fields'}>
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
                  {(mode === 'RTGS' || mode === 'NEFT') && (
                    <>
                      <div className="field ttd-field">
                        <label htmlFor="tp-tbank">Bank</label>
                        <input id="tp-tbank" placeholder="Enter Bank" value={bank} onChange={(e) => setBank(e.target.value)} />
                      </div>
                      <div className="field ttd-field">
                        <label htmlFor="tp-tdate">Transfer Date</label>
                        <input id="tp-tdate" type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} />
                      </div>
                    </>
                  )}
                  {mode === 'UPI' && (
                    <div className="field ttd-field">
                      <label htmlFor="tp-upi">UPI ID</label>
                      <input id="tp-upi" placeholder="e.g. name@okhdfcbank" value={upiId} onChange={(e) => setUpiId(e.target.value)} />
                    </div>
                  )}
                </div>
              )}
            </div>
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
  const [filtersOpen, setFiltersOpen] = useState(true)
  const buyer = buyers.find((b) => b.id === buyerId)
  const st = useMemo(() => (buyerId ? buildStatement(buyerId, from, to, data.dues, data.payments) : null), [buyerId, from, to, data])
  // the business unit on the buyer's latest invoice heads the PDF, as on the freight invoice
  const bu = useMemo(() => {
    const mine = data.dues.filter((d) => d.buyerId === buyerId && d.bu?.name).sort((a, b) => b.date.localeCompare(a.date))
    return mine[0]?.bu
  }, [data.dues, buyerId])

  // the PDF preview, as on the Freight Invoice tab (made when it opens, released when it closes)
  const [preview, setPreview] = useState(false)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!preview || !st || !buyer) return
    const url = URL.createObjectURL(statementPdf(buyer.name, from, to, st, bu).output('blob'))
    setPdfUrl(url)
    return () => {
      URL.revokeObjectURL(url)
      setPdfUrl(null)
    }
  }, [preview, st, buyer, from, to, bu])

  return (
    <>
      <div className="gk-head">
        <div className="gk-title">
          <h2>Statement of Accounts</h2>
          <p>A buyer's invoices and payments, with the running balance</p>
        </div>
        <div className="gk-controls soa-actions">
          {/* Filter: Buyer, From and To (open to begin with) */}
          <button
            type="button"
            className={`gk-filter${buyerId || from ? ' on' : ''}`}
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            aria-controls="soa-filter-panel"
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 3h12l-4.5 5.5V13L6.5 11.5V8.5L2 3Z" />
            </svg>
            Filter
          </button>
          <button className="btn ghost sm" type="button" disabled={!st || !buyer} onClick={() => st && buyer && statementCsv(buyer.name, from, to, st)}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="soa-ico"><path d="M6 3h9l4 4v14H6z" /><path d="M9 12l6 6M15 12l-6 6" /></svg>
            Excel
          </button>
          <button className="btn primary sm" type="button" disabled={!st || !buyer} onClick={() => setPreview(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="soa-ico"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14" /></svg>
            Download PDF
          </button>
        </div>
      </div>
      <div id="soa-filter-panel" className="gk-panel soa-panel" hidden={!filtersOpen}>
        <div className="soa-filters-even">
          <div className="field ttd-field soa-buyer">
            <label htmlFor="st-buyer">Buyer</label>
            <FieldInput id="st-buyer" fieldKey="Buyer" col={BUYER_COL} value={{ id: buyerId }} options={buyers} onChange={(v) => setBuyerId(v.id ?? '')} inline />
          </div>
          <div className="field ttd-field">
            <label htmlFor="st-from">From</label>
            <input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="field ttd-field">
            <label htmlFor="st-to">To</label>
            <input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      </div>
      <div className="tp-soa-body">

      {!st || !buyer ? (
        <div className="soa-empty">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7zM14 3v4h4" /><path d="M9.5 12h5M9.5 15h5M9.5 18h3" /></svg>
          <p>Choose a buyer to see their statement of accounts.</p>
        </div>
      ) : (
        <article className="soa">
          <section className="soa-summary" aria-label="Summary">
            <div className="soa-stat"><span>Opening balance</span><strong>{drcr(st.opening)}</strong></div>
            <div className="soa-stat"><span>Invoiced</span><strong>{inr(st.debit)}</strong></div>
            <div className="soa-stat"><span>Received</span><strong className="soa-good">{inr(st.credit)}</strong></div>
            <div className="soa-stat soa-stat-key"><span>Closing balance</span><strong>{drcr(st.closing)}</strong></div>
          </section>

          {/* below the closing balance: the statement's title, buyer, period and date */}
          <header className="soa-head">
            <h2 className="soa-title">Statement of Accounts</h2>
            <dl className="soa-meta">
              <div><dt>Buyer</dt><dd className="soa-buyername">{buyer.name}</dd></div>
              <div><dt>Period</dt><dd>{period(from, to)}</dd></div>
              <div><dt>Generated</dt><dd>{dmy(today())}</dd></div>
            </dl>
          </header>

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

      {preview && st && buyer && (
        <>
          <button className="scrim" type="button" aria-label="Close" onClick={() => setPreview(false)} />
          <div className="fi-modal big" role="dialog" aria-label="Statement of Accounts Preview">
            <header className="fi-modal-head">
              <div>
                <h3>{buyer.name} Statement of Accounts Preview</h3>
                <p className="fi-sub">{period(from, to)}</p>
              </div>
              <button type="button" className="fi-x" aria-label="Close" onClick={() => setPreview(false)}>×</button>
            </header>
            <div className="fi-pdf">
              {pdfUrl ? <iframe src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=1&view=FitH`} title={`Statement of accounts ${buyer.name}`} /> : <p className="muted">Preparing the PDF…</p>}
            </div>
            <div className="fi-actions spread">
              <button className="fi-cancel" type="button" onClick={() => setPreview(false)}>Cancel</button>
              <button
                className="fi-confirm"
                type="button"
                onClick={() => {
                  statementPdf(buyer.name, from, to, st, bu).save(`Statement of Accounts - ${safe(buyer.name)}.pdf`)
                  setPreview(false)
                }}
              >
                <span className="fi-tick" aria-hidden="true">✓</span>
                Download PDF
              </button>
            </div>
          </div>
        </>
      )}
      </div>
    </>
  )
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-')
const period = (from: string, to: string) => `${from ? dmy(from) : 'Beginning'} to ${to ? dmy(to) : dmy(today())}`
const plain = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : '')

const NOTES = [
  '* All payments above Rs. 1000 needs to be done by cheque, rtgs, neft or DD only. In the Name of Kaarthika Transport',
  '* All Cash payments to be done with official cash receipt from Kaarthika',
]
const slash = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso)

/** The statement as a PDF, in the Freight Invoice's layout: the business unit's
 *  header with the statement details on the right, the title bar, Bill To, the
 *  figures in boxes, the ledger, bank details with the closing balance, notes. */
function statementPdf(buyer: string, from: string, to: string, st: Statement, bu?: InvoiceDue['bu']): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const L = 12
  const R = 198
  const W = R - L
  const mid = L + W / 2
  const buName = bu?.name || 'Kaarthika Transport'
  const pdfInr = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')
  const pdfDrcr = (n: number) => (Math.abs(n) < 0.005 ? '0.00' : `${pdfInr(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`)
  let y = 12

  doc.setLineWidth(0.3)
  doc.setDrawColor(0, 0, 0)
  doc.setTextColor(0, 0, 0)

  // header: the business unit (left-centre) and statement details (right)
  const headH = 30
  doc.rect(L, y, W, headH)
  doc.setFont('helvetica', 'bold').setFontSize(15)
  doc.text(buName, L + 70, y + 9, { align: 'center' })
  doc.setFont('helvetica', 'normal').setFontSize(8)
  const addr = doc.splitTextToSize(bu?.address ?? '', 100) as string[]
  doc.text(addr.slice(0, 2), L + 70, y + 15, { align: 'center' })
  if (bu?.phone) doc.text(`Phone : ${bu.phone}`, L + 70, y + 15 + Math.min(addr.length, 2) * 4, { align: 'center' })
  doc.setFontSize(9)
  const info: [string, string][] = [
    ['DATE', slash(today())],
    ['FROM', from ? slash(from) : 'Beginning'],
    ['TO', slash(to || today())],
  ]
  info.forEach(([k, v], i) => {
    doc.setFont('helvetica', 'bold').text(k, R - 62, y + 8 + i * 7)
    doc.setFont('helvetica', 'normal').text(`:  ${v}`, R - 36, y + 8 + i * 7)
  })
  y += headH

  // title
  doc.rect(L, y, W, 9)
  doc.setFont('helvetica', 'bold').setFontSize(12).text('STATEMENT OF ACCOUNTS', L + W / 2, y + 6.3, { align: 'center' })
  y += 9

  // From (the business unit) / To (the buyer), as Consignor / Consignee
  const boxH = 26
  doc.rect(L, y, W / 2, boxH)
  doc.rect(mid, y, W / 2, boxH)
  doc.setFont('helvetica', 'bold').setFontSize(9).text('From', L + 3, y + 6)
  doc.text('To', mid + 3, y + 6)
  doc.setFont('helvetica', 'normal').setFontSize(9.5)
  doc.text((doc.splitTextToSize(buName, W / 2 - 6) as string[]).slice(0, 1), L + 3, y + 13)
  doc.setFontSize(8.5).text((doc.splitTextToSize(bu?.address ?? '', W / 2 - 6) as string[]).slice(0, 2), L + 3, y + 18)
  doc.setFontSize(9.5).text((doc.splitTextToSize(buyer, W / 2 - 6) as string[]).slice(0, 2), mid + 3, y + 13)
  y += boxH

  // the label / value lines
  const line = (label: string, value: string, x: number, w: number, top: number) => {
    doc.rect(x, top, w, 9)
    doc.setFont('helvetica', 'bold').setFontSize(9).text(label, x + 3, top + 6)
    doc.setFont('helvetica', 'normal').text((doc.splitTextToSize(value || '', w - 38) as string[])[0] ?? '', x + 35, top + 6)
  }
  const invoices = st.lines.filter((l) => l.kind === 'invoice').length
  const receipts = st.lines.filter((l) => l.kind !== 'invoice').length
  line('Bill To', buyer, L, W, y)
  y += 9
  line('Status', st.closing > 0.005 ? 'Payment pending' : st.closing < -0.005 ? 'Paid in advance' : 'Settled', L, W / 2, y)
  line('Generated on', slash(today()), mid, W / 2, y)
  y += 9
  const lastOf = (pick: (k: string) => boolean) => {
    const l = [...st.lines].reverse().find((x) => pick(x.kind))
    return l ? `${l.ref}  (${slash(l.date)})` : '-'
  }
  line('Last invoice', lastOf((k) => k === 'invoice'), L, W / 2, y)
  line('Last receipt', lastOf((k) => k !== 'invoice'), mid, W / 2, y)
  y += 9

  // figures
  const heads = ['Invoices', 'Receipts', 'Opening Bal.', 'Invoiced', 'Received', 'Closing Balance (Rs)']
  const vals = [String(invoices), String(receipts), pdfDrcr(st.opening), pdfInr(st.debit), pdfInr(st.credit), pdfDrcr(st.closing)]
  const fw = [24, 26, 32, 32, 32, W - 146]
  let fx = L
  heads.forEach((h, i) => {
    const w = fw[i]!
    doc.rect(fx, y, w, 14)
    doc.rect(fx, y + 14, w, 16)
    doc.setFont('helvetica', 'bold').setFontSize(9).text(h, fx + w / 2, y + 8.5, { align: 'center' })
    doc.setFont('helvetica', 'normal').setFontSize(10.5).text(vals[i]!, fx + w / 2, y + 24, { align: 'center' })
    fx += w
  })
  y += 30

  // ledger
  const widths = [24, 84, 26, 26, W - 160]
  const heads2 = ['Date', 'Particulars', 'Debit (Rs)', 'Credit (Rs)', 'Balance (Rs)']
  const rowH = 8
  const cells = (vals: string[], bold = false, h = rowH) => {
    let x = L
    vals.forEach((v, i) => {
      const w = widths[i]!
      doc.rect(x, y, w, h)
      doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(9)
      if (i === 1) doc.text((doc.splitTextToSize(v, w - 4) as string[])[0] ?? '', x + 2, y + h / 2 + 1.3)
      else if (i === 0) doc.text(v, x + w / 2, y + h / 2 + 1.3, { align: 'center' })
      else doc.text(v, x + w - 2, y + h / 2 + 1.3, { align: 'right' })
      x += w
    })
    y += h
  }
  const header = () => {
    let x = L
    heads2.forEach((t, i) => {
      const w = widths[i]!
      doc.rect(x, y, w, 10)
      doc.setFont('helvetica', 'bold').setFontSize(9).text(t, x + w / 2, y + 6.5, { align: 'center' })
      x += w
    })
    y += 10
  }
  const room = (h: number) => {
    if (y + h > 285) {
      doc.addPage()
      y = 12
      header()
    }
  }
  header()
  cells([from ? slash(from) : '', 'Opening balance', '', '', pdfDrcr(st.opening)])
  for (const l of st.lines) {
    room(rowH)
    const label = `${KIND_LABEL[l.kind]} ${l.ref}${l.kind === 'receipt' && l.detail ? ` (${l.detail})` : ''}`
    cells([slash(l.date), label, l.debit ? pdfInr(l.debit) : '', l.credit ? pdfInr(l.credit) : '', pdfDrcr(l.balance)])
  }
  room(rowH)
  cells(['', 'Total', pdfInr(st.debit), pdfInr(st.credit), ''], true)

  // bank details / closing balance
  const footH = 40
  if (y + footH + 13 > 285) {
    doc.addPage()
    y = 12
  }
  doc.rect(L, y, W / 2, footH)
  doc.rect(mid, y, W / 2, footH)
  doc.setFont('helvetica', 'bold').setFontSize(9).text('BANK DETAILS', L + 3, y + 7)
  doc.setFont('helvetica', 'normal').setFontSize(8.5)
  doc.text((doc.splitTextToSize(bu?.account || '-', W / 2 - 6) as string[]).slice(0, 6), L + 3, y + 14)
  doc.line(mid, y + 11, R, y + 11)
  doc.setFont('helvetica', 'bold').setFontSize(10).text(`CLOSING BALANCE${st.closing > 0.005 ? ' (PENDING)' : st.closing < -0.005 ? ' (ADVANCE)' : ''}`, mid + 3, y + 7.5)
  doc.text(pdfDrcr(st.closing), R - 3, y + 7.5, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(7.5).text('Dr = due from the buyer  ·  Cr = paid in advance', mid + 3, y + 17)
  doc.setFont('helvetica', 'bold').setFontSize(9).text(`FOR ${buName.toUpperCase()}`, mid + 3, y + footH - 4)
  y += footH

  // notes
  doc.rect(L, y, W, 13)
  doc.setFont('helvetica', 'normal').setFontSize(7.5)
  NOTES.forEach((t, i) => doc.text(t, L + 3, y + 5 + i * 5))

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
