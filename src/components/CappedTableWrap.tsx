import { useRef, type ReactNode } from 'react'
import { useRowCap } from '../lib/useRowCap'

/** A `.table-wrap` that shows at most `maxRows` records (default 5). With more, the table
 *  scrolls vertically inside this box with its header pinned; sideways scrolling still works.
 *  With `maxRows` or fewer it is a plain table-wrap with no vertical scrollbar. */
export function CappedTableWrap({ maxRows = 5, className = 'table-wrap', children }: { maxRows?: number; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const cap = useRowCap(ref, maxRows)
  return (
    <div ref={ref} className={cap ? `${className} row-cap` : className} style={cap ? { maxHeight: cap } : undefined}>
      {children}
    </div>
  )
}
