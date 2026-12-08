import type { ReactNode } from 'react'

/** The title row every screen starts with: a title, one line of help, and the main action on the right. */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ui-page-head">
      <div className="ui-page-head-text">
        <h1>{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="ui-page-head-actions">{actions}</div>}
    </div>
  )
}
