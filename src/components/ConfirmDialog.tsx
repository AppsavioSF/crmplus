import type { ReactNode } from 'react'
import { Modal } from './Modal'

/** A small "are you sure" dialog, used by the row Actions → Delete. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel = 'Delete',
  busyLabel = 'Working…',
  busy = false,
  portal = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  children: ReactNode
  confirmLabel?: string
  busyLabel?: string
  busy?: boolean
  /** Render outside the current subtree (needed when opened from inside a drawer). */
  portal?: boolean
  error?: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Modal
      title={title}
      size="sm"
      portal={portal}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn danger" type="button" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </>
      }
    >
      {error && <div className="alert">{error}</div>}
      <div>{children}</div>
    </Modal>
  )
}

/** The one delete confirmation Master Data and Leads use: a centred modal titled
 *  "Confirm Delete" with Cancel and Delete. `count` > 1 words it for a bulk delete;
 *  `note` adds a screen's own caveat (e.g. a record still in use cannot be deleted). */
export function DeleteConfirmDialog({
  count = 1,
  note,
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  count?: number
  note?: ReactNode
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <ConfirmDialog title="Confirm Delete" confirmLabel="Delete" busyLabel="Deleting…" busy={busy} error={error} portal onConfirm={onConfirm} onClose={onClose}>
      <p className="confirm-msg">
        {count > 1 ? `Are you sure you want to delete these ${count} records?` : 'Are you sure you want to delete this record?'}
      </p>
      {note && <p className="confirm-note muted small">{note}</p>}
    </ConfirmDialog>
  )
}
