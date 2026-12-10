/** Transport Invoice, read live from the monday.com "Transport Invoice" board
 *  (5027015093): every column of the board, in monday's order.
 *
 *  "+ New entry" opens a pop-up laid out like the board's monday Creation
 *  Form: "Transport Invoice Details" (Name, the trip, Date, Business Unit,
 *  Type, Bag Weight, Lr. No./Date, Mill Bill No., Rate and the two calculated
 *  fields) and "Remarks". Total Weight and Total Amount are worked out as on
 *  monday:
 *    Total Weight = No. Of Bags (from the trip) x Bag Weight
 *    Total Amount = Rate x No. Of Bags (Type Bag) or Rate x Total Weight (Type Kg) */

import { useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { Drawer } from '../components/Drawer'
import { MondayBoardPage, type BoardData, type Column, type Item } from '../components/MondayBoard'
import { BOARD_IDS, MODIFIED_BY, MODIFIED_COLUMN, createInvoiceTask, createItem, updateItem, withCreators, type Loaded } from '../lib/boards'
import { FieldInput, cellToValue, columnValue, findColumn, norm, type Value } from '../components/mondayForm'
import { FreightInvoiceView } from '../components/FreightInvoice'
import { buyerOfOrder, withPaymentColumns } from '../lib/transportPayments'
import { TransportPaymentsView } from './TransportPayments'

/* ---- the creation form, as on monday ---- */

interface FieldDef { key: string; titles: string[]; prefer?: string[]; calc?: 'weight' | 'amount'; label?: string }
interface SectionDef { title: string; fields: FieldDef[]; startOpen?: boolean }

const fd = (key: string, prefer?: string[], titles?: string[]): FieldDef => ({ key, titles: titles ?? [key], prefer })
const N = ['numbers']
const TRIP_KEY = 'Transporter Type Details'

const SECTIONS: SectionDef[] = [
  {
    title: 'Transport Invoice Details',
    startOpen: true,
    fields: [
      // the invoice's name is its KT INV. NO., allocated automatically
      { ...fd('Name', ['name']), label: 'KT INV. NO.' },
      fd(TRIP_KEY, ['board_relation']),
      fd('Date', ['date']),
      fd('Business Units', ['board_relation']),
      fd('Type', ['status']),
      fd('Bag Weight', N),
      fd('Lr. No./Date', ['date'], ['Lr. No./Date', 'Lr. No/Date', 'Lr No/Date', 'LR No./Date']),
      { ...fd('Total Weight', ['formula', 'numbers']), calc: 'weight' },
      fd('Mill Bill No.', ['numbers', 'text'], ['Mill Bill No.', 'Mill Bill No']),
      fd('Rate', N),
      { ...fd('Total Amount', ['formula', 'numbers']), calc: 'amount' },
    ],
  },
  { title: 'Remarks', fields: [fd('Remarks', ['long_text'])] },
]

/** No. of bags of a trip, from the Transporter Type Details record. */
const BAGS_TITLES = ['No Of Bags', 'No. Of Bags', 'Number of Bags']

const num = (t: string | undefined) => {
  const n = parseFloat((t ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : NaN
}
const show = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '')

const KT_TITLES = ['KT INV. NO.', 'KT INV NO', 'KT Invoice No']

/** The next KT INV. NO.: one more than the highest number in use (in the
 *  KT INV. NO. column or the invoice names, e.g. "TI - 020"), as "TI - 021". */
function nextKt(data: BoardData): string {
  const kt = findColumn(data.columns, KT_TITLES, ['text', 'numbers'])
  // a deleted invoice that was linked keeps its number
  let max = (data as Partial<Loaded>).usedNumber ?? 0
  for (const it of data.items) {
    for (const t of [kt ? it.values[kt.id]?.text : '', it.name]) {
      const m = /(\d+)\s*$/.exec((t ?? '').trim())
      const n = m ? parseInt(m[1]!, 10) : NaN
      if (Number.isFinite(n) && n > max && n < 100000) max = n
    }
  }
  return `TI - ${String(max + 1).padStart(3, '0')}`
}

/* ---- screen ---- */

const isPersonCol = (c: Column) => c.type === 'people' && norm(c.title) === 'person'

/** The Filter entries beside Type and Payment Status: Person, Modified By, the
 *  Created Date range, From and To. */
function tiFilters(data: BoardData) {
  const cols = data.columns
  const text = (col: Column | undefined) => (it: Item) => (col ? it.values[col.id]?.text ?? '' : '')
  const person = cols.find(isPersonCol)
  const created = findColumn(cols, ['Date', 'Created Date'], ['date'])
  const from = findColumn(cols, ['From']) ?? findColumn(cols, ['From Alt.', 'From Alt'])
  const to = findColumn(cols, ['To']) ?? findColumn(cols, ['Buyer/To', 'Buyer/ To', 'Buyer To'])
  const list: { name: string; label: string; kind?: 'list' | 'from' | 'to'; get: (it: Item) => string }[] = []
  if (person) list.push({ name: 'x-person', label: 'Person', get: text(person) })
  list.push({ name: 'x-modified', label: 'Modified By', get: (it) => it.values[MODIFIED_BY]?.text ?? '' })
  if (created) {
    list.push({ name: 'x-from-date', label: 'From date', kind: 'from', get: text(created) })
    list.push({ name: 'x-to-date', label: 'To date', kind: 'to', get: text(created) })
  }
  if (from) list.push({ name: 'x-from', label: 'From', get: text(from) })
  if (to) list.push({ name: 'x-to', label: 'To', get: text(to) })
  return list
}

export default function TransportInvoices() {
  const { can } = useAuth()
  const [formOpen, setFormOpen] = useState(false)

  return (
    <MondayBoardPage
      board="transport_invoice"
      title="Transport Invoice"
      subtitle="Freight invoices raised for trips."
      headers={{ Item: 'KT INV. NO.', Date: 'Created Date' }}
      // the board's own KT INV. NO. column repeats the first column, so the table hides it
      // (it is still saved and the Freight Invoice PDF still reads it)
      // Modified By sits right after Person
      arrange={(cols) => {
        const shown = cols.filter((c) => c.type === 'name' || !KT_TITLES.map(norm).includes(norm(c.title)))
        const at = shown.findIndex(isPersonCol)
        return at < 0 ? [...shown, MODIFIED_COLUMN] : [...shown.slice(0, at + 1), MODIFIED_COLUMN, ...shown.slice(at + 1)]
      }}
      // Amount Paid, Balance Pending and Payment Status, from Transport Payments; Person from who created the row
      enrich={async (d) => withCreators(await withPaymentColumns(d))}
      extraFilters={tiFilters}
      // each row's Actions: Edit (this form, filled in) and Delete
      editForm={
        can('order.manage')
          ? (item, data, close, saved) => <CreationForm data={data} item={item} onClose={close} onSaved={saved} />
          : undefined
      }
      // Filter: Type and Payment Status (not Mode of Payment or Whatsapp Message)
      filterable={(c) => !['modeofpayment', 'whatsappmessage'].includes(norm(c.title))}
      tabs={[
        { label: 'Freight Invoice', render: (data, reload) => <FreightInvoiceView data={data} reload={reload} /> },
        // payments against these invoices; saving one refreshes the main table's paid columns
        { label: 'Transport Payments', render: (_data, reload) => <TransportPaymentsView onChange={reload} /> },
      ]}
      action={(data, reload) => (
        <>
          {can('order.manage') && (
            <button className="btn primary" type="button" onClick={() => setFormOpen(true)} disabled={!data}>
              + New entry
            </button>
          )}
          {formOpen && data && (
            <CreationForm
              data={data}
              onClose={() => setFormOpen(false)}
              onSaved={() => {
                setFormOpen(false)
                reload()
              }}
            />
          )}
        </>
      )}
    />
  )
}

/* ---- the pop-up ---- */

function CreationForm({ data, item, onClose, onSaved }: { data: BoardData; item?: Item; onClose: () => void; onSaved: () => void }) {
  return (
    <div className="ttd-modal">
      <Drawer title={item ? `Edit Transport Invoice · ${item.name}` : 'New Transport Invoice'} onClose={onClose}>
        <FormBody data={data} item={item} onSaved={onSaved} onCancel={onClose} />
      </Drawer>
    </div>
  )
}

/* ---- the form itself ---- */

function FormBody({ data, item, onSaved, onCancel }: { data: BoardData; item?: Item; onSaved: (name: string, note?: string) => void; onCancel?: () => void }) {
  const { columns, linked } = data
  const sections = useMemo(
    () => SECTIONS.map((s) => ({ ...s, fields: s.fields.map((f) => ({ ...f, col: findColumn(columns, f.titles, f.prefer) })) })),
    [columns],
  )
  const kt = useMemo(() => nextKt(data), [data])
  const ktCol = useMemo(() => findColumn(columns, KT_TITLES, ['text', 'numbers']), [columns])
  const [values, setValues] = useState<Record<string, Value>>(() => {
    if (!item) return { Name: { text: kt } }
    // Edit: the row's saved values (the calculated fields are worked out again)
    const out: Record<string, Value> = { Name: { text: item.name } }
    for (const s of sections) {
      for (const f of s.fields) {
        if (f.key === 'Name' || f.calc || !f.col) continue
        const v = cellToValue(f.col, item.values[f.col.id])
        if (v) out[f.key] = v
      }
    }
    // the trip: the invoice's "link to Transporter Type Details" when the trip field is empty
    if (!out[TRIP_KEY]) {
      const back = columns.find((c) => c.type === 'board_relation' && norm(c.title) === 'linktotransportertypedetails')
      const id = back ? item.values[back.id]?.ids?.[0] : undefined
      if (id) out[TRIP_KEY] = { id }
    }
    return out
  })
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(SECTIONS.map((s) => [s.title, !!s.startOpen])))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const set = (key: string, v: Value) => setValues((p) => ({ ...p, [key]: { ...p[key], ...v } }))

  // No. of bags of the chosen trip
  const tripCol = sections[0]?.fields.find((f) => f.key === TRIP_KEY)?.col
  const trip = tripCol && values[TRIP_KEY]?.id ? (linked[tripCol.id] ?? []).find((l) => l.id === values[TRIP_KEY]?.id) : undefined
  const bagsTitle = trip ? Object.keys(trip.values).find((t) => BAGS_TITLES.map(norm).includes(norm(t))) : undefined
  const bags = trip && bagsTitle ? num(trip.values[bagsTitle]?.text) : NaN

  const bagWeight = num(values['Bag Weight']?.text)
  const rate = num(values.Rate?.text)
  const type = norm(values.Type?.text ?? '')
  const totalWeight = bags * bagWeight
  const totalAmount = type === 'bag' ? rate * bags : type === 'kg' ? rate * totalWeight : NaN

  const calcText = (c: 'weight' | 'amount') => show(c === 'weight' ? totalWeight : totalAmount)
  const calcHint = (c: 'weight' | 'amount') => {
    if (!trip) return 'Pick a Transporter Type Details to get its No. Of Bags'
    if (!Number.isFinite(bags)) return 'The chosen trip has no No. Of Bags'
    if (c === 'weight') return `No. Of Bags (${bags}) × Bag Weight`
    if (type === 'bag') return `Rate × No. Of Bags (${bags})`
    if (type === 'kg') return 'Rate × Total Weight'
    return 'Choose a Type (Kg or Bag)'
  }

  async function save() {
    const name = values.Name?.text?.trim() || kt
    if (!name) {
      setError('Name is required.')
      return
    }
    const cv: Record<string, unknown> = {}
    const formCols: string[] = []
    for (const s of sections) {
      for (const f of s.fields) {
        if (!f.col || f.col.type === 'name' || f.col.type === 'formula') continue
        formCols.push(f.col.id)
        // a calculated field stored as a plain number on monday: send the worked-out value
        const v = f.calc ? columnValue(f.col, { text: calcText(f.calc) }) : columnValue(f.col, values[f.key])
        if (v !== undefined) cv[f.col.id] = v
      }
    }
    // the KT INV. NO. column holds the same number as the name
    if (ktCol && ktCol.type !== 'name') cv[ktCol.id] = ktCol.type === 'numbers' ? name.replace(/\D/g, '') : name
    // the trip's side of the link: "link to Transporter Type Details" is the
    // two-way partner of the trip's "Transport Invoice" column, so the trip
    // gets this invoice too (and its Transport Invoice checkbox ticks on monday)
    const tripId = values[TRIP_KEY]?.id
    const backLink = columns.find((c) => c.type === 'board_relation' && norm(c.title) === 'linktotransportertypedetails')
    if (tripId && backLink) {
      cv[backLink.id] = { item_ids: [tripId] }
      formCols.push(backLink.id)
    }
    // the invoice's Sales Confirmation is its trip's (which is the trip's
    // dispatch's), so Driver Contact Phone, Vehicle Number and Transporter
    // Name read the app's own Sales Confirmation
    const scCol = columns.find((c) => c.type === 'board_relation' && norm(c.title) === 'salesconfirmation')
    const tripScIds = trip?.values['Sales Confirmation']?.ids ?? []
    if (scCol && tripScIds.length && !cv[scCol.id]) {
      cv[scCol.id] = { item_ids: tripScIds }
      formCols.push(scCol.id)
    }
    setBusy(item ? 'Saving…' : 'Submitting…')
    setError(null)
    try {
      // the invoice's buyer (Buyer/to) is its trip's Dispatch and Billing buyer, for
      // Transport Payments and the statement of accounts
      const buyerCol = columns.find((c) => c.type === 'board_relation' && norm(c.title) === 'buyerto')
      if (buyerCol && !cv[buyerCol.id]) {
        const orderRef = (trip?.values['Dispatch and Billing']?.ids ?? []).find((i) => i.startsWith('ord-'))
        const buyerId = await buyerOfOrder(orderRef).catch(() => null)
        if (buyerId) {
          cv[buyerCol.id] = { item_ids: [`by-${buyerId}`] }
          formCols.push(buyerCol.id)
        }
      }
      if (item) {
        // Edit: save the changes (Modified By becomes the signed-in person); no new freight task
        await updateItem(BOARD_IDS.transport_invoice, item.id, name, cv, formCols, data as Loaded)
        onSaved(name)
        return
      }
      const { id } = await createItem(BOARD_IDS.transport_invoice, name, cv, data as Loaded)
      // monday's automation: the invoice's Transport Freight Invoice task, now a real task in Tasks
      setBusy('Submitting…')
      let note = ''
      try {
        // the buyer is matched by name from the trip's buyer (or the invoice's own Buyer/to); the amount is the worked-out Total Amount
        const tripBuyerTitle = trip ? Object.keys(trip.values).find((t) => ['buyer', 'buyerto', 'buyername', 'buyers'].includes(norm(t))) : undefined
        const buyerName = tripBuyerTitle ? trip?.values[tripBuyerTitle]?.text : undefined
        note = (await createInvoiceTask(id, name, { amount: totalAmount, buyerName })).note
      } catch (e) {
        note = ` The freight task could not be created (${e instanceof Error ? e.message : 'unknown error'}).`
      }
      onSaved(name, note)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
      setBusy(null)
    }
  }

  return (
    <>
        {error && <div className="alert"><span>{error}</span></div>}

        {sections.map((s) => {
          const isOpen = !!open[s.title]
          return (
            <section key={s.title} className="ttd-acc">
              <button type="button" className="ttd-acc-head" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [s.title]: !isOpen }))}>
                {s.title}
                <svg viewBox="0 0 24 24" aria-hidden="true" className={isOpen ? 'ttd-acc-chev up' : 'ttd-acc-chev'}><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {isOpen && (
                <div className="ttd-grid ttd-acc-body">
                  {s.fields.map((f) => {
                    const id = `ti-f-${norm(f.key)}`
                    const label = f.label ?? f.col?.title ?? f.key
                    return (
                      <div className="field ttd-field" key={f.key}>
                        <label htmlFor={id}>{label}</label>
                        {f.calc ? (
                          <input id={id} value={calcText(f.calc)} placeholder="(Calculated field)" readOnly />
                        ) : (
                          <FieldInput
                            id={id}
                            fieldKey={label}
                            col={f.col}
                            value={values[f.key] ?? {}}
                            readOnly={f.key === 'Name'}
                            options={f.col ? linked[f.col.id] ?? [] : []}
                            onChange={(nv) => set(f.key, nv)}
                            // the trip: type into the field itself to search
                            inline={f.key === TRIP_KEY}
                            // Date and Lr. No./Date take a time too, as on monday
                            withTime={f.key === 'Date' || f.key === 'Lr. No./Date'}
                          />
                        )}
                        <p className="field-hint">
                          {f.calc ? calcHint(f.calc) : f.key === 'Name' ? 'Allocated automatically' : f.col ? `Type: ${f.col.type}` : 'Not on the board, not saved'}
                        </p>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )
        })}

        <div className="drawer-actions">
          <button className="btn primary" type="button" onClick={() => void save()} disabled={!!busy}>
            {busy ?? (item ? '✓ Save Changes' : 'Submit')}
          </button>
          {item ? (
            <button className="btn ghost" type="button" onClick={onCancel} disabled={!!busy}>Cancel</button>
          ) : (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              setValues({ Name: { text: kt } })
              setError(null)
            }}
            disabled={!!busy}
          >
            Clear Form
          </button>
          )}
        </div>
    </>
  )
}

