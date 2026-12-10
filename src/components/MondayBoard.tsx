/** A board shown as a table: every column, with search and refresh. Used by
 *  Transporter Type Details and Transport Invoice. The data lives in the
 *  app's own database (src/lib/boards.ts); there is no monday connection. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../auth/AuthProvider'
import { Loading } from './Loading'
import { supabase } from '../lib/supabase'
import { deleteItems, loadBoard } from '../lib/boards'
import { BoardTabs } from './board/BoardTabs'
import { Modal } from './Modal'
import { CappedTableWrap } from './CappedTableWrap'
import { GridPager, GridToolbar, usePaging, type FilterDef } from './GridKit'

export interface Cell { text: string; ids?: string[] }
export interface Column { id: string; title: string; type: string; labels?: string[]; boardIds?: string[]; settings?: Record<string, unknown> }
export interface Item { id: string; name: string; created_at: string; values: Record<string, Cell> }
export interface Linked { id: string; name: string; values: Record<string, Cell> }
export interface BoardData { board: string; columns: Column[]; items: Item[]; linked: Record<string, Linked[]> }

/** The screen boards. */
export type BoardKey = 'ttd' | 'transport_invoice'

export function MondayBoardPage({
  board,
  title,
  subtitle,
  action,
  tabs,
  headers,
  arrange,
  enrich,
  filterable,
  extraFilters,
  editForm,
}: {
  board: BoardKey
  title: string
  subtitle: string
  /** Header button(s), given the loaded board and a reload function. */
  action?: (data: BoardData | null, reload: () => void) => ReactNode
  /** Extra views beside "Main table", as monday's board tabs. */
  tabs?: { label: string; render: (data: BoardData, reload: () => void) => ReactNode }[]
  /** Table header labels to show instead of the column titles ("Item" is the name column). */
  headers?: Record<string, string>
  /** The main table's columns, rearranged or trimmed (default: the board's own order). */
  arrange?: (columns: Column[]) => Column[]
  /** Adds to the loaded board before it is shown (e.g. worked-out columns). */
  enrich?: (data: BoardData) => Promise<BoardData>
  /** Which status columns get a Filter dropdown (default: every status column). */
  filterable?: (column: Column) => boolean
  /** More Filter entries, after the status ones: a dropdown of the values `get` gives
   *  ('list'), or a date the row's date must be on or after ('from') / on or before ('to'). */
  extraFilters?: (data: BoardData) => { name: string; label: string; kind?: 'list' | 'from' | 'to'; get: (item: Item) => string }[]
  /** Row Actions instead of checkboxes: a last "Actions" column whose menu has Edit (this form)
   *  and Delete. Without it, rows have checkboxes and a Delete bar. */
  editForm?: (item: Item, data: BoardData, close: () => void, saved: () => void) => ReactNode
}) {
  const { canAny } = useAuth()
  const allowed = canAny('order.read', 'order.manage')
  const canDelete = canAny('order.manage')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [data, setData] = useState<BoardData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  /** Filter popup values: status column id → the label it must have. */
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [, setLoading] = useState(false)
  const [, setLoadedAt] = useState<Date | null>(null)
  const [tab, setTab] = useState(0)
  const [editing, setEditing] = useState<Item | null>(null)
  /** Row Delete: the row being confirmed, and the message when it could not be deleted. */
  const [confirmDel, setConfirmDel] = useState<Item | null>(null)
  const [delBusy, setDelBusy] = useState(false)
  const [delError, setDelError] = useState<{ name: string; message: string } | null>(null)

  const enrichRef = useRef(enrich)
  enrichRef.current = enrich
  const load = useCallback(async () => {
    setError(null)
    setLoading(true)
    try {
      const loaded = await loadBoard(board)
      setData(enrichRef.current ? await enrichRef.current(loaded) : loaded)
      setLoadedAt(new Date())
      setSelected(new Set())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the board')
    } finally {
      setLoading(false)
    }
  }, [board])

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

  const columns = data ? (arrange ? arrange(data.columns) : data.columns) : []
  // the Filter popup: one filter per status column of the table, offering that column's labels
  const filterCols = columns.filter((c) => c.type === 'status' && (c.labels ?? []).length > 0 && (!filterable || filterable(c)))
  const extras = data && extraFilters ? extraFilters(data) : []
  const filterDefs: FilterDef[] = [
    ...filterCols.map((c) => ({
      name: c.id,
      label: headers?.[c.title] ?? c.title,
      allLabel: `All ${(headers?.[c.title] ?? c.title).toLowerCase()}`,
      options: (c.labels ?? []).map((l) => ({ value: l, label: l })),
    })),
    ...extras.map((x): FilterDef => {
      if (x.kind === 'from' || x.kind === 'to') return { name: x.name, label: x.label, kind: 'date', options: [] }
      const seen = [...new Set((data?.items ?? []).flatMap((it) => x.get(it).split(', ').map((v) => v.trim())).filter(Boolean))].sort((a, b) => a.localeCompare(b))
      return { name: x.name, label: x.label, allLabel: `All ${x.label.toLowerCase()}`, options: seen.map((v) => ({ value: v, label: v })) }
    }),
  ]
  const passExtra = (it: Item) =>
    extras.every((x) => {
      const want = filters[x.name]
      if (!want) return true
      const got = x.get(it)
      if (x.kind === 'from') return !!got && got.slice(0, 10) >= want
      if (x.kind === 'to') return !!got && got.slice(0, 10) <= want
      return got.split(', ').map((v) => v.trim()).includes(want)
    })
  const term = search.trim().toLowerCase()
  const rows = (data?.items ?? []).filter(
    (it) =>
      filterCols.every((c) => !filters[c.id] || (it.values[c.id]?.text ?? '') === filters[c.id]) &&
      passExtra(it) &&
      (!term || it.name.toLowerCase().includes(term) || Object.values(it.values).some((v) => v.text.toLowerCase().includes(term))),
  )

  async function removeOne(it: Item) {
    if (!data) return
    setDelBusy(true)
    try {
      await deleteItems((data as BoardData & { boardId: string }).boardId, [it.id])
      setConfirmDel(null)
      await load()
    } catch (e) {
      setConfirmDel(null)
      setDelError({ name: it.name, message: e instanceof Error ? e.message : 'Could not delete.' })
    } finally {
      setDelBusy(false)
    }
  }

  async function removeSelected() {
    if (!data || selected.size === 0) return
    const n = selected.size
    if (!window.confirm(`Delete ${n} item${n === 1 ? '' : 's'}? This cannot be undone.`)) return
    setDeleting(true)
    try {
      await deleteItems((data as BoardData & { boardId: string }).boardId, [...selected])
      await load()
    } catch (e) {
      window.alert(e instanceof Error ? `Could not delete: ${e.message}` : 'Could not delete.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="ttd-page">
      <header className="page-head page-head-center">
        <h1 title={subtitle}>{title}</h1>
        {/* the board's own button ("+ New entry") belongs to the Main table, not the other tabs */}
        {tab === 0 && action?.(data, () => void load())}
      </header>

      {tabs && tabs.length > 0 && (
        <BoardTabs
          label="Views"
          tabs={['Main Table', ...tabs.map((t) => t.label)].map((label, i) => ({ key: String(i), label }))}
          active={String(tab)}
          onChange={(k) => setTab(Number(k))}
        />
      )}

      {error && (
        <div className="alert">
          <span>{error}</span>
          <button className="btn ghost sm" type="button" onClick={() => void load()}>Try again</button>
        </div>
      )}

      {!data && !error ? (
        <Loading label="Loading" />
      ) : data && tab > 0 && tabs?.[tab - 1] ? (
        tabs[tab - 1]!.render(data, () => void load())
      ) : data ? (
        <section className="card grid-card" aria-label="Main Table">
          <GridToolbar
            title="Main Table"
            total={rows.length}
            singular="row"
            plural="rows"
            query={search}
            onQuery={setSearch}
            searchPlaceholder="Search rows"
            filters={filterDefs}
            values={filters}
            onFilter={(name, value) => setFilters((p) => ({ ...p, [name]: value }))}
            onClear={() => setFilters({})}
          >
          </GridToolbar>
          <BoardTable
            columns={columns}
            items={rows}
            boardId={(data as BoardData & { boardId?: string }).boardId}
            headers={headers}
            resetKey={`${term}|${JSON.stringify(filters)}`}
            selected={canDelete && !editForm ? selected : undefined}
            onSelect={setSelected}
            actions={
              editForm && canDelete
                ? (it) => <RowActions name={it.name} onEdit={() => setEditing(it)} onDelete={() => setConfirmDel(it)} />
                : undefined
            }
          />
          {confirmDel && (
            <Modal
              title={`Delete ${confirmDel.name}?`}
              size="sm"
              portal
              onClose={() => !delBusy && setConfirmDel(null)}
              footer={
                <>
                  <button className="btn" type="button" onClick={() => setConfirmDel(null)} disabled={delBusy}>Cancel</button>
                  <button className="btn tp-cx-btn" type="button" onClick={() => void removeOne(confirmDel)} disabled={delBusy}>
                    {delBusy ? 'Deleting…' : 'Delete'}
                  </button>
                </>
              }
            >
              <div className="mb-del-card">
                <span className="mb-del-ico" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>
                </span>
                <div>
                  <strong>{title} · {confirmDel.name}</strong>
                  <p>This record will be removed permanently. This cannot be undone.</p>
                </div>
              </div>
            </Modal>
          )}
          {delError && (
            <Modal
              title={`${delError.name} cannot be deleted`}
              size="sm"
              portal
              onClose={() => setDelError(null)}
              footer={<button className="btn primary" type="button" onClick={() => setDelError(null)}>OK</button>}
            >
              {(() => {
                const links = /\(linked to ([^)]+)\)/.exec(delError.message)?.[1]?.split(', ').filter(Boolean) ?? []
                return links.length ? (
                  <>
                    <div className="tp-cx-warn" role="note">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.01" /></svg>
                      <span>This record is linked to other boards, so it cannot be deleted. Remove its links first if it really has to go.</span>
                    </div>
                    <p className="mb-del-label">Linked to</p>
                    <ul className="mb-del-links">
                      {links.map((l) => <li key={l}>{l}</li>)}
                    </ul>
                  </>
                ) : (
                  <div className="alert"><span>{delError.message}</span></div>
                )
              })()}
            </Modal>
          )}
          {editing && editForm?.(editing, data, () => setEditing(null), () => {
            setEditing(null)
            void load()
          })}
          {!editForm && selected.size > 0 && (
            <div className="mb-selbar" role="region" aria-label="Selected items">
              <span className="mb-selcount">{selected.size}</span>
              <span className="mb-sellabel">Item{selected.size === 1 ? '' : 's'} selected</span>
              <button type="button" className="mb-selbtn" disabled={deleting} onClick={() => void removeSelected()}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
              <button type="button" className="mb-selclose" aria-label="Clear selection" onClick={() => setSelected(new Set())}>×</button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  )
}

/** A file column cell: one file icon per file; clicking downloads it from
 *  the app's storage (bucket "board-files"). */
function FileCell({ cell, boardId, itemId }: { cell: Cell | undefined; boardId?: string; itemId: string }) {
  const [busy, setBusy] = useState(false)
  const files = (cell?.text ?? '').split(', ').map((f) => f.trim()).filter(Boolean)
  if (files.length === 0) return <span className="muted">—</span>

  async function open(entry: string) {
    setBusy(true)
    try {
      // the stored path of an app file: remembered at upload, or found in its folder
      let path = (cell?.ids ?? []).find((p) => p.endsWith(`-${entry}`))
      if (!path && boardId) {
        const folder = `${boardId}/${itemId}`
        const { data } = await supabase.storage.from('board-files').list(folder)
        const hit = (data ?? []).find((f) => f.name.endsWith(`-${entry}`) || f.name === entry)
        if (hit) path = `${folder}/${hit.name}`
      }
      if (!path) throw new Error('not found')
      // a link that downloads the file (Content-Disposition: attachment) under its own name
      const { data, error } = await supabase.storage.from('board-files').createSignedUrl(path, 300, { download: entry })
      if (error || !data) throw new Error('no link')
      const a = document.createElement('a')
      a.href = data.signedUrl
      a.download = entry
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch {
      window.alert(`Could not open ${entry}.`)
    } finally {
      setBusy(false)
    }
  }

  const label = (entry: string) => entry

  return (
    <span className="file-cell">
      {files.map((f, i) => (
        <button key={`${f}-${i}`} type="button" className="file-chip" title={label(f)} aria-label={`Download ${label(f)}`} disabled={busy} onClick={() => void open(f)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7zM14 3v4h4" /><path d="M9.5 12h5M9.5 15h5M9.5 18h3" /></svg>
        </button>
      ))}
    </span>
  )
}

/** Board rows as a table, framed like the Dispatch and Billing board: the given columns in the
 *  given order, 5 rows in view (more scroll under a pinned header), then the pager. With
 *  `selected` / `onSelect`, each row has a checkbox (as monday's) for Delete. */
export function BoardTable({
  columns,
  items,
  boardId,
  headers,
  resetKey = '',
  selected,
  onSelect,
  actions,
}: {
  columns: Column[]
  items: Item[]
  boardId?: string
  headers?: Record<string, string>
  resetKey?: string
  /** Row checkboxes (as monday's), when given. */
  selected?: Set<string>
  onSelect?: (s: Set<string>) => void
  /** A last "Actions" column, when given. */
  actions?: (item: Item) => ReactNode
}) {
  const paging = usePaging(items, resetKey)
  const pick = !!selected && !!onSelect
  const allOn = pick && items.length > 0 && items.every((it) => selected!.has(it.id))
  const toggle = (id: string) => {
    const s = new Set(selected)
    if (s.has(id)) s.delete(id)
    else s.add(id)
    onSelect?.(s)
  }
  const head = (c: Column) => {
    const t = c.type === 'name' ? 'Item' : c.title
    return headers?.[t] ?? t
  }
  return (
    <>
    <div className="bgroup board-flat ttd-board">
    <CappedTableWrap className="bgroup-table">
      <table>
        <thead>
          <tr>
            {pick && (
              <th className="mb-check">
                <input type="checkbox" aria-label="Select all rows" checked={allOn} onChange={() => onSelect!(allOn ? new Set() : new Set(items.map((it) => it.id)))} />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.id}>{head(c)}</th>
            ))}
            {actions && <th className="mb-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td className="bgroup-empty muted" colSpan={Math.max(columns.length + (pick ? 1 : 0) + (actions ? 1 : 0), 1)}>No rows match that search or filter.</td>
            </tr>
          ) : (
            paging.visible.map((it) => (
              <tr key={it.id} className={pick && selected!.has(it.id) ? 'mb-row-on' : undefined}>
                {pick && (
                  <td className="mb-check">
                    <input type="checkbox" aria-label={`Select ${it.name}`} checked={selected!.has(it.id)} onChange={() => toggle(it.id)} />
                  </td>
                )}
                {columns.map((c) => (
                  <td key={c.id} className="ttd-cell">
                    {c.type === 'name' ? (
                      it.name
                    ) : c.type === 'file' ? (
                      <FileCell cell={it.values[c.id]} boardId={boardId} itemId={it.id} />
                    ) : c.type === 'checkbox' ? (
                      // a ticked checkbox shows a green tick, as on monday; unticked is blank
                      it.values[c.id]?.text && it.values[c.id]!.text !== 'false' ? (
                        <svg className="mb-tick" viewBox="0 0 24 24" role="img" aria-label="Yes"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      ) : null
                    ) : (
                      it.values[c.id]?.text || '—'
                    )}
                  </td>
                ))}
                {actions && <td className="mb-actions">{actions(it)}</td>}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </CappedTableWrap>
    </div>
    <GridPager {...paging.pager} singular="row" plural="rows" />
    </>
  )
}

/** A row's "Actions" button and its menu (Edit, Delete). The menu is drawn on the page,
 *  so the table's scrolling frame does not cut it off. */
function RowActions({ name, onEdit, onDelete }: { name: string; onEdit: () => void; onDelete: () => void }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ top: number; right: number } | null>(null)
  useEffect(() => {
    if (!at) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement).closest?.('.mb-menu')) return
      setAt(null)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [at])
  const toggle = () => {
    if (at) return setAt(null)
    const r = btn.current!.getBoundingClientRect()
    setAt({ top: r.bottom + 4, right: window.innerWidth - r.right })
  }
  const pick = (fn: () => void) => () => {
    setAt(null)
    fn()
  }
  return (
    <>
      <button ref={btn} type="button" className="mb-actbtn" aria-haspopup="menu" aria-expanded={!!at} aria-label={`Actions for ${name}`} onClick={toggle}>
        Actions
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {at &&
        createPortal(
          <div className="mb-menu" role="menu" style={{ top: at.top, right: at.right }}>
            <button type="button" role="menuitem" onClick={pick(onEdit)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
              Edit
            </button>
            <button type="button" role="menuitem" className="danger" onClick={pick(onDelete)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>
              Delete
            </button>
          </div>,
          document.body,
        )}
    </>
  )
}
