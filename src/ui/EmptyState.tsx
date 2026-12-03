import type { ReactNode } from 'react'

/** Shown instead of an empty table or chart: say what is missing and what to do about it. */
export function EmptyState({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ui-empty" role="status">
      <svg viewBox="0 0 48 48" aria-hidden="true" className="ui-empty-art">
        <rect x="8" y="12" width="32" height="26" rx="4" />
        <path d="M8 20h32M16 28h10M16 33h6" />
      </svg>
      <strong>{title}</strong>
      {hint && <p>{hint}</p>}
      {action}
    </div>
  )
}
