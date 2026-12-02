import { useId, useState, type CSSProperties } from 'react'

/** The dashboard's chart kit: small SVG charts that take their colours from the theme, draw in when they first appear
 *  (see dashboard.css) and carry a text alternative. No chart library. */

export interface Pt { label: string; value: number; hint?: string }

const M = { l: 46, r: 10, t: 12, b: 26 }
/** Chart size in drawing units: the chart is scaled to its card, so a wide card draws on a wider canvas to keep the text the same size. */
export interface Dim { w: number; h: number }
const NORMAL: Dim = { w: 420, h: 190 }
const WIDE: Dim = { w: 860, h: 230 }

/** How many grid steps suit a rounded maximum (4 or 5, so every label is a round number). */
export function ticksFor(max: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(max)))
  const m = Math.round((max / p) * 10) / 10
  return m === 2.5 || m === 5 ? 5 : 4
}

/** A round upper bound for an axis: 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  const n = v / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p
}

const allZero = (data: Pt[]) => data.every((d) => !(d.value > 0))
const Empty = ({ text, h }: { text: string; h: number }) => <div className="chart-empty" style={{ minHeight: h }}>{text}</div>

const SrTable = ({ title, data, format }: { title: string; data: Pt[]; format: (n: number) => string }) => (
  <table className="sr-only">
    <caption>{title}</caption>
    <tbody>
      {data.map((d, i) => (
        <tr key={i}><th scope="row">{d.label}</th><td>{format(d.value)}</td></tr>
      ))}
    </tbody>
  </table>
)

/** A tiny trend line for a card. */
export function Sparkline({ values, color = 'var(--brand)', height = 34 }: { values: number[]; color?: string; height?: number }) {
  const id = useId().replace(/:/g, '')
  const max = Math.max(...values, 0)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  const pts = values.map((v, i) => [values.length === 1 ? 50 : (i / (values.length - 1)) * 100, 28 - ((v - min) / span) * 24] as const)
  if (values.length < 2 || max === min) {
    return (
      <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" height={height} aria-hidden="true">
        <line x1="0" y1="26" x2="100" y2="26" stroke="var(--border-strong)" strokeWidth="1.5" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      </svg>
    )
  }
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ')
  const area = `${line} L100 30 L0 30 Z`
  return (
    <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" height={height} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} className="dash-fade" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pathLength={1} className="dash-draw" />
    </svg>
  )
}

function Axes({ max, format, dim }: { max: number; format: (n: number) => string; dim: Dim }) {
  const { w: W, h: H } = dim
  const ticks = ticksFor(max)
  const rows = Array.from({ length: ticks + 1 }, (_, i) => (max / ticks) * i)
  return (
    <g className="chart-axis">
      {rows.map((v, i) => {
        const y = H - M.b - (v / max) * (H - M.t - M.b)
        return (
          <g key={i}>
            <line x1={M.l} x2={W - M.r} y1={y} y2={y} className="chart-grid" />
            <text x={M.l - 6} y={y + 3.5} textAnchor="end">{format(v)}</text>
          </g>
        )
      })}
    </g>
  )
}

function Tip({ x, y, lines, dim }: { x: number; y: number; lines: string[]; dim: Dim }) {
  const W = dim.w
  const w = Math.max(...lines.map((l) => l.length)) * 6.2 + 14
  const h = lines.length * 14 + 8
  const left = Math.min(Math.max(x - w / 2, 2), W - w - 2)
  const top = Math.max(y - h - 8, 2)
  return (
    <g className="chart-tip" pointerEvents="none">
      <rect x={left} y={top} width={w} height={h} rx="6" />
      {lines.map((l, i) => <text key={i} x={left + 7} y={top + 15 + i * 14} className={i === 0 ? 'tip-head' : ''}>{l}</text>)}
    </g>
  )
}

/** A filled line chart over labelled points (revenue by month). */
export function AreaChart({ data, format, title, color = 'var(--brand)', wide = false, emptyText = 'Nothing recorded in this period' }: { data: Pt[]; format: (n: number) => string; title: string; color?: string; wide?: boolean; emptyText?: string }) {
  const dim = wide ? WIDE : NORMAL
  const { w: W, h: H } = dim
  const id = useId().replace(/:/g, '')
  const [hot, setHot] = useState<number | null>(null)
  const max = niceMax(Math.max(...data.map((d) => d.value), 0))
  const n = data.length
  const x = (i: number) => M.l + (n === 1 ? (W - M.l - M.r) / 2 : (i / (n - 1)) * (W - M.l - M.r))
  const y = (v: number) => H - M.b - (v / max) * (H - M.t - M.b)
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`).join(' ')
  const area = n ? `${line} L${x(n - 1).toFixed(1)} ${H - M.b} L${x(0).toFixed(1)} ${H - M.b} Z` : ''
  const hp = hot === null ? null : data[hot]
  if (allZero(data)) return <Empty text={emptyText} h={H * 0.7} />
  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="chart" onMouseLeave={() => setHot(null)}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.32" />
            <stop offset="1" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <Axes max={max} format={format} dim={dim} />
        {data.map((d, i) => <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="chart-x">{d.label}</text>)}
        {n > 0 && <path d={area} fill={`url(#${id})`} className="dash-fade" />}
        {n > 0 && <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="dash-draw" />}
        {data.map((d, i) => (
          <circle key={i} cx={x(i)} cy={y(d.value)} r={hot === i ? 5 : 3.2} fill="var(--surface)" stroke={color} strokeWidth="2" className="dash-fade" />
        ))}
        {data.map((d, i) => (
          <rect key={i} x={x(i) - (W - M.l - M.r) / Math.max(n - 1, 1) / 2} y={M.t} width={(W - M.l - M.r) / Math.max(n - 1, 1)} height={H - M.t - M.b} fill="transparent"
            tabIndex={0} aria-label={`${d.label}: ${format(d.value)}`} onMouseEnter={() => setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)} />
        ))}
        {hp && hot !== null && <Tip dim={dim} x={x(hot)} y={y(hp.value)} lines={[hp.label, format(hp.value), ...(hp.hint ? [hp.hint] : [])]} />}
      </svg>
      <SrTable title={title} data={data} format={format} />
    </div>
  )
}

/** Vertical bars over labelled points (dispatch by day, aging). `tone` colours a bar by its value; `showEvery` thins the x labels. */
export function BarChart({ data, format, title, color = 'var(--brand)', showEvery = 1, tones, wide = false, emptyText = 'Nothing recorded in this period' }: { data: Pt[]; format: (n: number) => string; title: string; color?: string; showEvery?: number; tones?: string[]; wide?: boolean; emptyText?: string }) {
  const dim = wide ? WIDE : NORMAL
  const { w: W, h: H } = dim
  const [hot, setHot] = useState<number | null>(null)
  const max = niceMax(Math.max(...data.map((d) => d.value), 0))
  const n = Math.max(data.length, 1)
  const slot = (W - M.l - M.r) / n
  const bw = Math.min(slot * 0.62, 34)
  const y = (v: number) => H - M.b - (v / max) * (H - M.t - M.b)
  const hp = hot === null ? null : data[hot]
  if (allZero(data)) return <Empty text={emptyText} h={H * 0.7} />
  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="chart" onMouseLeave={() => setHot(null)}>
        <Axes max={max} format={format} dim={dim} />
        {data.map((d, i) => {
          const cx = M.l + slot * i + slot / 2
          const top = y(d.value)
          return (
            <g key={i}>
              {i % showEvery === 0 && <text x={cx} y={H - 8} textAnchor="middle" className="chart-x">{d.label}</text>}
              <rect x={cx - bw / 2} y={top} width={bw} height={Math.max(H - M.b - top, d.value > 0 ? 2 : 0)} rx="3.5"
                fill={tones?.[i] ?? color} opacity={hot === null || hot === i ? 1 : 0.55} className="dash-bar" style={{ '--i': i } as CSSProperties} />
              <rect x={cx - slot / 2} y={M.t} width={slot} height={H - M.t - M.b} fill="transparent" tabIndex={0}
                aria-label={`${d.label}: ${format(d.value)}`} onMouseEnter={() => setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)} />
            </g>
          )
        })}
        {hp && hot !== null && <Tip dim={dim} x={M.l + slot * hot + slot / 2} y={y(hp.value)} lines={[hp.label, format(hp.value), ...(hp.hint ? [hp.hint] : [])]} />}
      </svg>
      <SrTable title={title} data={data} format={format} />
    </div>
  )
}

export interface StackRow { label: string; parts: { key: string; label: string; value: number; color: string }[]; href?: string }

/** Horizontal stacked bars, one row per group (tasks by board and status). */
export function StackedBars({ rows, title }: { rows: StackRow[]; title: string }) {
  const max = Math.max(...rows.map((r) => r.parts.reduce((s, p) => s + p.value, 0)), 1)
  return (
    <div className="stacked" role="img" aria-label={title}>
      {rows.map((r, i) => {
        const total = r.parts.reduce((s, p) => s + p.value, 0)
        return (
          <div key={r.label} className="stack-row">
            <span className="stack-label">{r.href ? <a href={r.href}>{r.label}</a> : r.label}</span>
            <span className="stack-track">
              <span className="stack-fill" style={{ width: `${(total / max) * 100}%`, '--i': i } as CSSProperties}>
                {r.parts.filter((p) => p.value > 0).map((p) => (
                  <span key={p.key} style={{ flex: p.value, background: p.color }} title={`${p.label}: ${p.value}`} />
                ))}
              </span>
            </span>
            <span className="stack-num">{total}</span>
          </div>
        )
      })}
    </div>
  )
}

/** A ranked list of horizontal bars (top buyers by outstanding). */
export function HBars({ rows, format, color = 'var(--c3)' }: { rows: Pt[]; format: (n: number) => string; color?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul className="hbars">
      {rows.map((r, i) => (
        <li key={`${r.label}-${i}`}>
          <span className="hb-label" title={r.label}>{r.label}</span>
          <span className="hb-track"><span className="hb-fill" style={{ width: `${(r.value / max) * 100}%`, background: color, '--i': i } as CSSProperties} /></span>
          <span className="hb-val">{format(r.value)}</span>
        </li>
      ))}
    </ul>
  )
}

/** A ring with a centre label (task health). */
export function Donut({ slices, centre, sub, size = 120 }: { slices: { label: string; value: number; color: string }[]; centre: string; sub: string; size?: number }) {
  const total = slices.reduce((s, x) => s + x.value, 0)
  const r = 42
  const c = 2 * Math.PI * r
  let acc = 0
  return (
    <div className="donut" style={{ width: size }}>
      <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={`${centre} ${sub}`}>
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="14" />
        {total > 0 && slices.filter((s) => s.value > 0).map((s) => {
          const len = (s.value / total) * c
          const el = (
            <circle key={s.label} cx="60" cy="60" r={r} fill="none" stroke={s.color} strokeWidth="14" strokeLinecap="butt"
              strokeDasharray={`${Math.max(len - 1.5, 0)} ${c}`} strokeDashoffset={-acc} transform="rotate(-90 60 60)" className="dash-ring">
              <title>{`${s.label}: ${s.value}`}</title>
            </circle>
          )
          acc += len
          return el
        })}
        <text x="60" y="58" textAnchor="middle" className="donut-num">{centre}</text>
        <text x="60" y="75" textAnchor="middle" className="donut-sub">{sub}</text>
      </svg>
    </div>
  )
}

/** Funnel: one tapering bar per step, widths relative to the largest step. */
export function Funnel({ steps }: { steps: { key: string; label: string; count: number }[] }) {
  const max = Math.max(...steps.map((s) => s.count), 1)
  return (
    <ol className="funnel">
      {steps.map((s, i) => {
        const prev = steps[i - 1]
        const conv = prev && prev.count > 0 ? Math.round((s.count / prev.count) * 100) : null
        return (
          <li key={s.key}>
            <span className="fn-label">{s.label}</span>
            <span className="fn-track">
              <span className="fn-bar" style={{ width: `${Math.max((s.count / max) * 100, s.count > 0 ? 6 : 0)}%`, '--i': i } as CSSProperties} />
            </span>
            <span className="fn-num">{s.count.toLocaleString('en-IN')}{conv !== null && <small> {conv}%</small>}</span>
          </li>
        )
      })}
    </ol>
  )
}
