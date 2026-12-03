/** Ctrl+K: jump to any screen the person may open, or find a record by its number or name.
 *  Screens are matched locally; records (deals, sales confirmations, leads, dispatch orders, commission invoices,
 *  buyers and suppliers) are looked up in the database as the person types, and only the kinds they may read. */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../lib/supabase'

export type Screen = { to: string; label: string; group: string; icon: string }
type Hit = { key: string; group: string; label: string; sub?: string; to: string; icon?: string }

const PAGE = 8

export default function CommandPalette({ open, onClose, screens }: { open: boolean; onClose: () => void; screens: Screen[] }) {
  const { can, canAny } = useAuth()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [records, setRecords] = useState<Hit[]>([])
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)

  // Open: remember where the focus was, clear the box, focus the input. Close: put the focus back.
  useEffect(() => {
    if (open) {
      returnTo.current = document.activeElement as HTMLElement | null
      setQ('')
      setRecords([])
      setActive(0)
      const t = setTimeout(() => inputRef.current?.focus(), 0)
      return () => clearTimeout(t)
    }
    returnTo.current?.focus?.()
    return undefined
  }, [open])

  const term = q.trim()
  const matchedScreens: Hit[] = useMemo(() => {
    const needle = term.toLowerCase()
    const list = needle ? screens.filter((s) => `${s.label} ${s.group}`.toLowerCase().includes(needle)) : screens
    return list.slice(0, needle ? PAGE : 12).map((s) => ({ key: `s:${s.to}`, group: needle ? 'Screens' : 'Go to', label: s.label, sub: s.group, to: s.to, icon: s.icon }))
  }, [term, screens])

  useEffect(() => {
    if (!open || term.length < 2) {
      setRecords([])
      setBusy(false)
      return
    }
    let alive = true
    setBusy(true)
    const like = `%${term.replace(/[%_,()]/g, ' ')}%`
    const t = setTimeout(() => {
      void (async () => {
        const jobs: Promise<Hit[]>[] = []
        const add = (p: PromiseLike<{ data: unknown }>, map: (row: never) => Hit) =>
          jobs.push(Promise.resolve(p).then(({ data }) => ((data ?? []) as never[]).map(map)).catch(() => []))
        if (can('deal.read')) {
          add(supabase.from('crm_deals').select('id,deal_no').ilike('deal_no', like).limit(5), ((d: { id: string; deal_no: string }) => ({ key: `d${d.id}`, group: 'Deals', label: d.deal_no, to: `/deals?open=${d.id}` })) as never)
        }
        if (canAny('sc.read', 'sc.manage')) {
          add(supabase.from('sales_confirmations').select('id,sc_no').ilike('sc_no', like).limit(5), ((s: { id: string; sc_no: string | null }) => ({ key: `c${s.id}`, group: 'Sales confirmations', label: s.sc_no ?? '—', to: `/sales-confirmations?open=${s.id}` })) as never)
        }
        if (canAny('lead.manage', 'lead.qualify')) {
          add(supabase.from('leads').select('id,lead_no').ilike('lead_no', like).limit(5), ((l: { id: string; lead_no: string }) => ({ key: `l${l.id}`, group: 'Leads', label: l.lead_no, to: `/leads?open=${l.id}` })) as never)
        }
        if (canAny('order.read', 'order.manage')) {
          add(supabase.from('orders').select('id,order_no').ilike('order_no', like).limit(5), ((o: { id: string; order_no: string }) => ({ key: `o${o.id}`, group: 'Dispatch and Billing', label: o.order_no, to: `/orders?open=${o.id}` })) as never)
          add(supabase.from('commission_invoices').select('id,invoice_no').ilike('invoice_no', like).limit(5), ((i: { id: string; invoice_no: string | null }) => ({ key: `i${i.id}`, group: 'Commission invoices', label: i.invoice_no ?? '—', to: '/commission-invoices' })) as never)
        }
        if (canAny('buyer.manage', 'mill.manage', 'lead.manage', 'lead.qualify', 'deal.read')) {
          add(supabase.from('buyer_master').select('id,name').ilike('name', like).limit(5), ((b: { id: string; name: string }) => ({ key: `b${b.id}`, group: 'Buyers', label: b.name, to: '/master-data/buyers-suppliers' })) as never)
          add(supabase.from('supplier_master').select('id,name').ilike('name', like).limit(5), ((s: { id: string; name: string }) => ({ key: `p${s.id}`, group: 'Suppliers', label: s.name, to: '/master-data/buyers-suppliers' })) as never)
        }
        const all = (await Promise.all(jobs)).flat()
        if (alive) {
          setRecords(all)
          setBusy(false)
        }
      })()
    }, 200)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [open, term, can, canAny])

  const hits = useMemo(() => [...matchedScreens, ...records], [matchedScreens, records])
  useEffect(() => setActive(0), [term])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, hits.length])

  if (!open) return null

  function go(h: Hit | undefined) {
    if (!h) return
    onClose()
    navigate(h.to)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, hits.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      go(hits[active])
    } else if (e.key === 'Tab') {
      e.preventDefault() // the box and the list are one control: arrows move, Enter chooses
    }
  }

  // group headings between runs of the same group
  let lastGroup = ''
  return (
    <div className="cmdk-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Search and jump to">
        <div className="cmdk-input">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14M20 20l-4-4" /></svg>
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={hits[active] ? `cmdk-${hits[active].key}` : undefined}
            aria-label="Search screens, deals, confirmations, leads, orders, invoices, buyers and suppliers"
            placeholder="Search a screen, or a deal, SC, lead, order, invoice or party…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmdk-list" id="cmdk-list" role="listbox" ref={listRef}>
          {hits.length === 0 && !busy && <p className="cmdk-empty">{term.length < 2 ? 'Type to search.' : `Nothing found for “${term}”.`}</p>}
          {hits.map((h, i) => {
            const heading = h.group !== lastGroup ? h.group : null
            lastGroup = h.group
            return (
              <div key={h.key}>
                {heading && <div className="cmdk-group" role="presentation">{heading}</div>}
                <button
                  type="button"
                  role="option"
                  id={`cmdk-${h.key}`}
                  tabIndex={-1}
                  aria-selected={i === active}
                  className={i === active ? 'cmdk-item on' : 'cmdk-item'}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(h)}
                >
                  {h.icon ? (
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={h.icon} /></svg>
                  ) : (
                    <span className="cmdk-dot" aria-hidden="true" />
                  )}
                  <span className="cmdk-label">{h.label}</span>
                  {h.sub && <span className="cmdk-sub">{h.sub}</span>}
                </button>
              </div>
            )
          })}
          {busy && <p className="cmdk-empty">Searching…</p>}
        </div>
        <div className="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
      </div>
    </div>
  )
}
