import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

const KEY = 'dash-animations'

/** Whether the dashboard may animate: on by default, off when the person asked for less motion in their system
 *  settings or switched the dashboard's own toggle off. */
export function useMotion(): [boolean, (on: boolean) => void] {
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const [on, setOn] = useState<boolean>(() => {
    try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
  })
  const set = useCallback((v: boolean) => {
    setOn(v)
    try { localStorage.setItem(KEY, v ? 'on' : 'off') } catch { /* private window: keep it for this visit only */ }
  }, [])
  return [on && !reduced, set]
}

/** True once the element has scrolled into view (and stays true), so a card animates when it is first seen. */
export function useInView<T extends Element>(): [RefObject<T>, boolean] {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() }
    }, { threshold: 0.15 })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return [ref, seen]
}

/** A number that counts up to `target` (about 0.8 s, ease-out) when `run` is true; when the target changes later it
 *  moves from where it is. With `run` false or animations off it simply shows the target. */
export function useCountUp(target: number, run: boolean, duration = 800): number {
  const [shown, setShown] = useState(run ? 0 : target)
  const from = useRef(run ? 0 : target)
  useEffect(() => {
    if (!run) { setShown(target); from.current = target; return }
    const start = performance.now()
    const a = from.current
    let raf = 0
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration)
      const e = 1 - Math.pow(1 - p, 3)
      const v = a + (target - a) * e
      setShown(v)
      from.current = v
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, run, duration])
  return shown
}
