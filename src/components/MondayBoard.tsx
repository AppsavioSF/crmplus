/** A board shown as a table: every column, with search and refresh. Used by
 *  Transporter Type Details and Transport Invoice. The data lives in the
 *  app's own database (src/lib/boards.ts); there is no monday connection. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { Loading } from './Loading'
import { supabase } from '../lib/supabase'
import { deleteItems, loadBoard } from '../lib/boards'
import { BoardTabs } from './board/BoardTabs'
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
  const [loading, setLoading] = useState(false)
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)
  const [tab, setTab] = useState(0)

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
  const filterCols = columns.filter((c) => c.type === 'status' && (c.labels ?? []).length > 0)
  const filterDefs: FilterDef[] = filterCols.map((c) => ({
    name: c.id,
    label: headers?.[c.title] ?? c.title,
    allLabel: `All ${(headers?.[c.title] ?? c.title).toLowerCase()}`,
    options: (c.labels ?? []).map((l) => ({ value: l, label: l })),
  }))
  const term = search.trim().toLowerCase()
  const rows = (data?.items ?? []).filter(
    (it) =>
      filterCols.every((c) => !filters[c.id] || (it.values[c.id]?.text ?? '') === filters[c.id]) &&
      (!term || it.name.toLowerCase().includes(term) || Object.values(it.values).some((v) => v.text.toLowerCase().includes(term))),
  )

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
        {action?.(data, () => void load())}
      </header>

      {tabs && tabs.length > 0 && (
        <BoardTabs
          label="Views"
          tabs={['Main table', ...tabs.map((t) => t.label)].map((label, i) => ({ key: String(i), label }))}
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
        <section className="card grid-card" aria-label="Main table">
          <GridToolbar
            title="Main table"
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
            <button
              className="btn"
              type="button"
              onClick={() => void load()}
              disabled={loading}
              title={loadedAt ? `Updated ${loadedAt.toLocaleTimeString()}` : undefined}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </GridToolbar>
          <BoardTable
            columns={columns}
            items={rows}
            boardId={(data as BoardData & { boardId?: string }).boardId}
            headers={headers}
            resetKey={`${term}|${JSON.stringify(filters)}`}
            selected={canDelete ? selected : undefined}
            onSelect={setSelected}
          />
          {selected.size > 0 && (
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
}: {
  columns: Column[]
  items: Item[]
  boardId?: string
  headers?: Record<string, string>
  resetKey?: string
  /** Row checkboxes (as monday's), when given. */
  selected?: Set<string>
  onSelect?: (s: Set<string>) => void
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
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td className="bgroup-empty muted" colSpan={Math.max(columns.length + (pick ? 1 : 0), 1)}>No rows match that search or filter.</td>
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
