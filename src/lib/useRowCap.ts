import { useLayoutEffect, useState, type RefObject } from 'react'

/** An open record's child rows: a subitem table row, or sub-lines under the same columns. */
const IS_CHILD = (row: Element | null): boolean => !!row && (row.classList.contains('subrow') || row.classList.contains('sub-line'))

/** Rows that are not records: an expanded subitem row, a group label row, the empty-state row. */
const NOT_A_RECORD = (row: HTMLTableRowElement) =>
  IS_CHILD(row) ||
  row.classList.contains('group-row') ||
  !!row.querySelector(':scope > td.empty, :scope > td.bgroup-empty')

/** The height that shows a table's header plus its first `maxRows` records, or null when the
 *  table has `maxRows` records or fewer (then it needs no vertical scrollbar).
 *
 *  `ref` is the scroll box whose direct child is the <table>. The height is measured from the
 *  real rows, so rows of different heights, an open subitem row and a horizontal scrollbar
 *  all fit; it is measured again whenever the table resizes or its rows change. */
export function useRowCap(ref: RefObject<HTMLElement | null>, maxRows: number | undefined, enabled = true): number | null {
  const [cap, setCap] = useState<number | null>(null)

  useLayoutEffect(() => {
    const box = ref.current
    if (!enabled || !maxRows || !box) {
      setCap(null)
      return undefined
    }
    const measure = () => {
      const table = box.querySelector<HTMLTableElement>(':scope > table')
      if (!table) return setCap(null)
      const records = Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr')).filter((r) => !NOT_A_RECORD(r))
      if (records.length <= maxRows) return setCap(null)
      let end: Element = records[maxRows - 1]!
      for (let next = end.nextElementSibling; next && IS_CHILD(next); next = next.nextElementSibling) end = next
      // borders and a horizontal scrollbar take room inside the box too
      const chrome = box.offsetHeight - box.clientHeight
      setCap(Math.ceil(end.getBoundingClientRect().bottom - table.getBoundingClientRect().top + chrome))
    }
    measure()
    const resize = new ResizeObserver(measure)
    const table = box.querySelector(':scope > table')
    if (table) resize.observe(table)
    const rows = new MutationObserver(measure)
    rows.observe(box, { childList: true, subtree: true })
    return () => {
      resize.disconnect()
      rows.disconnect()
    }
  }, [ref, maxRows, enabled])

  return cap
}
