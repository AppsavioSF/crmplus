/** The Delete-selected bar and the row-selection state that the Master Data
 *  registers share (Leads reuses the selection and the import-issues card). */

import { useMemo, useState } from 'react'
import type { CsvRowResult } from '../lib/bulk'
import { DeleteConfirmDialog } from './ConfirmDialog'

/** Row selection over the rows currently shown. Only rows that are visible
 *  count as selected, so a search filter can never make a bulk delete reach
 *  records the person cannot see. */
export function useSelection(visibleIds: string[]) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const chosen = useMemo(() => visibleIds.filter((id) => picked.has(id)), [visibleIds, picked])
  const allSelected = visibleIds.length > 0 && chosen.length === visibleIds.length

  return {
    chosen,
    allSelected,
    isSelected: (id: string) => picked.has(id),
    toggle: (id: string) =>
      setPicked((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    toggleAll: () => setPicked(allSelected ? new Set() : new Set(visibleIds)),
    clear: () => setPicked(new Set()),
  }
}

export function ListTools({
  plural,
  canDelete,
  selectedCount,
  busy,
  onDelete,
}: {
  plural: string
  canDelete: boolean
  selectedCount: number
  busy: boolean
  onDelete: () => void | Promise<void>
}) {
  const [confirming, setConfirming] = useState(false)
  // Master Data has no CSV import/export, so the bar only exists while rows are selected.
  if (!canDelete || selectedCount === 0) return null

  return (
    <div className="page-head">
      <div className="drawer-actions">
        <button className="btn danger" type="button" onClick={() => setConfirming(true)} disabled={busy}>
          Delete {selectedCount} selected
        </button>
      </div>
      {confirming && (
        <DeleteConfirmDialog
          count={selectedCount}
          note={<>{selectedCount} {selectedCount === 1 ? 'record' : plural} selected. This can’t be undone.</>}
          busy={busy}
          onConfirm={async () => {
            await onDelete()
            setConfirming(false)
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  )
}

export function ImportIssues({ results }: { results: CsvRowResult[] | null }) {
  const errors = (results ?? []).filter((r) => r.status === 'error')
  if (errors.length === 0) return null
  return (
    <div className="card pad" style={{ marginBottom: 16 }}>
      <h2 className="card-title">Import issues</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CSV row</th>
              <th>Record</th>
              <th>Problem</th>
            </tr>
          </thead>
          <tbody>
            {errors.map((r) => (
              <tr key={r.row}>
                <td className="mono">{r.row}</td>
                <td>{r.name}</td>
                <td className="small">{r.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}