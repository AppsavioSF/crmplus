import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { Loading } from './Loading'

/** A PDF shown inside the app: a dialog with the document in a frame, Download and Open in new tab.
 *  The blob is turned into a temporary address when the dialog opens and released when it closes.
 *  Where the browser cannot show a PDF inside a page (many phones), "Open in new tab" still works. */
export function PdfPreview({ title, blob, filename, problem, onClose, onDownload }: {
  title: string
  /** null while the document is being made */
  blob: Blob | null
  filename: string
  /** shown instead of the document when it could not be made */
  problem?: string | null
  onClose: () => void
  /** replaces the default download (a plain save of the blob) */
  onDownload?: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) { setUrl(null); return }
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])

  // Esc closes only this dialog, not the form or invoice underneath it
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  function save() {
    if (onDownload) return onDownload()
    if (!url) return
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  return (
    <Modal
      title={title}
      size="xl"
      portal
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
          {url && <a className="btn" href={url} target="_blank" rel="noopener noreferrer">Open in new tab</a>}
          <button className="btn primary" type="button" onClick={save} disabled={!url}>Download PDF</button>
        </>
      }
    >
      {problem ? (
        <div className="alert" role="alert">{problem}</div>
      ) : !url ? (
        <Loading label="Preparing the document" />
      ) : (
        <iframe className="doc-preview-frame doc-preview-pdf" src={`${url}#view=FitH`} title={title} />
      )}
    </Modal>
  )
}
