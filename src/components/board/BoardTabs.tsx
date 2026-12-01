/** The tab strip across the top of a board, as on monday.com: "Main table" and the
 *  board's other views (its creation form, filtered tables). Rendered under the
 *  page heading; the page decides what each tab shows.
 *
 *  variant="sub" draws the lighter underline row used for a second level of tabs
 *  inside a view (Leads: one tab per lead group), with an optional count badge. */

export interface BoardTab {
  key: string
  label: string
  /** Shown in a small badge beside the label (sub tabs). */
  count?: number
}

export function BoardTabs({
  tabs,
  active,
  onChange,
  variant = 'main',
  label = 'Views',
}: {
  tabs: BoardTab[]
  active: string
  onChange: (key: string) => void
  variant?: 'main' | 'sub'
  label?: string
}) {
  const sub = variant === 'sub'
  // a main strip with one tab says nothing: show it only when the board has other views
  if (!sub && tabs.length < 2) return null
  return (
    <div className={sub ? 'sub-tabs board-subtabs' : 'board-tabs'} role="tablist" aria-label={label}>
      {tabs.map((t) => {
        const on = t.key === active
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            className={sub ? (on ? 'sub-tab active' : 'sub-tab') : on ? 'board-tab on' : 'board-tab'}
            onClick={() => onChange(t.key)}
          >
            {t.label}
            {t.count !== undefined && <span className="sub-tab-count">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
