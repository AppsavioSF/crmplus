import { useEffect, type RefObject } from 'react'

/** Marks every column heading inside a <thead> with scope="col", so screen readers announce which column a cell belongs to.
 *  Done once here for all screens (there are hundreds of headings) instead of by hand in each table. */
export function useTableA11y(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current
    if (!el) return
    let queued = false
    const fix = () => {
      queued = false
      el.querySelectorAll('thead th:not([scope])').forEach((th) => th.setAttribute('scope', 'col'))
    }
    const mo = new MutationObserver(() => {
      if (queued) return
      queued = true
      requestAnimationFrame(fix)
    })
    fix()
    mo.observe(el, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [root])
}
