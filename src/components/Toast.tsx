import { useEffect, useRef, useSyncExternalStore } from 'react'

/** Short messages after an action ("ORD-2026-0013: dispatch started."). They float at the bottom right of the
 *  screen (bottom of a phone screen), over whatever is in view, so they are seen wherever the page is scrolled.
 *  Success clears itself after 5 seconds; a warning or an error stays for 12 and can be dismissed. Pointing at a
 *  message keeps it open. */
export type ToastKind = 'success' | 'warning' | 'error'
interface ToastItem {
  id: number
  kind: ToastKind
  message: string
}

let items: ToastItem[] = []
let nextId = 1
const listeners = new Set<() => void>()
const timers = new Map<number, number>()
const emit = () => listeners.forEach((l) => l())
const life = (kind: ToastKind) => (kind === 'success' ? 5000 : 12000)

function arm(id: number, kind: ToastKind) {
  window.clearTimeout(timers.get(id))
  timers.set(id, window.setTimeout(() => dismissToast(id), life(kind)))
}

export function pushToast(kind: ToastKind, message: string): void {
  const id = nextId++
  // the same message twice in a row replaces the first instead of stacking
  items = [...items.filter((t) => t.message !== message), { id, kind, message }].slice(-4)
  emit()
  arm(id, kind)
}

export function dismissToast(id: number): void {
  window.clearTimeout(timers.get(id))
  timers.delete(id)
  items = items.filter((t) => t.id !== id)
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** A page's "banner" state shown as a toast: pass the page's { kind, text } and clear it once shown. */
export function BannerToast({ banner, onShown }: { banner: { kind: string; text: string } | null; onShown: () => void }) {
  const shown = useRef(onShown)
  shown.current = onShown
  useEffect(() => {
    if (!banner) return
    pushToast(banner.kind === 'ok' ? 'success' : banner.kind === 'warn' ? 'warning' : 'error', banner.text)
    shown.current()
  }, [banner])
  return null
}

const ICON: Record<ToastKind, string> = {
  success: 'M5 12.5l4.2 4.2L19 7',
  warning: 'M12 8v5m0 3.5v.5',
  error: 'M8 8l8 8m0-8l-8 8',
}

/** Mount once, near the root of the signed-in app. */
export function ToastHost() {
  const current = useSyncExternalStore(subscribe, () => items)
  if (current.length === 0) return null
  return (
    <div className="toast-host" aria-live="polite">
      {current.map((t) => (
        <div
          key={t.id}
          className={`toast ${t.kind}`}
          role={t.kind === 'error' ? 'alert' : 'status'}
          onMouseEnter={() => window.clearTimeout(timers.get(t.id))}
          onMouseLeave={() => arm(t.id, t.kind)}
          onFocus={() => window.clearTimeout(timers.get(t.id))}
          onBlur={() => arm(t.id, t.kind)}
        >
          <span className="toast-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[t.kind]} /></svg>
          </span>
          <span className="toast-text">{t.message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
