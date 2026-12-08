import type { ReactNode } from 'react'

export function Card({ title, actions, children, padded = true, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; padded?: boolean; className?: string }) {
  return (
    <section className={`ui-card ${padded ? 'pad' : ''} ${className}`.trim()}>
      {(title || actions) && (
        <header className="ui-card-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="ui-card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}
