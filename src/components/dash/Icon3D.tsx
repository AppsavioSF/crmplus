import { useId, type ReactNode } from 'react'

/** The dashboard's 3D-style icons: a thick, glossy rounded block with a white sign on its face. They are drawn in SVG
 *  (about 1 KB each, no images, no WebGL), so they stay sharp at any size and work in light and dark. The tilt on hover
 *  and the slow float are CSS (see dashboard.css) and are switched off with the dashboard's animation toggle. */

export type IconName =
  | 'revenue' | 'collection' | 'dispatch' | 'billing' | 'leads' | 'deals'
  | 'confirm' | 'tasks' | 'cheque' | 'visit' | 'alert' | 'people'

export type IconTone = 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'teal' | 'pink'

const TONES: Record<IconTone, { light: string; mid: string; dark: string }> = {
  blue: { light: '#8aa0ff', mid: '#4a62e8', dark: '#2a3aa8' },
  green: { light: '#62dcab', mid: '#1fa97a', dark: '#0e7352' },
  amber: { light: '#ffd887', mid: '#f0a21f', dark: '#b0720c' },
  red: { light: '#ff9f90', mid: '#ec5a47', dark: '#a8301f' },
  purple: { light: '#c5a8ff', mid: '#8e5df0', dark: '#5b34b5' },
  teal: { light: '#74e6e9', mid: '#1fb5bd', dark: '#107d85' },
  pink: { light: '#ffa2d4', mid: '#e0508f', dark: '#9c2a63' },
}

/** The signs, drawn on a 24 x 24 grid, white strokes. */
const GLYPHS: Record<IconName, ReactNode> = {
  revenue: (
    <>
      <ellipse cx="12" cy="6.5" rx="7" ry="2.8" fill="rgba(255,255,255,.35)" />
      <path d="M5 6.5v5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-5" />
      <path d="M5 11.5v5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-5" />
    </>
  ),
  collection: (
    <>
      <path d="M4.5 7.5A2.5 2.5 0 0 1 7 5h10v3" />
      <rect x="3" y="8" width="18" height="11" rx="2.5" fill="rgba(255,255,255,.28)" />
      <circle cx="16.5" cy="13.5" r="1.3" fill="#fff" />
    </>
  ),
  dispatch: (
    <>
      <path d="M2.5 7h11v9h-11z" fill="rgba(255,255,255,.28)" />
      <path d="M13.5 10h4l3 3v3h-7z" fill="rgba(255,255,255,.28)" />
      <circle cx="6.5" cy="17.5" r="1.9" fill="#fff" />
      <circle cx="16.5" cy="17.5" r="1.9" fill="#fff" />
    </>
  ),
  billing: (
    <>
      <path d="M6 3h9l4 4v14H6z" fill="rgba(255,255,255,.28)" />
      <path d="M15 3v4h4" />
      <path d="M9 12h7M9 15h7M9 18h4" />
    </>
  ),
  leads: <path d="M3.5 5h17l-6.5 8v6l-4-2v-4z" fill="rgba(255,255,255,.3)" />,
  deals: (
    <>
      <path d="M2.5 12.5 7 8l5 2 5-2 4.5 4.5-4.5 4.5-3-1-2 2-2-2-3 1z" fill="rgba(255,255,255,.28)" />
      <path d="M9.5 12.5l2 2" />
    </>
  ),
  confirm: (
    <>
      <path d="M6 3h9l4 4v14H6z" fill="rgba(255,255,255,.28)" />
      <path d="M9 13l2.5 2.5L16 11" />
    </>
  ),
  tasks: (
    <>
      <rect x="4" y="4" width="16" height="17" rx="2.5" fill="rgba(255,255,255,.28)" />
      <path d="M8 10l1.6 1.6L12.5 8.7M8 16l1.6 1.6 2.9-2.9M15 10h2M15 16h2" />
    </>
  ),
  cheque: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" fill="rgba(255,255,255,.28)" />
      <path d="M6 10h8M6 14h5M16 15l2-3 2 3" />
    </>
  ),
  visit: (
    <>
      <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" fill="rgba(255,255,255,.28)" />
      <circle cx="12" cy="10" r="2.5" fill="#fff" />
    </>
  ),
  alert: (
    <>
      <path d="M6 17v-6a6 6 0 1 1 12 0v6l2 2H4z" fill="rgba(255,255,255,.28)" />
      <path d="M10 21.5h4" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8.5" r="3" fill="rgba(255,255,255,.3)" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <circle cx="17" cy="9.5" r="2.3" fill="rgba(255,255,255,.3)" />
      <path d="M16 14.3c3 0 5 2 5 5.2" />
    </>
  ),
}

export function Icon3D({ name, tone = 'blue', size = 48, float = false }: { name: IconName; tone?: IconTone; size?: number; float?: boolean }) {
  const uid = useId().replace(/:/g, '')
  const c = TONES[tone]
  return (
    <span className={`i3d${float ? ' i3d-float' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 48 48" width={size} height={size}>
        <defs>
          <linearGradient id={`${uid}f`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={c.light} />
            <stop offset="1" stopColor={c.mid} />
          </linearGradient>
          <linearGradient id={`${uid}s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={c.mid} />
            <stop offset="1" stopColor={c.dark} />
          </linearGradient>
          <radialGradient id={`${uid}g`} cx="0.3" cy="0.15" r="0.7">
            <stop offset="0" stopColor="#fff" stopOpacity="0.65" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* the thickness of the block, then its face, then the gloss */}
        <rect x="5" y="9" width="38" height="35" rx="12" fill={`url(#${uid}s)`} />
        <rect x="5" y="4" width="38" height="36" rx="12" fill={`url(#${uid}f)`} />
        <rect x="5" y="4" width="38" height="36" rx="12" fill={`url(#${uid}g)`} />
        <rect x="5.6" y="4.6" width="36.8" height="34.8" rx="11.4" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="1" />
        <g
          transform="translate(12 10) scale(1.0)"
          fill="none"
          stroke="#fff"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ filter: 'drop-shadow(0 1.5px 1px rgba(0,0,0,.32))' }}
        >
          {GLYPHS[name]}
        </g>
      </svg>
    </span>
  )
}
