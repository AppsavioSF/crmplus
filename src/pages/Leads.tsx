/** Leads (T-009 record) and Qualify Lead (T-011).
 *
 *  A lead is an inquiry from a buyer: what yarn count and how much. Qualifying a
 *  lead is the gate before it can become a deal, and the rules are enforced by a
 *  trigger in the database, so this screen can only ever *attempt* a qualification:
 *
 *    - a count is selected and a quantity is entered
 *    - Qualify is one click: the buyer is added to Buyers & Suppliers under the home
 *      Business Unit (or the existing buyer's own), and a Draft deal is created. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { BannerToast } from '../components/Toast'
import { supabase } from '../lib/supabase'
import { LEAD_STATUSES } from '../api/types'
import type { Activity, CountRow, Lead, LeadStatus, Station } from '../api/types'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { LeadQuotationPage } from '../components/LeadQuotation'
import { BoardTabs } from '../components/board/BoardTabs'
import { LeadFormModal } from '../components/LeadFormModal'
import { LeadImport } from '../components/LeadImport'
import { LeadSubitems, type SubLine } from '../components/LeadSubitems'
import { RowActionMenu, type RowAction } from '../components/RowActionMenu'
import { ConfirmDialog, DeleteConfirmDialog } from '../components/ConfirmDialog'
import { useAuth } from '../auth/AuthProvider'
import { Loading } from '../components/Loading'
import { useSelection } from '../components/ListTools'
import { Board, PersonCell, StatusPill, useStoredState, type BoardColumn, type BoardGroup } from '../components/board/Board'
import { bulkDelete, deleteSummary } from '../lib/bulk'
import { GridPager, GridToolbar, usePaging, type FilterDef } from '../components/GridKit'
import { errMessage } from '../lib/party'
import { formatDate, formatShortDate } from '../lib/format'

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

export default function Leads() {
  const { can, me } = useAuth()
  const canManage = can('lead.manage')
  const canQualify = can('lead.qualify')

  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [counts, setCounts] = useState<CountRow[]>([])
  const [subLines, setSubLines] = useState<SubLine[]>([])
  const [supplierNames, setSupplierNames] = useState<Map<string, string>>(new Map())
  const [sampleNos, setSampleNos] = useState<Map<string, string>>(new Map())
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
  const [qualifyBusy, setQualifyBusy] = useState(false)
  const [dealPrompt, setDealPrompt] = useState<{ id: string; lead_no: string } | null>(null)
  const [dealBusy, setDealBusy] = useState(false)
  const [convertPrompt, setConvertPrompt] = useState<{ id: string; lead_no: string } | null>(null)
  const [convertBusy, setConvertBusy] = useState(false)
  const [convertError, setConvertError] = useState<string | null>(null)
  const navigate = useNavigate()

  async function convertToDeal() {
    if (!convertPrompt) return
    setConvertBusy(true)
    setConvertError(null)
    const { data, error } = await supabase.rpc('convert_lead_to_deal', { p_lead: convertPrompt.id })
    setConvertBusy(false)
    if (error) { setConvertError(errMessage(error, 'Could not convert this lead')); return }
    setConvertPrompt(null)
    await load()
    navigate(`/deals?open=${data as string}`)
  }

  /** Qualify in one click, like monday's status change: the lead becomes a buyer in Buyers & Suppliers
   *  and its deal is created. The buyer keeps its own Business Unit if it already has one; a new buyer
   *  gets the home company, which can be changed later on the buyer. */
  async function qualify(l: Lead) {
    if (qualifyBusy) return
    if (!l.count_id || l.quantity === null || l.quantity <= 0) {
      setBanner({ kind: 'bad', text: `${l.lead_no} needs a count and a quantity before it can be qualified. Use Edit to add them.` })
      return
    }
    setQualifyBusy(true)
    setBanner(null)
    try {
      let unit: string | null = null
      if (l.buyer_id) unit = ((await supabase.from('buyer_master').select('company_id').eq('id', l.buyer_id).maybeSingle()).data as { company_id: string | null } | null)?.company_id ?? null
      if (!unit) unit = ((await supabase.from('companies').select('id').eq('is_home', true).eq('is_active', true).limit(1).maybeSingle()).data as { id: string } | null)?.id ?? null
      if (!unit) {
        setBanner({ kind: 'bad', text: 'No home company is set. Mark the agency’s own Business Unit as the home company first.' })
        return
      }
      const { data, error } = await supabase.rpc('qualify_lead_auto', { p_lead: l.id, p_role: 'buyer', p_company: unit })
      if (error) { setBanner({ kind: 'bad', text: errMessage(error, 'Could not qualify this lead') }); return }
      const res = data as { created?: string[]; incomplete?: boolean } | null
      const created = res?.created ?? []
      setBanner({ kind: 'ok', text: `${l.lead_no} is now Qualified.${created.length ? ` Created ${created.join(', ')}.` : ''}${res?.incomplete ? ' The buyer has missing details and is marked "Incomplete" in Buyers & Suppliers.' : ''}` })
      await load()
      if (can('deal.read')) setDealPrompt({ id: l.id, lead_no: l.lead_no })
    } finally {
      setQualifyBusy(false)
    }
  }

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
    const [leadRes, countRes, staffRes, stationRes, subRes, supRes, sampRes] = await Promise.all([
      supabase.from('leads').select('*').order('created_at', { ascending: false }),
      supabase.from('count_master').select('*').order('count_no').order('display_name'),
      supabase.from('profiles').select('id, name').eq('is_active', true).order('name'),
      supabase.from('station_master').select('*').order('name'),
      supabase.from('lead_quote_lines').select('lead_id, line_no, count_id, supplier_id, rate, created_by, created_at').order('line_no'),
      supabase.from('supplier_master').select('id, name'),
      supabase.from('tasks').select('id, task_no, title').eq('task_type', 'sample_delivery'),
    ])
    setSampleNos(new Map(((sampRes.data ?? []) as { id: string; task_no: string | null; title: string }[]).map((x) => [x.id, x.task_no ?? x.title])))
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
    if (canQualify && open) items.push({ label: 'Qualify', onSelect: () => void qualify(l) })
    if (can('deal.create') && l.status === 'qualified' && !converted) items.push({ label: 'Convert to deal…', onSelect: () => { setConvertError(null); setConvertPrompt({ id: l.id, lead_no: l.lead_no }) } })
    items.push({
      label: 'Delete', tone: 'danger',
      onSelect: () => { setDeleteError(null); setDeleting(l) },
      disabledReason: !can('lead.delete') ? 'Your role can\'t delete leads.' : converted ? 'This lead has a deal, so it cannot be deleted.' : null,
    })
    return items
  }

  const columns: BoardColumn<Lead>[] = [
    { key: 'no', label: 'Lead', width: 130, render: (l) => <span className="mono">{l.lead_no}</span> },
    {
      key: 'status', label: 'Status', width: 150,
      render: (l) => (
        <span title={l.converted_deal_id ? 'Converted to a deal' : undefined}>
          <StatusPill label={statusLabel(l.status)} tone={LEAD_GROUPS.find((g) => g.value === l.status)?.tone ?? 'grey'} />
        </span>
      ),
    },
    {
      key: 'party', label: 'Buyer', width: 170,
      render: (l) => (
        <>
          <strong>{l.party_name}</strong>
          {l.station && <span className="small muted"> · {l.station}</span>}
        </>
      ),
    },
    { key: 'count', label: 'Count', width: 210, render: (l) => <span className="small">{(l.count_id ? countById.get(l.count_id)?.display_name : '') || <span className="muted">—</span>}</span> },
    { key: 'qty', label: 'Quantity', align: 'right', render: (l) => <span className="mono">{l.quantity !== null ? `${l.quantity} ${l.uom ?? ''}` : '—'}</span> },
    { key: 'follow', label: 'Follow-up', render: (l) => <span className="mono small">{formatDate(l.follow_up_date)}</span> },
    { key: 'staff', label: 'Sales staff', width: 160, render: (l) => <PersonCell name={l.sales_staff_id ? staffById.get(l.sales_staff_id) : undefined} /> },
    { key: 'srate', hidden: true, label: 'Supplier Rate', align: 'right', render: (l) => (l.supplier_rate === null || l.supplier_rate === undefined ? <span className="muted">—</span> : <span className="mono">₹{l.supplier_rate}</span>) },
    { key: 'dup1', hidden: true, label: 'Dup. Phone', render: (l) => (l.dup_phone ? <span className="mono small">{l.dup_phone}</span> : <span className="muted">—</span>) },
    { key: 'dup2', hidden: true, label: 'Dup. Phone 2', render: (l) => (l.dup_phone_2 ? <span className="mono small">{l.dup_phone_2}</span> : <span className="muted">—</span>) },
    { key: 'sample', hidden: true, label: 'Link to Sample Delivery', render: (l) => (l.sample_delivery_id ? <span className="mono small">{sampleNos.get(l.sample_delivery_id) ?? '—'}</span> : <span className="muted">—</span>) },
    { key: 'created', label: 'Created Date', render: (l) => <span className="small">{formatShortDate(l.created_at)}</span> },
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

      <BannerToast banner={banner} onShown={() => setBanner(null)} />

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
          {canManage && <LeadImport ownerId={me?.id ?? null} onDone={async (text, kind) => { setBanner({ kind, text }); await load() }} />}
          {can('lead.delete') && selection.chosen.length > 0 && (
            <button className="btn danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete {selection.chosen.length} selected</button>
          )}
          {/* the board puts its Columns button here */}
          <div className="board-cols-slot" />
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
          viewKey="leads"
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
          onRefresh={load}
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
        <LeadFormModal
          key={`view-${editing.lead.id}`}
          readOnly
          counts={counts}
          stations={stations}
          ensureStation={ensureStation}
          defaultStaffId={me?.id ?? null}
          leads={leads}
          lockedIds={lockedIds}
          initialLead={editing.lead}
          onEdit={(l) => { setEditing(null); setEditLead(l) }}
          onClose={() => setEditing(null)}
          onDone={() => setEditing(null)}
        />
      )}

      {convertPrompt && (
        <ConfirmDialog
          title={`Convert ${convertPrompt.lead_no} to a deal?`}
          confirmLabel="Create the deal"
          busy={convertBusy}
          error={convertError}
          onConfirm={() => void convertToDeal()}
          onClose={() => setConvertPrompt(null)}
        >
          The deal is created from this lead, and the lead becomes read-only.
        </ConfirmDialog>
      )}

      {dealPrompt && (
        <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'grid', placeItems: 'center', zIndex: 1000 }}>
          <div className="card pad" role="dialog" aria-modal="true" aria-label="Create a deal" style={{ maxWidth: 420, width: 'calc(100% - 32px)' }}>
            <h3 className="section-title" style={{ marginTop: 0 }}>Deal created</h3>
            <p>{dealPrompt.lead_no} is now Qualified, and its deal was created as a Draft. Add the supplier and the final rate there.</p>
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

    </>
  )
}

/* ---- qualify a lead (T-011) ------------------------------------------------- */

/* ---- station picker, discussion log, follow-ups ------------------------------ */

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