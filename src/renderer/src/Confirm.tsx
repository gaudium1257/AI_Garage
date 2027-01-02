import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  title: string
  children: ReactNode
  action: string
  danger?: boolean
  disabled?: boolean
  confirm(): void
  close(): void
}

export function Confirm({ title, children, action, danger, disabled, confirm, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    cancel.current?.focus()
  }, [])
  return (
    <dialog ref={dialog} onClose={close} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      {children}
      <div className="buttons end">
        <button ref={cancel} className="act" onClick={close}>
          취소
        </button>
        <button
          className={danger ? 'act danger' : 'act main'}
          disabled={disabled}
          onClick={() => {
            close()
            confirm()
          }}
        >
          {action}
        </button>
      </div>
    </dialog>
  )
}
