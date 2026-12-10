import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { parseCSV, downloadCSV, toCSV } from '../lib/csv'
import { errMessage } from '../lib/party'
import { UOMS } from '../lib/deals'
import type { CsvRowResult } from '../lib/bulk'
import type { CountRow } from '../api/types'
import { ImportIssues } from './ListTools'

const HEADER = ['deal', 'buyer', 'supplier', 'count', 'quantity', 'uom', 'bag weight', 'final rate', 'price basis', 'freight', 'notes'] as const
type Named = { id: string; name: string }
type Line = { count_id: string; quantity: number; uom: string; bag_weight: number | null; final_rate: number | null }

type Plan = { row: number; name: string; error?: string; deal?: { payload: Record<string, unknown>; lines: Line[] } }

/** The whole file -> one plan per deal (or the reason it cannot be made). Nothing is saved here. */
export function planDeals(text: string, ctx: { ownerId: string | null; buyers: Named[]; suppliers: Named[]; counts: CountRow[] }): Plan[] | { error: string } {
  const find = (list: Named[], label: string, t: string) => {
    const hits = list.filter((x) => x.name.trim().toLowerCase() === t.trim().toLowerCase())
    if (hits.length === 0) throw new Error(`${label} "${t}" is not in Buyers & Suppliers`)
    if (hits.length > 1) throw new Error(`${label} "${t}" matches more than one record`)
    return hits[0]!.id
  }
  const rows = parseCSV(text)
  if (rows.length < 2) return { error: 'That file has no data rows below the header.' }
  const head = (rows[0] ?? []).map((h) => h.replace(/^﻿/, '').trim().toLowerCase())
  const cell = (r: string[], c: string) => (r[head.indexOf(c)] ?? '').trim()
  const groups: { key: string; first: number; rows: { n: number; r: string[] }[] }[] = []
  rows.slice(1).forEach((r, i) => {
    if (r.every((c) => c.trim() === '')) return
    const key = cell(r, 'deal')
    const g = key ? groups.find((x) => x.key === key) : undefined
    if (g) g.rows.push({ n: i + 2, r })
    else groups.push({ key, first: i + 2, rows: [{ n: i + 2, r }] })
  })
  return groups.map((g): Plan => {
    const first = g.rows[0]!.r
    const name = `${cell(first, 'buyer') || '(no buyer)'}${g.key ? ` (deal ${g.key})` : ''}`
    try {
      const buyer = find(ctx.buyers, 'Buyer', cell(first, 'buyer'))
      const supplier = cell(first, 'supplier') ? find(ctx.suppliers, 'Supplier', cell(first, 'supplier')) : null
      const basisText = cell(first, 'price basis').toLowerCase().replace(/[\s_-]/g, '')
      if (basisText && !['exmill', 'net'].includes(basisText)) throw new Error('Price basis must be "ex mill" or "net"')
      const freight = (cell(first, 'freight') || 'excluded').toLowerCase()
      if (!['included', 'excluded'].includes(freight)) throw new Error('Freight must be "included" or "excluded"')
      const lines: Line[] = g.rows.map(({ n, r }) => {
        const t = cell(r, 'count').toLowerCase()
        const hits = ctx.counts.filter((c) => c.display_name.toLowerCase() === t || String(c.count_no ?? '').toLowerCase() === t)
        if (hits.length !== 1) throw new Error(`Row ${n}: count "${cell(r, 'count')}" ${hits.length ? 'matches more than one count' : 'is not in Counts'}`)
        const quantity = Number(cell(r, 'quantity'))
        if (!(quantity > 0)) throw new Error(`Row ${n}: quantity must be more than zero`)
        const uom = cell(r, 'uom').toUpperCase()
        if (!UOMS.some((u) => u.value === uom)) throw new Error(`Row ${n}: UOM must be one of ${UOMS.map((u) => u.value).join(', ')}`)
        const bag = cell(r, 'bag weight') ? Number(cell(r, 'bag weight')) : null
        if (uom === 'BAGS' && !(bag && bag > 0)) throw new Error(`Row ${n}: bags need a bag weight`)
        const rate = cell(r, 'final rate') ? Number(cell(r, 'final rate')) : null
        if (rate !== null && !(rate >= 0)) throw new Error(`Row ${n}: final rate must be a number, zero or more`)
        return { count_id: hits[0]!.id, quantity, uom, bag_weight: bag, final_rate: rate }
      })
      return { row: g.first, name, deal: { lines, payload: {
        buyer_id: buyer, supplier_id: supplier, price_basis: basisText === 'net' ? 'net' : 'ex_mill', freight,
        owner_id: ctx.ownerId, notes: cell(first, 'notes') || null, ...lines[0]!,
      } } }
    } catch (caught) {
      return { row: g.first, name, error: errMessage(caught, 'Could not create this deal') }
    }
  })
}


/** "Import" on Deals: a deal per CSV row, or several rows with the same "deal" value become one deal with several counts.
 *  Buyer and supplier are matched by exact name; the count by its name or number. A deal that fails is reported, the rest go on. */
export function DealImport({ ownerId, buyers, suppliers, counts, onDone }: {
  ownerId: string | null
  buyers: Named[]
  suppliers: Named[]
  counts: CountRow[]
  onDone: (text: string, kind: 'ok' | 'bad') => void | Promise<void>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<CsvRowResult[] | null>(null)

  function template() {
    const a = { deal: '1', buyer: 'Example Buyer', supplier: 'Example Mill', count: '30s Cotton', quantity: '100', uom: 'BAGS', 'bag weight': '50', 'final rate': '210', 'price basis': 'ex mill', freight: 'excluded', notes: '' }
    downloadCSV('deals-import-template.csv', toCSV(HEADER, [a, { ...a, count: '40s Cotton', quantity: '50' }]))
  }
  async function pick(file: File) {
    setBusy(true)
    setResults(null)
    let plans: ReturnType<typeof planDeals>
    try { plans = planDeals(await file.text(), { ownerId, buyers, suppliers, counts }) } catch { plans = { error: 'Could not read that file.' } }
    if ('error' in plans) { setBusy(false); await onDone(plans.error, 'bad'); return }
    const out: CsvRowResult[] = []
    for (const p of plans) {
      if (!p.deal) { out.push({ row: p.row, name: p.name, status: 'error', detail: p.error }); continue }
      try {
        const ins = await supabase.from('crm_deals').insert(p.deal.payload).select('id')
        if (ins.error || !ins.data?.[0]) throw ins.error ?? new Error('Your account cannot create deals')
        const ln = await supabase.rpc('save_deal_lines', { p_deal: (ins.data[0] as { id: string }).id, p_lines: p.deal.lines })
        if (ln.error) throw new Error(`Deal saved, but its counts were not: ${errMessage(ln.error)}`)
        out.push({ row: p.row, name: p.name, status: 'created' })
      } catch (caught) {
        out.push({ row: p.row, name: p.name, status: 'error', detail: errMessage(caught, 'Could not create this deal') })
      }
    }
    setBusy(false)
    if (input.current) input.current.value = ''
    setResults(out)
    const made = out.filter((x) => x.status === 'created').length
    const bad = out.length - made
    await onDone(`Imported ${made} deal${made === 1 ? '' : 's'}${bad ? `; ${bad} could not be imported (see Import issues)` : ''}.`, bad ? 'bad' : 'ok')
  }

  return (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f) }} />
      <button className="btn" type="button" disabled={busy} onClick={() => input.current?.click()}
        title="Add deals from a CSV file. Rows with the same 'deal' value become one deal with several counts. Buyer and supplier are matched by exact name.">
        {busy ? 'Importing…' : 'Import'}
      </button>
      <button className="btn" type="button" onClick={template}>Import template</button>
      {results && <div style={{ flexBasis: '100%' }}><ImportIssues results={results} /></div>}
    </>
  )
}
