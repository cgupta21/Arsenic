import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

interface ModalProps {
  className: string
  titleId: string
  onClose: () => void
  children: ReactNode
}

export function Modal({ className, titleId, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement
    const underlying = document.querySelector<HTMLDialogElement>('dialog[open]')
    // The browser makes the rest of the document, including an underlying dialog, inert.
    dialog.showModal()
    dialog.querySelector('button')?.focus()
    if (underlying) underlying.inert = true
    return () => {
      if (underlying) underlying.inert = false
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  function moveFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, a[href], [tabindex="0"]'
    )).filter(control => control.getClientRects().length > 0)
    if (!controls.length) return
    // WebKit can skip links in its default Tab order. Include both provider links.
    event.preventDefault()
    const index = controls.findIndex(control => control === event.target)
    const next = event.shiftKey
      ? (index <= 0 ? controls.length - 1 : index - 1)
      : (index + 1) % controls.length
    controls[next].focus()
  }

  return (
    <dialog
      ref={ref}
      className={className}
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={moveFocus}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}
