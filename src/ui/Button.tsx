import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: 'sm' | 'md'
  /** Shows a spinner and blocks clicks while work is under way. */
  loading?: boolean
  icon?: ReactNode
}

/** The one button. Wraps the shared `.btn` styles so legacy markup and new components look identical. */
export function Button({ variant = 'secondary', size = 'md', loading = false, icon, className = '', children, disabled, type = 'button', ...rest }: Props) {
  const cls = ['btn', variant === 'secondary' ? '' : variant, size === 'sm' ? 'sm' : '', loading ? 'is-loading' : '', className].filter(Boolean).join(' ')
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
}
