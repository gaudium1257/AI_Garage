import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  title: string
  children: ReactNode
  action: string
  danger?: boolean
  confirm(): void
  close(): void
}

export function Confirm({ title, children, action, danger, confirm, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog ref={dialog} onClose={close} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      {children}
      <div className="buttons end">
        <button className="act" autoFocus onClick={close}>
          취소
        </button>
        <button
          className={danger ? 'act danger' : 'act main'}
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
