/** Leads (T-009 record) and Qualify Lead (T-011).
 *
 *  A lead is an inquiry: who is asking (buyer / supplier / both), what yarn
 *  count and how much. Qualifying a lead is the gate before it can become a
 *  deal, and the rules are enforced by a trigger in the database, so this
 *  screen can only ever *attempt* a qualification:
 *
 *    - a count is selected and a quantity is entered
 *    - Party Role = Buyer    -> the party is in the Buyer Master
 *    - Party Role = Supplier -> the party is in the Supplier Master
 *    - Party Role = Both     -> both
 *
 *  If the party is not in a master yet, the Qualify panel lets the user
 *  create the master record there and then, with its required fields. */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { LEAD_ROLES, LEAD_STATUSES, LEAD_UOMS } from '../api/types'
import { uomLabel } from '../lib/deals'
import type { Activity, CountRow, Lead, LeadRole, LeadStatus, Station } from '../api/types'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ActivityPanel } from '../components/PartyExtras'
import { LeadQuotationPage } from '../components/LeadQuotation'
import { BoardTabs } from '../components/board/BoardTabs'
import { LeadDocuments } from '../components/LeadDocuments'
import { LeadFormModal } from '../components/LeadFormModal'
import { LeadSubitems, type SubLine } from '../components/LeadSubitems'
import { RowActionMenu, type RowAction } from '../components/RowActionMenu'
import { ConfirmDialog, DeleteConfirmDialog } from '../components/ConfirmDialog'
import { useAuth } from '../auth/AuthProvider'
import { Loading } from '../components/Loading'
import { Drawer } from '../components/Drawer'
import { Field } from '../components/PartyForms'
import { useSelection } from '../components/ListTools'
import { Board, StatusPill, useStoredState, type BoardColumn, type BoardGroup } from '../components/board/Board'
import { bulkDelete, deleteSummary } from '../lib/bulk'
import { GridPager, GridToolbar, usePaging, type FilterDef } from '../components/GridKit'
import { errMessage, numOrNull } from '../lib/party'
import { formatDate, formatDateTime } from '../lib/format'

type StaffOption = { id: string; name: string }
type Editing = { mode: 'create' } | { mode: 'edit'; lead: Lead } | null
type Banner = { kind: 'ok' | 'bad'; text: string } | null

/** Board groups, one per lead status, coloured like the other boards. */
const LEAD_GROUPS: BoardGroup[] = [
  { value: 'new', label: 'New Leads', tone: 'blue' },
  { value: 'contacted', label: 'Contacted', tone: 'orange' },
  { value: 'qualified', label: 'Qualified', tone: 'green' },
  { value: 'lost', label: 'Disqualified', tone: 'red' },
]

function statusLabel(status: LeadStatus): string {
  return LEAD_STATUSES.find((s) => s.value === status)?.label ?? status
}

function roleLabel(role: LeadRole): string {
  return LEAD_ROLES.find((r) => r.value === role)?.label ?? role
}

export default function Leads() {
  const { can, me } = useAuth()
  const canManage = can('lead.manage')
  const canQualify = can('lead.qualify')

  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [counts, setCounts] = useState<CountRow[]>([])
  const [subLines, setSubLines] = useState<SubLine[]>([])
  const [supplierNames, setSupplierNames] = useState<Map<string, string>>(new Map())
  const [stations, setStations] = useState<Station[]>([])
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [editing, setEditing] = useState<Editing>(null)
  const [params, setParams] = useSearchParams()
  const openId = params.get('open')
  const [editLead, setEditLead] = useState<Lead | null>(null)
  const [tab, setTab] = useState<'table' | 'quotation'>('table')
  const [quoteLeadId, setQuoteLeadId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Lead | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [qualifying, setQualifying] = useState<Lead | null>(null)
  const [dealPrompt, setDealPrompt] = useState<{ id: string; lead_no: string } | null>(null)
  const [dealBusy, setDealBusy] = useState(false)
  const navigate = useNavigate()

  async function createDeal() {
    if (!dealPrompt) return
    setDealBusy(true)
    const { data, error } = await supabase.rpc('convert_lead_to_deal', { p_lead: dealPrompt.id })
    setDealBusy(false)
    if (error) {
      setDealPrompt(null)
      setBanner({ kind: 'bad', text: errMessage(error, 'Could not create the deal') })
      return
    }
    setDealPrompt(null)
    navigate(`/deals?open=${data as string}`)
  }
  /** The lead group (status) whose tab is open inside Main table. */
  const [group, setGroup] = useState<LeadStatus>('new')
  const [ownerFilter, setOwnerFilter] = useStoredState('leads.owner', '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [search, setSearch] = useState('')
  const [banner, setBanner] = useState<Banner>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [leadRes, countRes, staffRes, stationRes, subRes, supRes] = await Promise.all([
      supabase.from('leads').select('*').order('created_at', { ascending: false }),
      supabase.from('count_master').select('*').order('count_no').order('display_name'),
      supabase.from('profiles').select('id, name').eq('is_active', true).order('name'),
      supabase.from('station_master').select('*').order('name'),
      supabase.from('lead_quote_lines').select('lead_id, line_no, count_id, supplier_id, rate, created_by, created_at').order('line_no'),
      supabase.from('supplier_master').select('id, name'),
    ])
    setSubLines((subRes.data ?? []) as SubLine[])
    setSupplierNames(new Map(((supRes.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name])))
    setStations((stationRes.data ?? []) as Station[])
    if (leadRes.error) {
      setBanner({ kind: 'bad', text: errMessage(leadRes.error, 'Could not load leads') })
      setLeads([])
    } else {
      setLeads((leadRes.data ?? []) as Lead[])
    }
    setCounts((countRes.data ?? []) as CountRow[])
    setStaff((staffRes.data ?? []) as StaffOption[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // /leads?open=<id> (a reminder notification or the automation log): open that lead's details
  useEffect(() => {
    if (!openId || !leads) return
    const hit = leads.find((l) => l.id === openId)
    if (hit) setEditing({ mode: 'edit', lead: hit })
    setParams({}, { replace: true })
  }, [openId, leads, setParams])

  const countById = useMemo(() => new Map(counts.map((c) => [c.id, c])), [counts])
  const subsByLead = useMemo(() => {
    const m = new Map<string, SubLine[]>()
    for (const s of subLines) m.set(s.lead_id, [...(m.get(s.lead_id) ?? []), s])
    return m
  }, [subLines])
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s.name])), [staff])

  /** Adds a station to the Station Master when it is new (case-insensitive).
   *  Returns the spelling to store on the lead. */
  async function ensureStation(raw: string): Promise<string> {
    const name = raw.trim().replace(/\s+/g, ' ')
    if (!name) return ''
    const known = stations.find((st) => st.name.toLowerCase() === name.toLowerCase())
    if (known) return known.name
    const { data, error } = await supabase.from('station_master').insert({ name }).select('*').maybeSingle()
    if (error) {
      if (error.code === '23505') {
        const again = await supabase.from('station_master').select('*').ilike('name', name).maybeSingle()
        if (again.data) {
          setStations((prev) => (prev.some((x) => x.id === again.data.id) ? prev : [...prev, again.data as Station]))
          return (again.data as Station).name
        }
        return name
      }
      throw error
    }
    if (data) setStations((prev) => [...prev, data as Station].sort((a, b) => a.name.localeCompare(b.name)))
    return name
  }

  const matching = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (leads ?? []).filter((l) => {
      if (ownerFilter && l.sales_staff_id !== ownerFilter) return false
      if (!q) return true
      const count = l.count_id ? countById.get(l.count_id)?.display_name ?? '' : ''
      return (
        l.lead_no.toLowerCase().includes(q) ||
        l.party_name.toLowerCase().includes(q) ||
        (l.contact_person ?? '').toLowerCase().includes(q) ||
        (l.station ?? '').toLowerCase().includes(q) ||
        count.toLowerCase().includes(q)
      )
    })
  }, [leads, ownerFilter, search, countById])
  const groupCount = useMemo(() => {
    const n = new Map<string, number>()
    for (const l of matching) n.set(l.status, (n.get(l.status) ?? 0) + 1)
    return n
  }, [matching])
  const shown = useMemo(() => matching.filter((l) => l.status === group), [matching, group])
  const paging = usePaging(shown, [group, ownerFilter, search].join('|'))
  const activeGroup = LEAD_GROUPS.find((g) => g.value === group) ?? LEAD_GROUPS[0]!
  const ownerFilters: FilterDef[] = [
    {
      name: 'owner',
      label: 'Owner',
      allLabel: 'All owners',
      options: [
        ...(me ? [{ value: me.id, label: 'My leads' }] : []),
        ...staff.filter((p) => p.id !== me?.id).map((p) => ({ value: p.id, label: p.name })),
      ],
    },
  ]

  const selection = useSelection(useMemo(() => shown.map((l) => l.id), [shown]))

  async function deleteSelected() {
    setBusy(true)
    setBanner(null)
    const names = new Map((leads ?? []).map((l) => [l.id, l.lead_no]))
    const result = await bulkDelete('leads', selection.chosen)
    setBanner(deleteSummary('lead', 'leads', result, (id) => names.get(id) ?? id))
    selection.clear()
    await load()
    setBusy(false)
  }

  function openQuotation(l: Lead) {
    setEditing(null)
    setQuoteLeadId(l.id)
    setTab('quotation')
  }

  async function deleteLead() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    // the lead's files and quotation PDFs live in storage; remember them to clear after the delete
    const [docs, quotes] = await Promise.all([
      supabase.from('lead_documents').select('storage_path').eq('lead_id', deleting.id),
      supabase.from('lead_quotations').select('storage_path').eq('lead_id', deleting.id),
    ])
    const { data, error } = await supabase.from('leads').delete().eq('id', deleting.id).select('id')
    setDeleteBusy(false)
    if (error || !data || data.length === 0) {
      setDeleteError(error ? errMessage(error, 'Could not delete this lead') : 'Your account cannot delete this lead.')
      return
    }
    const paths = (rows: { data: unknown }) => ((rows.data ?? []) as { storage_path: string | null }[]).map((r) => r.storage_path).filter((p): p is string => !!p)
    if (paths(docs).length) void supabase.storage.from('lead-documents').remove(paths(docs))
    if (paths(quotes).length) void supabase.storage.from('lead-quotations').remove(paths(quotes))
    setBanner({ kind: 'ok', text: `${deleting.lead_no} deleted.` })
    setDeleting(null)
    await load()
  }

  if (!leads) return <Loading label="Loading leads" />

  // a lead that has become a deal is read-only (the database refuses changes to it)
  const lockedIds = new Set(leads.filter((l) => l.converted_deal_id).map((l) => l.id))


  /** Row Actions, in the Pharma ERP order: read, edit, status moves, destructive last.
   *  An item that cannot be used stays visible with the reason. */
  function actionsFor(l: Lead): RowAction[] {
    const converted = Boolean(l.converted_deal_id)
    const open = (l.status === 'new' || l.status === 'contacted') && !converted
    const items: RowAction[] = [
      { label: 'View details', onSelect: () => setEditing({ mode: 'edit', lead: l }) },
      { label: 'Edit', onSelect: () => setEditLead(l), disabledReason: !canManage ? 'You need the "Manage leads" permission.' : converted ? 'This lead has been converted to a deal, so it is read-only.' : null },
    ]
    items.push({ label: 'Quotation', onSelect: () => openQuotation(l) })
    if (converted && can('deal.read')) items.push({ label: 'Go to deal', onSelect: () => navigate(`/deals?open=${l.converted_deal_id}`) })
    if (canQualify && open) items.push({ label: 'Qualify…', onSelect: () => setQualifying(l) })
    items.push({
      label: 'Delete', tone: 'danger',
      onSelect: () => { setDeleteError(null); setDeleting(l) },
      disabledReason: !canManage ? 'You need the "Manage leads" permission.' : converted ? 'This lead has a deal, so it cannot be deleted.' : null,
    })
    return items
  }

  const columns: BoardColumn<Lead>[] = [
    { key: 'no', label: 'Lead', width: 130, render: (l) => <span className="mono">{l.lead_no}</span> },
    {
      key: 'party', label: 'Party',
      render: (l) => (
        <>
          <strong>{l.party_name}</strong>
          <span className="chip" style={{ marginLeft: 8 }}>{roleLabel(l.party_role)}</span>
          {l.station && <div className="small muted">{l.station}</div>}
        </>
      ),
    },
    { key: 'count', label: 'Count', render: (l) => <span className="small">{(l.count_id ? countById.get(l.count_id)?.display_name : '') || <span className="muted">—</span>}</span> },
    { key: 'qty', label: 'Quantity', align: 'right', render: (l) => <span className="mono">{l.quantity !== null ? `${l.quantity} ${l.uom ?? ''}` : '—'}</span> },
    {
      key: 'status', label: 'Status', width: 150,
      render: (l) => (
        <>
          <StatusPill label={statusLabel(l.status)} tone={LEAD_GROUPS.find((g) => g.value === l.status)?.tone ?? 'grey'} />
          {l.converted_deal_id && <div className="small muted" style={{ marginTop: 2 }}>Converted to deal</div>}
        </>
      ),
    },
    { key: 'follow', label: 'Follow-up', render: (l) => <span className="mono small">{formatDate(l.follow_up_date)}</span> },
    { key: 'staff', label: 'Sales staff', render: (l) => <span className="small">{l.sales_staff_id ? staffById.get(l.sales_staff_id) ?? '—' : '—'}</span> },
    {
      key: 'action', label: 'Actions', interactive: true, pinRight: true,
      render: (l) => <RowActionMenu label={`Actions for ${l.lead_no}`} actions={actionsFor(l)} />,
    },
  ]

  return (
    <>
      <header className="page-head page-head-center">
        <h1>Leads</h1>
        {canManage && (
          <button className="btn primary" type="button" onClick={() => setEditing({ mode: 'create' })}>
            + New lead
          </button>
        )}
      </header>

      {banner && (
        <div className={banner.kind === 'ok' ? 'notice' : 'alert'} role="status">
          {banner.text}
          <button className="btn ghost sm" type="button" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      <BoardTabs tabs={[{ key: 'table', label: 'Main table' }, { key: 'quotation', label: 'Lead-Quotation' }]} active={tab} onChange={(k) => { setTab(k as 'table' | 'quotation'); if (k === 'table') { setGroup('new'); void load() } }} />

      {tab === 'quotation' && (
        <LeadQuotationPage key={quoteLeadId ?? 'none'} leads={leads} counts={counts} canEdit={canManage} initialLeadId={quoteLeadId} />
      )}

      {tab === 'table' && (
        <>
      <FollowUps leads={leads} onOpen={(l) => canManage && setEditing({ mode: 'edit', lead: l })} />

      <BoardTabs
        variant="sub"
        label="Lead groups"
        tabs={LEAD_GROUPS.map((g) => ({ key: g.value, label: g.label, count: groupCount.get(g.value) ?? 0 }))}
        active={group}
        onChange={(k) => { setGroup(k as LeadStatus); selection.clear(); setConfirmDelete(false) }}
      />

      <section className="card grid-card" aria-label={activeGroup.label}>
        <GridToolbar
          title={activeGroup.label}
          total={shown.length}
          singular="lead"
          plural="leads"
          query={search}
          onQuery={setSearch}
          searchPlaceholder="Search lead no., party, station or count"
          filters={ownerFilters}
          values={{ owner: ownerFilter }}
          onFilter={(_name, value) => setOwnerFilter(value)}
          onClear={() => setOwnerFilter('')}
        >
          {canManage && selection.chosen.length > 0 && (
            <button className="btn danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete {selection.chosen.length} selected</button>
          )}
        </GridToolbar>
        {confirmDelete && (
          <DeleteConfirmDialog
            count={selection.chosen.length}
            note={<>{selection.chosen.length} lead{selection.chosen.length === 1 ? '' : 's'} selected. This can’t be undone.</>}
            busy={busy}
            onConfirm={async () => { await deleteSelected(); setConfirmDelete(false) }}
            onClose={() => setConfirmDelete(false)}
          />
        )}

        <Board
          key={group}
          flat
          maxRows={5}
          rows={paging.visible}
          groups={LEAD_GROUPS}
          groupOf={(l) => l.status}
          columns={columns}
          rowKey={(l) => l.id}
          onOpen={(l) => canManage && setEditing({ mode: 'edit', lead: l })}
          rowOpens={false}
          expandable={{
            count: (l) => subsByLead.get(l.id)?.length ?? 0,
            render: (l) => (
              <LeadSubitems
                lines={subsByLead.get(l.id) ?? []}
                countName={new Map(counts.map((c) => [c.id, c.display_name]))}
                supplierName={supplierNames}
                canEdit={canManage && !lockedIds.has(l.id)}
                onEdit={() => openQuotation(l)}
              />
            ),
          }}
          view="table"
          selection={canManage ? { isSelected: selection.isSelected, toggle: selection.toggle } : undefined}
          emptyText={leads.length === 0 ? `No leads yet.${canManage ? ' Add the first inquiry.' : ''}` : `No ${activeGroup.label.toLowerCase()} match that search or filter.`}
        />

        <GridPager {...paging.pager} singular="lead" plural="leads" />
      </section>
        </>
      )}

      {(editing?.mode === 'create' || editLead) && canManage && (
        <LeadFormModal
          key={editLead?.id ?? 'create'}
          counts={counts}
          stations={stations}
          ensureStation={ensureStation}
          defaultStaffId={me?.id ?? null}
          leads={leads}
          lockedIds={lockedIds}
          initialLead={editLead}
          onClose={() => { setEditing(null); setEditLead(null) }}
          onDone={async (text) => {
            setBanner({ kind: 'ok', text })
            setEditing(null)
            setEditLead(null)
            await load()
          }}
        />
      )}

      {deleting && (
        <DeleteConfirmDialog
          note={<>Lead: <strong>{deleting.lead_no} · {deleting.party_name}</strong>. This can’t be undone.</>}
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void deleteLead()}
          onClose={() => setDeleting(null)}
        />
      )}

      {editing?.mode === 'edit' && (
        <LeadDetails
          key={editing.lead.id}
          lead={editing.lead}
          counts={counts}
          staff={staff}
          locked={lockedIds.has(editing.lead.id)}
          canQualify={canQualify}
          onClose={() => setEditing(null)}
          onQualify={(lead) => {
            setEditing(null)
            setQualifying(lead)
          }}
          onEdit={(lead) => {
            setEditing(null)
            setEditLead(lead)
          }}
          onQuote={openQuotation}
          onRefresh={load}
        />
      )}

      {dealPrompt && (
        <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'grid', placeItems: 'center', zIndex: 1000 }}>
          <div className="card pad" role="dialog" aria-modal="true" aria-label="Create a deal" style={{ maxWidth: 420, width: 'calc(100% - 32px)' }}>
            <h3 className="section-title" style={{ marginTop: 0 }}>Deal created</h3>
            <p>{dealPrompt.lead_no} is now Qualified, and its deal was created as a New Deal. Add the supplier and the final rate there.</p>
            <div className="drawer-actions">
              <button className="btn primary" type="button" onClick={() => void createDeal()} disabled={dealBusy}>
                {dealBusy ? 'Opening…' : 'Open the deal'}
              </button>
              <button className="btn ghost" type="button" onClick={() => setDealPrompt(null)} disabled={dealBusy}>
                Not now
              </button>
            </div>
          </div>
        </div>
      )}

      {qualifying && canQualify && (
        <QualifyPanel
          key={qualifying.id}
          lead={qualifying}
          counts={counts}
          onClose={() => setQualifying(null)}
          onDone={async (text, leadId) => {
            const done = qualifying
            setBanner({ kind: 'ok', text })
            setQualifying(null)
            await load()
            if (can('deal.read') && done) setDealPrompt({ id: leadId, lead_no: done.lead_no })
          }}
        />
      )}
    </>
  )
}

const CYCLE_LABEL: Record<string, string> = { '7_days': '7 days', '30_days': '30 days', '60_days': '60 days', advance: 'Advance' }

/** The lead's details, read-only. Changing the lead is Actions > Edit (the pop-up form), so this
 *  view carries what the form does not: documents, quotation, discussion and history. */
function LeadDetails({
  lead: initial,
  counts,
  staff,
  locked,
  canQualify,
  onClose,
  onQualify,
  onEdit,
  onQuote,
  onRefresh,
}: {
  lead: Lead
  counts: CountRow[]
  staff: StaffOption[]
  locked: boolean
  canQualify: boolean
  onClose: () => void
  onQualify: (lead: Lead) => void
  onEdit: (lead: Lead) => void
  onQuote: (lead: Lead) => void
  onRefresh: () => Promise<void>
}) {
  const { can } = useAuth()
  const navigate = useNavigate()
  const [lead, setLead] = useState<Lead>(initial)
  const [dealNo, setDealNo] = useState<string | null>(null)
  const [historyKey, setHistoryKey] = useState(0)
  const [convertOpen, setConvertOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [convertError, setConvertError] = useState<string | null>(null)

  useEffect(() => {
    const id = lead.converted_deal_id
    if (!id) return
    void supabase.from('crm_deals').select('deal_no').eq('id', id).maybeSingle()
      .then(({ data }) => setDealNo((data as { deal_no: string } | null)?.deal_no ?? null))
  }, [lead.converted_deal_id])

  /** Re-reads the lead after a change made by the database (discussion log, conversion). */
  async function reloadLead() {
    const { data } = await supabase.from('leads').select('*').eq('id', lead.id).maybeSingle()
    if (data) setLead(data as Lead)
    setHistoryKey((k) => k + 1)
    await onRefresh()
  }

  async function convert() {
    setBusy(true)
    setConvertError(null)
    const { data, error } = await supabase.rpc('convert_lead_to_deal', { p_lead: lead.id })
    setBusy(false)
    if (error) {
      setConvertError(errMessage(error, 'Could not convert this lead'))
      return
    }
    await onRefresh()
    navigate(`/deals?open=${data as string}`)
  }

  const count = counts.find((c) => c.id === lead.count_id)
  const owner = staff.find((x) => x.id === lead.sales_staff_id)
  const qualified = lead.status === 'qualified'
  const open = (lead.status === 'new' || lead.status === 'contacted') && !lead.converted_deal_id
  const canConvert = can('deal.create') && qualified && !lead.converted_deal_id
  const rows: [string, string | null][] = [
    ['Type', lead.lead_type === 'existing' ? 'Existing' : 'New'],
    ['Lead source', lead.lead_source],
    ['Party role', roleLabel(lead.party_role)],
    ['Contact person', lead.contact_person],
    ['Phone', lead.mobile ? `${lead.mobile_cc ?? '+91'} ${lead.mobile}` : null],
    ['Station', lead.station],
    ['GST', lead.gst],
    ['Office address', lead.office_address],
    ['Count', count?.display_name ?? null],
    ['Quantity', lead.quantity !== null ? `${lead.quantity} ${uomLabel(lead.uom ?? '')}`.trim() : null],
    ['Expected rate', lead.expected_rate !== null ? String(lead.expected_rate) : null],
    ['Timeline', lead.timeline_from || lead.timeline_to ? `${formatDate(lead.timeline_from)} → ${formatDate(lead.timeline_to)}` : lead.timeline],
    ['Follow-up', lead.follow_up_at ? formatDateTime(lead.follow_up_at) : null],
    ['Lead owner', owner?.name ?? null],
    ['Weaving yarn buyer', lead.entry_weaves_yarn === 'yes' ? 'Yes' : lead.entry_weaves_yarn === 'no' ? 'No' : null],
    ['Payment cycle', lead.entry_payment_cycle ? CYCLE_LABEL[lead.entry_payment_cycle] ?? lead.entry_payment_cycle : null],
    ['Currently buying from', lead.entry_current_supplier],
    ['Purchase price range', lead.entry_price_range],
    ['Next purchase', lead.entry_next_purchase ? formatDate(lead.entry_next_purchase) : null],
    ['Remarks', lead.remarks],
    ['Created', formatDateTime(lead.created_at)],
  ]

  return (
    <Drawer title={`${lead.lead_no} · ${lead.party_name}`} onClose={onClose}>
      <p className="small">
        <StatusPill label={statusLabel(lead.status)} tone={LEAD_GROUPS.find((g) => g.value === lead.status)?.tone ?? 'grey'} />
        {qualified && lead.qualified_at && <span className="muted"> · qualified {formatDateTime(lead.qualified_at)}</span>}
        {lead.converted_deal_id && <span className="muted"> · converted to {dealNo ?? 'a deal'}</span>}
      </p>
      {locked && (
        <div className="notice small">This lead has been converted to a deal and is read-only. Change the deal instead.</div>
      )}
      <dl className="kv">
        {rows.filter(([, v]) => v !== null && v !== '').map(([k, v]) => (
          <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>
        ))}
      </dl>
      <div className="drawer-actions">
        <button className="btn" type="button" disabled={locked} title={locked ? 'This lead has been converted to a deal, so it is read-only.' : undefined} onClick={() => onEdit(lead)}>Edit</button>
        {canQualify && open && <button className="btn" type="button" onClick={() => onQualify(lead)}>Qualify…</button>}
        <button className="btn" type="button" onClick={() => onQuote(lead)}>Quotation</button>
        {canConvert && <button className="btn" type="button" onClick={() => { setConvertError(null); setConvertOpen(true) }}>Convert to deal…</button>}
        {lead.converted_deal_id && can('deal.read') && <button className="btn" type="button" onClick={() => navigate(`/deals?open=${lead.converted_deal_id}`)}>Go to deal</button>}
        <button className="btn ghost" type="button" onClick={onClose}>Close</button>
      </div>
      <LeadDocuments leadId={lead.id} canEdit={!locked} />
      {!locked && <DiscussionPanel lead={lead} onLogged={reloadLead} />}
      <ActivityPanel entityType="lead" entityId={lead.id} canWrite={!locked} title="Discussion history, notes and tasks" refreshKey={historyKey} />
      {convertOpen && (
        <ConfirmDialog
          title={`Convert ${lead.lead_no} to a deal?`}
          confirmLabel="Create the deal"
          busy={busy}
          error={convertError}
          onConfirm={() => void convert()}
          onClose={() => setConvertOpen(false)}
        >
          The deal is created from this lead, and the lead becomes read-only.
        </ConfirmDialog>
      )}
    </Drawer>
  )
}

/* ---- qualify a lead (T-011) ------------------------------------------------- */

/** Qualifying never asks for Contact or Company details. The one thing it asks
 *  is the Contact's Role, because that must be chosen, never assumed. The
 *  database then finds or creates the Company and the Contact from whatever the
 *  lead holds (anything missing is left empty and the Contact is flagged
 *  incomplete). Count and quantity are the lead's own prerequisites and are only
 *  asked for here when the lead does not have them yet. */
function QualifyPanel({
  lead,
  counts,
  onClose,
  onDone,
}: {
  lead: Lead
  counts: CountRow[]
  onClose: () => void
  onDone: (message: string, leadId: string) => void | Promise<void>
}) {
  const roles: { value: 'buyer' | 'supplier' | 'both'; label: string }[] = [
    { value: 'buyer', label: 'Buyer' },
    { value: 'supplier', label: 'Supplier' },
  ]
  if (lead.party_role === 'both') roles.push({ value: 'both', label: 'Both' })

  const [role, setRole] = useState<'' | 'buyer' | 'supplier' | 'both'>('')
  const [countId, setCountId] = useState(lead.count_id ?? '')
  const [quantity, setQuantity] = useState(lead.quantity === null ? '' : String(lead.quantity))
  const [uom, setUom] = useState(lead.uom ?? 'KG')
  const [units, setUnits] = useState<{ id: string; name: string }[] | null>(null)
  const [companyId, setCompanyId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The Business Unit is chosen, never created here. One that matches the lead's name is picked for you.
  useEffect(() => {
    let alive = true
    void supabase.from('companies').select('id,name').eq('is_active', true).order('name').then(({ data }) => {
      if (!alive) return
      const list = (data ?? []) as { id: string; name: string }[]
      setUnits(list)
      const hit = list.find((c) => c.name.trim().toLowerCase() === lead.party_name.trim().toLowerCase())
      if (hit) setCompanyId(hit.id)
    })
    return () => { alive = false }
  }, [lead.party_name])

  const needsProduct = !lead.count_id || lead.quantity === null || lead.quantity <= 0
  const qtyNumber = numOrNull(quantity)
  const productReady = !needsProduct || (countId !== '' && qtyNumber !== null && qtyNumber > 0 && uom !== '')

  async function qualify() {
    if (role === '' || companyId === '') return
    setBusy(true)
    setError(null)
    try {
      if (needsProduct) {
        const { error: e } = await supabase.from('leads').update({ count_id: countId, quantity: qtyNumber, uom }).eq('id', lead.id)
        if (e) throw e
      }
      const { data, error: e } = await supabase.rpc('qualify_lead_auto', { p_lead: lead.id, p_role: role, p_company: companyId })
      if (e) throw e
      const res = data as { created?: string[]; incomplete?: boolean } | null
      const created = res?.created ?? []
      await onDone(
        `${lead.lead_no} is now Qualified.${created.length ? ` Created ${created.join(', ')}.` : ' Linked to existing records.'}${
          res?.incomplete ? ' The Contact has missing details -- it is marked "Incomplete" in Contacts.' : ''
        }`,
        lead.id,
      )
    } catch (caught) {
      setError(errMessage(caught, 'Could not qualify this lead'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'grid', placeItems: 'center', zIndex: 1000 }}>
      <div className="card pad" role="dialog" aria-modal="true" aria-label={`Qualify ${lead.lead_no}`} style={{ maxWidth: 440, width: 'calc(100% - 32px)' }}>
        <h3 className="section-title" style={{ marginTop: 0 }}>Qualify {lead.lead_no}</h3>
        <p className="muted small">
          {lead.party_name}. The Contact is created from the lead. Choose its role and the Business Unit it belongs to.
        </p>

        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}

        <Field id="q-role" label="Role" required>
          <select id="q-role" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            <option value="">Choose…</option>
            {roles.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>

        <Field id="q-unit" label="Business Unit" required hint={units && units.length === 0 ? 'There is no active Business Unit yet. Add one in Master Data > Business Units first.' : undefined}>
          <select id="q-unit" value={companyId} onChange={(e) => setCompanyId(e.target.value)} disabled={units === null}>
            <option value="">{units === null ? 'Loading…' : 'Choose…'}</option>
            {(units ?? []).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </Field>

        {needsProduct && (
          <>
            <p className="field-hint">This lead still needs its product details before it can be qualified.</p>
            <div className="form-grid">
              <Field id="q-count" label="Count" required>
                <select id="q-count" value={countId} onChange={(e) => setCountId(e.target.value)}>
                  <option value="">Choose…</option>
                  {counts
                    .filter((c) => c.is_active || c.id === countId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.display_name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field id="q-qty" label="Quantity" required>
                <input id="q-qty" inputMode="decimal" className="mono" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </Field>
              <Field id="q-uom" label="UOM" required>
                <select id="q-uom" value={uom} onChange={(e) => setUom(e.target.value)}>
                  {LEAD_UOMS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </>
        )}

        <div className="drawer-actions">
          <button className="btn primary" type="button" onClick={() => void qualify()} disabled={busy || role === '' || companyId === '' || !productReady}>
            {busy ? 'Qualifying…' : 'Qualify this lead'}
          </button>
          <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

/* ---- station picker, discussion log, follow-ups ------------------------------ */

/** T-010: record what was discussed with the party. One database function
 *  stores the note with the user and time, applies any new quantity / rate /
 *  timeline, moves a New lead to Contacted and can create a follow-up task. */
function DiscussionPanel({ lead, onLogged }: { lead: Lead; onLogged: () => Promise<void> }) {
  const [note, setNote] = useState('')
  const [qty, setQty] = useState('')
  const [rate, setRate] = useState('')
  const [timeline, setTimeline] = useState('')
  const [task, setTask] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  async function log() {
    setMsg(null)
    if (!note.trim()) return setMsg('Write what was discussed.')
    if (qty && (numOrNull(qty) === null || Number(qty) <= 0)) return setMsg('Quantity must be a number above zero.')
    if (rate && (numOrNull(rate) === null || Number(rate) < 0)) return setMsg('Rate must be a number.')
    if (task.trim() && !due) return setMsg('Pick a due date for the follow-up task.')
    setBusy(true)
    const { error } = await supabase.rpc('log_lead_discussion', {
      p_lead: lead.id,
      p_note: note.trim(),
      p_quantity: numOrNull(qty),
      p_rate: numOrNull(rate),
      p_timeline: timeline.trim() || null,
      p_task_note: task.trim() || null,
      p_task_due: task.trim() ? due : null,
    })
    setBusy(false)
    if (error) return setMsg(errMessage(error, 'Could not save the discussion'))
    setNote(''); setQty(''); setRate(''); setTimeline(''); setTask(''); setDue('')
    await onLogged()
  }

  return (
    <section className="card pad" style={{ marginTop: 16 }}>
      <h3 className="card-title" style={{ marginTop: 0 }}>Log a discussion</h3>
      <p className="muted small">
        Saving moves a New lead to Contacted. Fill in quantity, rate or timeline only if they changed.
      </p>
      <textarea aria-label="What was discussed" rows={3} placeholder="What was discussed" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="form-grid" style={{ marginTop: 8 }}>
        <input aria-label="New quantity" inputMode="decimal" className="mono" placeholder={`Quantity (now ${lead.quantity ?? '—'})`} value={qty} onChange={(e) => setQty(e.target.value)} />
        <input aria-label="New rate" inputMode="decimal" className="mono" placeholder={`Rate (now ${lead.expected_rate ?? '—'})`} value={rate} onChange={(e) => setRate(e.target.value)} />
        <input aria-label="New timeline" placeholder={`Timeline (now ${lead.timeline || '—'})`} value={timeline} onChange={(e) => setTimeline(e.target.value)} />
      </div>
      <div className="form-grid" style={{ marginTop: 8 }}>
        <input aria-label="Follow-up task" placeholder="Follow-up task (optional)" value={task} onChange={(e) => setTask(e.target.value)} />
        <input aria-label="Task due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </div>
      <button className="btn sm" type="button" style={{ marginTop: 8 }} disabled={busy} onClick={() => void log()}>
        {busy ? 'Saving…' : 'Save discussion'}
      </button>
      {msg && <p className="field-warn">{msg}</p>}
    </section>
  )
}

/** T-010 follow-up reminders: open tasks that are overdue or due within a
 *  week, and open leads nobody has touched for 14 days. */
function FollowUps({ leads, onOpen }: { leads: Lead[]; onOpen: (lead: Lead) => void }) {
  const [tasks, setTasks] = useState<Activity[]>([])
  const today = new Date()
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const weekAhead = iso(new Date(today.getTime() + 7 * 86400000))
  const quietBefore = today.getTime() - 14 * 86400000

  useEffect(() => {
    void supabase
      .from('activity_log')
      .select('*')
      .eq('entity_type', 'lead')
      .in('kind', ['task', 'reminder'])
      .eq('is_done', false)
      .lte('due_date', weekAhead)
      .order('due_date')
      .then(({ data }) => setTasks((data ?? []) as Activity[]))
  }, [weekAhead, leads])

  const byId = new Map(leads.map((l) => [l.id, l]))
  const open = leads.filter((l) => (l.status === 'new' || l.status === 'contacted') && !l.converted_deal_id)
  const quiet = open.filter((l) => new Date(l.updated_at).getTime() < quietBefore)
  const dueLeads = open.filter((l) => l.follow_up_date && l.follow_up_date <= weekAhead)
  const total = tasks.length + quiet.length + dueLeads.length
  if (total === 0) return null
  const todayIso = iso(today)

  return (
    <details className="followups" open>
      <summary>Follow-ups <span className="muted small">({total})</span></summary>
      <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
        {tasks.map((t) => {
          const l = byId.get(t.entity_id)
          return (
            <li key={t.id} style={{ padding: '4px 0' }}>
              <span className={`chip ${t.due_date && t.due_date < todayIso ? 'bad' : 'warn'}`}>Task · {formatDate(t.due_date)}</span>{' '}
              {l ? (
                <button className="btn ghost sm" type="button" onClick={() => onOpen(l)}>{l.lead_no} · {l.party_name}</button>
              ) : null}{' '}
              <span className="small">{t.note}</span>
            </li>
          )
        })}
        {dueLeads.map((l) => (
          <li key={`d-${l.id}`} style={{ padding: '4px 0' }}>
            <span className={`chip ${l.follow_up_date! < todayIso ? 'bad' : 'warn'}`}>Follow-up · {formatDate(l.follow_up_date)}</span>{' '}
            <button className="btn ghost sm" type="button" onClick={() => onOpen(l)}>{l.lead_no} · {l.party_name}</button>
          </li>
        ))}
        {quiet.map((l) => (
          <li key={`q-${l.id}`} style={{ padding: '4px 0' }}>
            <span className="chip">No update in 14+ days</span>{' '}
            <button className="btn ghost sm" type="button" onClick={() => onOpen(l)}>{l.lead_no} · {l.party_name}</button>
          </li>
        ))}
      </ul>
    </details>
  )
}