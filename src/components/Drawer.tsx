import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DeleteConfirmDialog } from './ConfirmDialog'
import { useFocusTrap } from '../ui/useFocusTrap'

/** The slide-in panel used for create/edit forms (same markup the Companies
 *  screen uses, shared so the new screens do not each carry a copy). */
export function Drawer({
  title,
  onClose,
  children,
  readOnly = false,
  footer,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  /** Action buttons pinned to the bottom of the panel, outside the scrolling content. */
  footer?: ReactNode
  /** View mode: every field is disabled and the Save / Delete buttons are hidden. */
  readOnly?: boolean
}) {
  const panelRef = useRef<HTMLElement>(null)
  // Callers pass a fresh onClose on every render; a ref keeps the key listener (and the focus) from being reset by typing.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useFocusTrap(panelRef, { initial: '.drawer-body input:not([disabled]), .drawer-body select:not([disabled]), .drawer-body textarea:not([disabled])' })
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <button className="scrim" type="button" aria-label="Close" onClick={onClose} />
      <aside ref={panelRef} className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header className="drawer-head">
          <h2>{title}</h2>
          <button className="btn ghost sm" type="button" onClick={onClose} aria-label="Close">
            <span className="drawer-close-text">Close</span>
            <svg className="drawer-close-x" aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </header>
        <div className="drawer-body">
          {readOnly ? (
            <>
              <div className="notice small">Viewing only. Use Actions → Edit on the list to change this record.</div>
              <fieldset disabled className="drawer-ro">
                {children}
              </fieldset>
            </>
          ) : (
            children
          )}
        </div>
        {footer && <footer className="drawer-foot">{footer}</footer>}
      </aside>
    </>
  )
}

/** Delete button for a drawer: it asks in the shared "Confirm Delete" modal first. */
export function DeleteControl({
  label,
  name,
  busy,
  onConfirm,
}: {
  label: string
  name: string
  busy: boolean
  onConfirm: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  // A successful delete closes the drawer (and this dialog with it); a failed one ends with
  // busy back to false, so close the dialog then and let the drawer show its error.
  const wasBusy = useRef(busy)
  useEffect(() => {
    if (wasBusy.current && !busy) setConfirming(false)
    wasBusy.current = busy
  }, [busy])
  return (
    <>
      <button className="btn danger push" type="button" onClick={() => setConfirming(true)} disabled={busy}>
        {label}
      </button>
      {confirming && (
        <DeleteConfirmDialog note={<>Record: <strong>{name}</strong></>} busy={busy} onConfirm={onConfirm} onClose={() => setConfirming(false)} />
      )}
    </>
  )
}