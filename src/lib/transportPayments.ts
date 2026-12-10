/** Transport Payments: payments received against Transport Invoices, the
 *  paid / pending of each invoice, and a buyer's statement of accounts.
 *
 *  Payments live in their own tables (transport_payments and
 *  transport_payment_allocations, migration 20261203100000); invoices stay on
 *  the Transport Invoice board. An invoice's buyer is its "Buyer/to" (saved
 *  from the trip's Dispatch and Billing order); older invoices without one
 *  take it from their trip's order, or by the buyer's name. */

import { supabase } from './supabase'
import { BOARD_IDS, type Loaded } from './boards'
import type { BoardData, Column } from '../components/MondayBoard'

export const MODES = ['Cash', 'Cheque', 'RTGS', 'NEFT', 'UPI'] as const
export type Mode = (typeof MODES)[number]

export interface Allocation { invoice_item_id: string; amount: number }
export interface Payment {
  id: string
  receipt_no: string
  payment_date: string
  buyer_id: string
  mode: Mode
  amount: number
  doc_no: string | null
  bank: string | null
  cheque_date: string | null
  remarks: string | null
  status: 'active' | 'cancelled'
  cancel_reason: string | null
  created_at: string
  allocations: Allocation[]
}
export interface Buyer { id: string; name: string }

/** One invoice's money: Total Amount, paid before (the old Partial Payment
 *  column), received through payments, and what is still pending. */
export interface InvoiceDue {
  id: string
  name: string
  date: string
  buyerId: string | null
  buyerName: string
  total: number
  earlierPaid: number
  received: number
  paid: number
  pending: number
  status: 'Unpaid' | 'Partly Paid' | 'Paid' | ''
  /** The invoice's business unit (name, address, phone, bank details), for the statement's header. */
  bu?: { name: string; address: string; phone: string; account: string }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const num = (t: string | undefined) => {
  const n = parseFloat((t ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : NaN
}
const round = (n: number) => Math.round(n * 100) / 100

/** True when the database does not have the payments tables yet. */
const missing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache|could not find/i.test(e.message ?? ''))

/** Every payment with its split over invoices; null when the tables are not set up yet. */
export async function readPayments(): Promise<Payment[] | null> {
  const [p, a] = await Promise.all([
    supabase.from('transport_payments').select('id,receipt_no,payment_date,buyer_id,mode,amount,doc_no,bank,cheque_date,remarks,status,cancel_reason,created_at').order('created_at', { ascending: false }),
    supabase.from('transport_payment_allocations').select('payment_id,invoice_item_id,amount'),
  ])
  if (missing(p.error) || missing(a.error)) return null
  if (p.error) throw new Error(p.error.message)
  if (a.error) throw new Error(a.error.message)
  const by = new Map<string, Allocation[]>()
  for (const r of (a.data ?? []) as { payment_id: string; invoice_item_id: string; amount: number | string }[]) {
    by.set(r.payment_id, [...(by.get(r.payment_id) ?? []), { invoice_item_id: r.invoice_item_id, amount: Number(r.amount) }])
  }
  return ((p.data ?? []) as Omit<Payment, 'allocations'>[]).map((x) => ({ ...x, amount: Number(x.amount), allocations: by.get(x.id) ?? [] }))
}

/** The app's buyers (Buyers & Suppliers), by name. */
export async function readBuyers(): Promise<Buyer[]> {
  const { data, error } = await supabase.from('buyer_master').select('id,name').order('name')
  if (error) throw new Error(error.message)
  return (data ?? []) as Buyer[]
}

/** The buyer of an order ("ord-<uuid>" from a trip's Dispatch and Billing). */
export async function buyerOfOrder(orderRef: string | undefined): Promise<string | null> {
  if (!orderRef?.startsWith('ord-')) return null
  const { data } = await supabase.from('orders').select('buyer_id').eq('id', orderRef.slice(4)).maybeSingle()
  return (data as { buyer_id: string | null } | null)?.buyer_id ?? null
}

/** Each invoice's buyer, total, paid and pending. */
export async function invoiceDues(ti: BoardData, payments: Payment[], buyers: Buyer[]): Promise<InvoiceDue[]> {
  const cols = ti.columns
  const col = (pred: (c: Column) => boolean) => cols.find(pred)
  const dateCol = col((c) => c.type === 'date' && norm(c.title) === 'date')
  const totalCol = col((c) => norm(c.title) === 'totalamount')
  const earlierCol = col((c) => norm(c.title).startsWith('partialpayment'))
  const buyerCol = col((c) => c.type === 'board_relation' && norm(c.title) === 'buyerto')
  const toCol = col((c) => c.type !== 'board_relation' && norm(c.title) === 'to')
  const tripCol = col((c) => c.type === 'board_relation' && norm(c.title) === 'transportertypedetails')
  const rows = (ti as Loaded).rows
  const textOf = (it: { values: Record<string, { text: string }> }, title: string) => {
    const c = col((x) => norm(x.title) === norm(title))
    return c ? (it.values[c.id]?.text ?? '') : ''
  }

  // the trips' orders, for invoices without a Buyer/to
  const orderOf = new Map<string, string>()
  for (const it of ti.items) {
    const tripId = tripCol ? it.values[tripCol.id]?.ids?.[0] : undefined
    const trip = tripId && rows ? rows.get(`${BOARD_IDS.ttd}:${tripId}`)?.item : undefined
    const ord = trip ? Object.entries(trip.values).map(([, v]) => v.ids ?? []).flat().find((i) => i.startsWith('ord-')) : undefined
    if (ord) orderOf.set(it.id, ord.slice(4))
  }
  const orderBuyer = new Map<string, string>()
  const orderIds = [...new Set(orderOf.values())]
  if (orderIds.length) {
    const { data } = await supabase.from('orders').select('id,buyer_id').in('id', orderIds)
    for (const o of (data ?? []) as { id: string; buyer_id: string | null }[]) if (o.buyer_id) orderBuyer.set(o.id, o.buyer_id)
  }
  const buyerById = new Map(buyers.map((b) => [b.id, b]))
  const buyerByName = new Map(buyers.map((b) => [norm(b.name), b]))

  const received = new Map<string, number>()
  for (const p of payments) {
    if (p.status !== 'active') continue
    for (const a of p.allocations) received.set(a.invoice_item_id, (received.get(a.invoice_item_id) ?? 0) + a.amount)
  }

  return ti.items.map((it) => {
    const cell = buyerCol ? it.values[buyerCol.id] : undefined
    let buyerId = cell?.ids?.find((i) => i.startsWith('by-'))?.slice(3) ?? null
    if (!buyerId) buyerId = orderBuyer.get(orderOf.get(it.id) ?? '') ?? null
    if (!buyerId) {
      const name = cell?.text || (toCol ? it.values[toCol.id]?.text : '') || ''
      buyerId = name ? buyerByName.get(norm(name))?.id ?? null : null
    }
    const total = totalCol ? num(it.values[totalCol.id]?.text) : NaN
    const earlierPaid = earlierCol ? num(it.values[earlierCol.id]?.text) : NaN
    const got = received.get(it.id) ?? 0
    const paid = round((Number.isFinite(earlierPaid) ? earlierPaid : 0) + got)
    const pending = Number.isFinite(total) ? round(Math.max(total - paid, 0)) : NaN
    return {
      id: it.id,
      name: it.name,
      date: (dateCol ? it.values[dateCol.id]?.text?.slice(0, 10) : '') || it.created_at.slice(0, 10),
      buyerId,
      buyerName: (buyerId ? buyerById.get(buyerId)?.name : '') || cell?.text || '',
      total,
      earlierPaid: Number.isFinite(earlierPaid) ? earlierPaid : 0,
      received: round(got),
      paid,
      pending,
      status: !Number.isFinite(total) || total <= 0 ? '' : pending <= 0.004 ? 'Paid' : paid > 0 ? 'Partly Paid' : 'Unpaid',
      bu: {
        name: textOf(it, 'Business Unit Name') || (textOf(it, 'Business Units').split(',')[0] ?? '').trim(),
        address: textOf(it, 'Address'),
        phone: textOf(it, 'Phone 1'),
        account: textOf(it, 'Account Details'),
      },
    }
  })
}

/** The Transport Invoice table's payment columns: Amount Paid, Balance
 *  Pending and Payment Status, worked out from the payments. Unchanged when
 *  the payments tables are not set up yet. */
export async function withPaymentColumns(data: BoardData): Promise<BoardData> {
  try {
    const payments = await readPayments()
    if (!payments) return data
    const dues = new Map((await invoiceDues(data, payments, await readBuyers())).map((d) => [d.id, d]))
    const money = (n: number) => (Number.isFinite(n) ? String(n) : '')
    const extra: Column[] = [
      { id: 'pay_paid', title: 'Amount Paid', type: 'numbers' },
      { id: 'pay_pending', title: 'Balance Pending', type: 'numbers' },
      // a status column, so the Main table's Filter offers it
      { id: 'pay_status', title: 'Payment Status', type: 'status', labels: ['Unpaid', 'Partly Paid', 'Paid'] },
    ]
    for (const it of data.items) {
      const d = dues.get(it.id)
      if (!d) continue
      it.values.pay_paid = { text: d.paid ? money(d.paid) : '' }
      it.values.pay_pending = { text: money(d.pending) }
      it.values.pay_status = { text: d.status }
    }
    return { ...data, columns: [...data.columns, ...extra] }
  } catch {
    return data
  }
}

export interface NewPayment {
  payment_date: string
  buyer_id: string
  mode: Mode
  amount: number
  doc_no?: string
  bank?: string
  cheque_date?: string
  /** RTGS / NEFT: the day the transfer was made */
  transfer_date?: string
  /** UPI: the payer's UPI ID */
  upi_id?: string
  remarks?: string
  allocations: { invoice: string; amount: number }[]
}

/** Saves a payment and its split; returns its receipt number. */
export async function savePayment(p: NewPayment): Promise<string> {
  const { data, error } = await supabase.rpc('save_transport_payment', { p })
  if (error) throw new Error(error.message)
  return (data as { receipt_no?: string } | null)?.receipt_no ?? ''
}

export async function cancelPayment(id: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc('cancel_transport_payment', { p_id: id, p_reason: reason })
  if (error) throw new Error(error.message)
}

/* ---- statement of accounts ---- */

export interface StatementLine {
  date: string
  particulars: string
  /** what the line is, its reference (invoice / receipt no.) and a short detail */
  kind: 'invoice' | 'receipt' | 'earlier'
  ref: string
  detail: string
  debit: number
  credit: number
  balance: number
}
export interface Statement { opening: number; lines: StatementLine[]; debit: number; credit: number; closing: number }

/** A buyer's ledger between two dates (either may be empty): invoices are
 *  debits, payments (and the old monday part-payments) credits, with a
 *  running balance from the opening balance. */
export function buildStatement(buyerId: string, from: string, to: string, dues: InvoiceDue[], payments: Payment[]): Statement {
  type Ev = { date: string; order: number; particulars: string; kind: StatementLine['kind']; ref: string; detail: string; debit: number; credit: number }
  const ev: Ev[] = []
  for (const d of dues) {
    if (d.buyerId !== buyerId) continue
    if (Number.isFinite(d.total) && d.total > 0) ev.push({ date: d.date, order: 0, particulars: `Invoice ${d.name}`, kind: 'invoice', ref: d.name, detail: 'Transport invoice', debit: d.total, credit: 0 })
    if (d.earlierPaid > 0) ev.push({ date: d.date, order: 1, particulars: `Earlier payment on ${d.name}`, kind: 'earlier', ref: d.name, detail: 'Earlier payment', debit: 0, credit: d.earlierPaid })
  }
  for (const p of payments) {
    if (p.buyer_id !== buyerId || p.status !== 'active') continue
    const doc = p.doc_no ? ` ${p.doc_no}` : ''
    ev.push({ date: p.payment_date, order: 2, particulars: `Receipt ${p.receipt_no} · ${p.mode}${doc}`, kind: 'receipt', ref: p.receipt_no, detail: [p.mode, p.doc_no, p.bank].filter(Boolean).join(' · '), debit: 0, credit: p.amount })
  }
  ev.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
  let opening = 0
  let bal = 0
  const lines: StatementLine[] = []
  let debit = 0
  let credit = 0
  for (const e of ev) {
    if (from && e.date < from) {
      opening = round(opening + e.debit - e.credit)
      bal = opening
      continue
    }
    if (to && e.date > to) continue
    bal = round(bal + e.debit - e.credit)
    debit = round(debit + e.debit)
    credit = round(credit + e.credit)
    lines.push({ date: e.date, particulars: e.particulars, kind: e.kind, ref: e.ref, detail: e.detail, debit: e.debit, credit: e.credit, balance: bal })
  }
  return { opening, lines, debit, credit, closing: round(opening + debit - credit) }
}
