/** A short either/or choice (Light / Dark / System, 7 days / 30 days). Arrow keys move between the options. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  compact = false,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  label: string
  compact?: boolean
}) {
  return (
    <div className={`theme-switch${compact ? ' compact' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          className={value === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
            if (!d) return
            e.preventDefault()
            const at = (i + d + options.length) % options.length
            const next = options[at]
            if (next) {
              onChange(next.value)
              ;(e.currentTarget.parentElement?.children[at] as HTMLElement | undefined)?.focus()
            }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
