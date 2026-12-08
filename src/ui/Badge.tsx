import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'brand' | 'good' | 'warn' | 'bad'

/** A small label for a count or a fixed fact (not a workflow status: use StatusLabel for that). */
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={tone === 'neutral' ? 'chip' : `chip ${tone}`}>{children}</span>
}

export type StatusTone = 'blue' | 'teal' | 'green' | 'yellow' | 'orange' | 'red' | 'purple' | 'grey'

/** A workflow status: a soft tinted pill with a dot. The colour never carries the meaning alone: the words do. */
export function StatusLabel({ tone = 'grey', children }: { tone?: StatusTone; children: ReactNode }) {
  return <span className={`status-pill tone-${tone}`}>{children}</span>
}
