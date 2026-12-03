import { Segmented } from '../ui/Segmented'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

/** The person's choice. 'system' follows the operating system and changes with it. */
export type ThemePref = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

const KEY = 'cd-theme'

type Ctx = { pref: ThemePref; resolved: ResolvedTheme; setPref: (p: ThemePref) => void }
const ThemeContext = createContext<Ctx | null>(null)

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch { /* private mode or blocked storage: fall through to the default */ }
  return 'system'
}

function systemTheme(): ResolvedTheme {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function apply(resolved: ResolvedTheme, pref: ThemePref) {
  const root = document.documentElement
  root.setAttribute('data-theme', resolved)
  root.setAttribute('data-theme-pref', pref)
}

/** Keeps <html data-theme> in step with the choice. index.html sets the same attribute before first paint (no flash). */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref)
  const [system, setSystem] = useState<ResolvedTheme>(systemTheme)
  const resolved: ResolvedTheme = pref === 'system' ? system : pref

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const onChange = () => setSystem(mq.matches ? 'dark' : 'light')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => { apply(resolved, pref) }, [resolved, pref])

  const setPref = useCallback((p: ThemePref) => {
    setPrefState(p)
    try { localStorage.setItem(KEY, p) } catch { /* the choice still applies for this visit */ }
  }, [])

  const value = useMemo(() => ({ pref, resolved, setPref }), [pref, resolved, setPref])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): Ctx {
  const c = useContext(ThemeContext)
  if (!c) throw new Error('useTheme must be used inside <ThemeProvider>')
  return c
}

export type Density = 'comfortable' | 'compact'
const DENSITY_KEY = 'cd-density'

function readDensity(): Density {
  try {
    return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'
  } catch {
    return 'comfortable'
  }
}

/** Row density for tables and lists (Comfortable or Compact), kept in this browser. */
export function useDensity() {
  const [density, setDensityState] = useState<Density>(readDensity)
  useEffect(() => {
    document.documentElement.setAttribute('data-density', density)
  }, [density])
  const setDensity = useCallback((d: Density) => {
    setDensityState(d)
    try { localStorage.setItem(DENSITY_KEY, d) } catch { /* applies for this visit only */ }
  }, [])
  return { density, setDensity }
}

/** Light / Dark / System as a small segmented control. */
export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { pref, setPref } = useTheme()
  return (
    <Segmented<ThemePref>
      label="Theme"
      compact={compact}
      value={pref}
      onChange={setPref}
      options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]}
    />
  )
}

export function DensitySwitch({ compact = false }: { compact?: boolean }) {
  const { density, setDensity } = useDensity()
  return (
    <Segmented<Density>
      label="Row density"
      compact={compact}
      value={density}
      onChange={setDensity}
      options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]}
    />
  )
}
