import { DensitySwitch, ThemeSwitch, useTheme } from '../theme/ThemeProvider'
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, Skeleton, Stat, StatusLabel } from '../ui'
import { useState } from 'react'

/** Style tile for the redesign: every token and the core components in one place, in the current theme.
 *  Open at /design. It reads no data and changes nothing; use it to review colour, type and components. */

const SWATCHES: { group: string; items: [string, string][] }[] = [
  { group: 'Neutrals', items: [['ground', 'Page'], ['surface', 'Card'], ['surface-2', 'Subtle'], ['surface-3', 'Hover / track'], ['border', 'Border'], ['border-strong', 'Input border'], ['ink', 'Text'], ['ink-2', 'Text 2'], ['ink-3', 'Text 3 (hints)']] },
  { group: 'Brand', items: [['brand', 'Primary (pepper)'], ['brand-hover', 'Primary hover'], ['brand-soft', 'Primary tint'], ['brand-line', 'Primary line'], ['border-input', 'Input border']] },
  { group: 'State', items: [['good', 'Good'], ['good-soft', 'Good tint'], ['warn', 'Warning'], ['warn-soft', 'Warning tint'], ['crit', 'Critical'], ['crit-soft', 'Critical tint'], ['info', 'Info'], ['info-soft', 'Info tint'], ['money', 'Money']] },
  { group: 'Charts', items: [['c1', 'Series 1'], ['c2', 'Series 2'], ['c3', 'Series 3'], ['c4', 'Series 4']] },
]
const TONES = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'purple', 'grey']
const TYPE: [string, string, string][] = [
  ['2xl', '30px', 'Dashboard figure'],
  ['xl', '24px', 'Page title'],
  ['lg', '20px', 'Section title'],
  ['md', '16px', 'Card title'],
  ['base', '14px', 'Body text and tables'],
  ['sm', '13px', 'Secondary text'],
  ['xs', '12px', 'Labels and hints'],
]

export default function Design() {
  const { pref, resolved } = useTheme()
  const [period, setPeriod] = useState<'7' | '30' | '90'>('30')
  return (
    <div className="ds">
      <div className="page-head">
        <div>
          <h1>Design system</h1>
          <p className="page-sub">Salt and pepper: white, light grey, mid grey and charcoal; muted green, amber, red and blue only for meaning. Showing the {resolved} theme (your choice: {pref}). A review page only: it reads no data.</p>
        </div>
        <ThemeSwitch />
      </div>

      {SWATCHES.map((g) => (
        <section key={g.group}>
          <h2>{g.group}</h2>
          <div className="ds-swatches">
            {g.items.map(([v, label]) => (
              <div className="ds-sw" key={v}>
                <i style={{ background: `var(--${v})` }} />
                <span>{label}<br /><code>--{v}</code></span>
              </div>
            ))}
          </div>
        </section>
      ))}

      <section>
        <h2>Type (Inter)</h2>
        <div className="ds-type">
          {TYPE.map(([k, px, use]) => (
            <div key={k}>
              <small>{px}</small>
              <span style={{ fontSize: `var(--fs-${k})` }}>{use}: Sales confirmation SC-000123{k === '2xl' ? ' ₹ 4,25,000' : ''}</span>
            </div>
          ))}
          <div><small>Numbers</small><span className="mono">₹ 1,23,456.00 &nbsp; 0123456789 (tabular)</span></div>
        </div>
      </section>

      <section>
        <h2>Buttons</h2>
        <div className="ds-row">
          <button type="button" className="btn primary">New deal</button>
          <button type="button" className="btn">Cancel</button>
          <button type="button" className="btn ghost">Ghost</button>
          <button type="button" className="btn danger">Delete</button>
          <button type="button" className="btn primary" disabled>Disabled</button>
          <button type="button" className="btn sm">Small</button>
        </div>
      </section>

      <section>
        <h2>Form fields</h2>
        <div className="form-grid">
          <div className="field"><label htmlFor="ds-a">Buyer name</label><input id="ds-a" placeholder="Start typing…" /></div>
          <div className="field"><label htmlFor="ds-b">Status</label><select id="ds-b"><option>Open</option><option>Closed</option></select></div>
          <div className="field">
            <label htmlFor="ds-c">Remarks</label>
            <input id="ds-c" defaultValue="Filled value" />
            <p className="field-hint">A short hint under the field.</p>
          </div>
        </div>
      </section>

      <section>
        <h2>Status labels and chips</h2>
        <div className="ds-row">
          {TONES.map((t) => <span key={t} className={`status-pill tone-${t}`}>{t.charAt(0).toUpperCase() + t.slice(1)}</span>)}
        </div>
        <div className="ds-row">
          <span className="chip">Neutral</span>
          <span className="chip brand">Brand</span>
          <span className="chip good">Good</span>
          <span className="chip warn">Warning</span>
          <span className="chip bad">Critical</span>
        </div>
      </section>

      <section>
        <h2>Messages</h2>
        <div className="alert">Critical: something needs attention before you continue.</div>
        <div className="alert warn">Warning: check these details.</div>
        <div className="notice">Information: a neutral note for the person reading.</div>
      </section>

      <section>
        <h2>Table</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Confirmation</th><th>Buyer</th><th>Status</th><th className="right">Amount</th></tr></thead>
            <tbody>
              <tr><td>SC-000123</td><td>Sri Lakshmi Mills</td><td><span className="status-pill tone-green">Dispatched</span></td><td className="right mono">₹ 4,25,000</td></tr>
              <tr><td>SC-000124</td><td>Annapurna Textiles</td><td><span className="status-pill tone-orange">Part dispatched</span></td><td className="right mono">₹ 1,80,500</td></tr>
              <tr><td>SC-000125</td><td>Kaveri Spinning</td><td><span className="status-pill tone-grey">Pending</span></td><td className="right mono">₹ 96,000</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>Components (src/ui)</h2>
        <PageHeader title="Page header" subtitle="A title, one line of help, and the main action on the right." actions={<><Button>Export</Button><Button variant="primary">New deal</Button></>} />
        <div className="ds-row">
          <Segmented<'7' | '30' | '90'> label="Period" value={period} onChange={setPeriod} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
          <DensitySwitch />
          <Button variant="primary" loading>Saving</Button>
          <Badge>12</Badge><Badge tone="good">Paid</Badge><StatusLabel tone="orange">Part dispatched</StatusLabel>
        </div>
        <div className="ds-row">
          <Stat label="Outstanding" value="₹ 30.1 K" hint="₹ 30.1 K overdue" />
          <Stat label="Open tasks" value="35" hint="20 overdue" />
        </div>
        <Card title="Card with actions" actions={<Button size="sm">View all</Button>}>
          <Skeleton lines={3} />
        </Card>
        <Card padded={false}><EmptyState title="Nothing here yet" hint="Say what is missing and what to do about it." action={<Button variant="primary">Add the first one</Button>} /></Card>
      </section>

      <section>
        <h2>Space and depth</h2>
        <div className="ds-space">
          {[4, 8, 12, 16, 20, 24, 32, 40].map((n) => <i key={n} style={{ width: n, height: n }} title={`${n}px`} />)}
        </div>
        <div className="ds-shadows">
          <div style={{ boxShadow: 'var(--shadow)' }}>card</div>
          <div style={{ boxShadow: 'var(--shadow-lift)' }}>raised</div>
          <div style={{ boxShadow: 'var(--shadow-pop)' }}>popover</div>
        </div>
      </section>
    </div>
  )
}
