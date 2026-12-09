import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { importCsvFile, type CsvRow, type CsvRowResult } from '../lib/bulk'
import { downloadCSV, toCSV } from '../lib/csv'
import { isMobile } from '../lib/party'
import { LEAD_STATUSES, LEAD_UOMS } from '../api/types'
import { ImportIssues } from './ListTools'

const HEADER = ['name', 'status', 'lead source', 'contact person', 'phone', 'station', 'quantity', 'uom', 'expected rate', 'remarks'] as const

/** One CSV row -> the lead to insert; throws a sentence a person can act on. */
export function leadFromRow(r: CsvRow, ownerId: string | null) {
  const name = r.get('name')
  if (!name) throw new Error('Name is required')
  const statusText = r.get('status').toLowerCase()
  const status = statusText ? LEAD_STATUSES.find((s) => s.label.toLowerCase() === statusText || s.value === statusText)?.value : 'new'
  if (!status) throw new Error(`Status "${r.get('status')}" is not one of: ${LEAD_STATUSES.map((s) => s.label).join(', ')}`)
  const phone = r.get('phone').replace(/^\+?91/, '').replace(/[\s-]/g, '')
  if (phone && !isMobile(phone)) throw new Error('Phone must be a 10-digit Indian mobile number')
  const uom = r.get('uom').toUpperCase()
  if (uom && !(LEAD_UOMS as readonly string[]).includes(uom)) throw new Error(`UOM "${r.get('uom')}" is not one of: ${LEAD_UOMS.join(', ')}`)
  const quantity = r.get('quantity') ? Number(r.get('quantity')) : null
  if (quantity !== null && !(quantity > 0)) throw new Error('Quantity must be more than zero')
  if (quantity !== null && !uom) throw new Error('A quantity needs a UOM')
  const rate = r.get('expected rate') ? Number(r.get('expected rate')) : null
  if (rate !== null && !(rate >= 0)) throw new Error('Expected rate must be a number, zero or more')
  return {
    lead_type: 'new', party_role: 'buyer', party_name: name, status,
    lead_source: r.get('lead source') || null, contact_person: r.get('contact person') || null,
    mobile_cc: '+91', mobile: phone || null, station: r.get('station') || null,
    quantity, uom: uom || null, expected_rate: rate, remarks: r.get('remarks') || null,
    sales_staff_id: ownerId,
  }
}

/** "Import" on Leads: one lead per CSV row, owned by the person importing. A bad row is reported, never blocks the rest. */
export function LeadImport({ ownerId, onDone }: {
  ownerId: string | null
  onDone: (text: string, kind: 'ok' | 'bad') => void | Promise<void>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<CsvRowResult[] | null>(null)

  function template() {
    const sample = { name: 'Example Textiles', status: 'New Lead', 'lead source': 'Referral', 'contact person': 'A. Kumar', phone: '9876543210', station: 'Surat', quantity: '500', uom: 'KG', 'expected rate': '210', remarks: '' }
    downloadCSV('leads-import-template.csv', toCSV(HEADER, [sample]))
  }

  async function pick(file: File) {
    setBusy(true)
    setResults(null)
    const out = await importCsvFile(file, (r) => r.get('name'), async (r) => {
      const payload = leadFromRow(r, ownerId)
      const { error } = await supabase.from('leads').insert(payload)
      if (error) throw error
    })
    setBusy(false)
    if (input.current) input.current.value = ''
    if ('error' in out) { await onDone(out.error, 'bad'); return }
    setResults(out.results)
    const made = out.results.filter((x) => x.status === 'created').length
    const bad = out.results.length - made
    await onDone(`Imported ${made} lead${made === 1 ? '' : 's'}${bad ? `; ${bad} row${bad === 1 ? '' : 's'} could not be imported (see Import issues)` : ''}.`, bad ? 'bad' : 'ok')
  }

  return (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f) }} />
      <button className="btn" type="button" disabled={busy} onClick={() => input.current?.click()} title="Add leads from a CSV file. Columns: name, status, lead source, contact person, phone, station, quantity, uom, expected rate, remarks.">
        {busy ? 'Importing…' : 'Import'}
      </button>
      <button className="btn" type="button" onClick={template}>Import template</button>
      {results && <div style={{ flexBasis: '100%' }}><ImportIssues results={results} /></div>}
    </>
  )
}
