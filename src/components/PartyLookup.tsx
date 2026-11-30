import type { ReactNode } from 'react'
import type { MirrorParty } from './board/mirrors'
import { commTerms } from '../lib/deals'
import { useProfileNames } from './PartyExtras'

/** One read-only detail of a party: [label, value, takes the full width]. */
export type PartyRow = [string, ReactNode, boolean?]

/** A party's details as read-only boxes in the form's own field style, under the party's dropdown. Every detail
 *  is shown, in the same order for the buyer and the supplier, and is simply blank when it is not on file, so
 *  the two sides line up. `name` is empty when no party is picked yet: all boxes are blank then. */
export function PartyCard({ title, name, rows }: { title: string; name: string; rows: PartyRow[] }) {
  const empty = (v: ReactNode) => v === null || v === undefined || v === '' || v === '—'
  return (
    <div className="pfields" role="group" aria-label={name ? `${title} ${name}: details from Buyers & Suppliers` : `${title} details`}>
      {/* shown only when buyer and supplier stack (a phone): says whose details these are */}
      <div className="pf-head" aria-hidden="true">{title}{name ? <strong> · {name}</strong> : null}</div>
      {rows.map(([k, v, wide]) => (
        <div key={k} className={`pf${wide ? ' pf-wide' : ''}`}>
          <span className="pf-label">{k}</span>
          <div className={`pf-box${empty(v) ? ' empty' : ''}${wide ? ' wrap' : ''}`} title={typeof v === 'string' ? v : undefined}>{empty(v) ? null : v}</div>
        </div>
      ))}
    </div>
  )
}

/** Read-only details from the party master (monday's mirror columns on the Deals board). No party yet: blank boxes. */
export function PartyLookup({ title, p, unit }: { title: string; p: MirrorParty | undefined; unit?: string }) {
  const comm = p ? commTerms(p.commission_basis ?? null, p.commission_value ?? null) : null
  const names = useProfileNames()
  return (
    <PartyCard title={title} name={p?.name ?? ''} rows={[
      ['GST', p?.gst ? <span className="mono">{p.gst}</span> : null],
      ['PAN', p?.pan ? <span className="mono">{p.pan}</span> : null],
      ['Contact person 1', p ? [p.contact_person, p.mobile ? `+91 ${p.mobile}` : ''].filter(Boolean).join(' · ') || null : null],
      ['Contact person 2', p ? [p.contact_2_name, p.contact_2_mobile ? `+91 ${p.contact_2_mobile}` : ''].filter(Boolean).join(' · ') || null : null],
      ['Messenger', p?.messenger_id ? names[p.messenger_id] ?? null : null],
      ['Business unit', p ? unit ?? null : null],
      ['Commission', comm, true],
      ['Office address', p?.address ?? null, true],
      ['Mill / delivery address', p?.mill_address ?? null, true],
    ]} />
  )
}
