/**
 * 危险操作二次确认：以命令式 `confirmAction()` 弹出，返回 Promise<boolean>。
 * 复用 app.css 中的 .gp-confirm 样式（墨玉 Mono），支持 Esc 取消 / Enter 确认 / 点遮罩取消。
 * @module dsh-git-panel/client/ConfirmDialog
 */
import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'

export interface ConfirmOptions {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  /** 破坏性操作用红色确认按钮。 */
  danger?: boolean
}

function ConfirmHost({ opts, onDone }: { opts: ConfirmOptions; onDone: (value: boolean) => void }): React.ReactElement {
  const okRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    okRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onDone(false)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        onDone(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDone])

  return (
    <div
      className="gp-confirm-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onDone(false)
      }}
    >
      <div className="gp-confirm" role="alertdialog" aria-modal="true" aria-label={opts.title}>
        <div className="gp-confirm-title">{opts.title}</div>
        {opts.description ? <div className="gp-confirm-desc">{opts.description}</div> : null}
        <div className="gp-confirm-actions">
          <button type="button" className="gp-btn" onClick={() => onDone(false)}>
            {opts.cancelLabel ?? 'Cancel'}
          </button>
          <button
            ref={okRef}
            type="button"
            className={`gp-btn ${opts.danger === true ? 'primary danger-fill' : 'primary'}`}
            onClick={() => onDone(true)}
          >
            {opts.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 弹出确认框，解析为用户的选择。 */
export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    let settled = false
    const finish = (value: boolean): void => {
      if (settled) return
      settled = true
      root.unmount()
      host.remove()
      resolve(value)
    }
    root.render(<ConfirmHost opts={opts} onDone={finish} />)
  })
}
