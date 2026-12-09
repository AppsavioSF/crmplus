import { useEffect, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Keeps Tab and Shift+Tab inside a panel while it is open, moves the focus into it when it opens (the first field,
 *  else the first control), and gives the focus back to what opened it when it closes. A dialog opened on top of the
 *  panel is left alone: the trap only acts while the focus is inside the panel. */
export function useFocusTrap(panel: RefObject<HTMLElement | null>, opts: { initial?: string } = {}) {
  const { initial } = opts
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const root = panel.current
    if (root) {
      const first = (initial ? root.querySelector<HTMLElement>(initial) : null) ?? root.querySelector<HTMLElement>('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])') ?? root.querySelector<HTMLElement>(FOCUSABLE)
      first?.focus()
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Tab' || !panel.current) return
      const here = document.activeElement
      if (!here || !panel.current.contains(here)) return
      const list = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
      const first = list[0]
      const last = list[list.length - 1]
      if (!first || !last) return
      if (e.shiftKey && here === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && here === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
    // runs once, when the panel opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
