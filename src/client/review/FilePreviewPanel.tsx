/**
 * 文件源码预览与原地编辑一体面板：底层 highlight.js 彩色高亮 + 顶层透明 <textarea> 叠合编辑，
 * 非折行下带同步等宽行号；保留原文件 CRLF/LF 行尾并通过 /git-panel/save-file 安全写回。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { GitPanelApi } from '../api.ts'
import { tError, useT } from '../i18n.ts'
import { icon } from '../icons.tsx'
import { ensureStyle } from '../Panel.tsx'
import { computeToggleComment } from './code-comment.ts'
import { detectEol, highlightPreviewHtml } from './code-highlight.ts'
import { reviewStore } from './review-store.ts'

export interface FilePreviewPanelProps {
  sessionId?: string
  api: GitPanelApi
  cwd: string
  file: string
  onBack?: () => void
}

/** 仅内存中按「仓库::文件」暂存尚未保存的编辑草稿，防止切换文件误丢半途修改。 */
const unsavedDrafts = new Map<string, string>()

export const FilePreviewPanel = memo(function FilePreviewPanel(props: FilePreviewPanelProps) {
  const { sessionId, api, cwd, file, onBack } = props
  ensureStyle()
  const t = useT()
  const [baselineText, setBaselineText] = useState('')
  const [draft, setDraft] = useState('')
  const [binary, setBinary] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionNote, setActionNote] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null)
  const [saving, setSaving] = useState(false)
  const [wrap, setWrap] = useState(false)
  const [fontSize, setFontSize] = useState(12.5)
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false)
  const pendingLeaveActionRef = useRef<(() => void) | null>(null)

  const draftKey = `${cwd}::${file}`

  useEffect(() => {
    let cancelled = false
    pendingLeaveActionRef.current = null
    setConfirmLeaveOpen(false)
    setLoading(true)
    setError(null)
    setActionNote(null)
    api.readFile(cwd, file).then((res) => {
      if (cancelled) return
      setLoading(false)
      if (!res.ok) {
        setError(tError(res.error.code, res.error.message) || t('diff.loadFailed'))
        return
      }
      if (!res.value.ok) {
        setError(tError(res.value.error?.code, res.value.error?.message ?? '') || t('diff.loadFailed'))
        return
      }
      const raw = res.value.text
      const normalized = raw.replace(/\r\n?/gu, '\n')
      setBinary(res.value.binary)
      setTruncated(res.value.truncated)
      setBaselineText(raw)
      const editableNext = !res.value.binary && !res.value.truncated
      const heldDraft = editableNext ? unsavedDrafts.get(`${cwd}::${file}`) : undefined
      setDraft(heldDraft !== undefined ? heldDraft : normalized)
    }).catch((err) => {
      if (cancelled) return
      setLoading(false)
      setError(String(err))
    })
    return () => { cancelled = true }
  }, [api, cwd, file, t])

  const normalizedBaseline = useMemo(() => baselineText.replace(/\r\n?/gu, '\n'), [baselineText])
  const originalEol = useMemo(() => detectEol(baselineText), [baselineText])
  const editable = !loading && error === null && !binary && !truncated
  const dirty = editable && draft !== normalizedBaseline
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  useEffect(() => {
    return reviewStore.setPreviewLeaveGuard(sessionId, (proceed) => {
      if (!dirtyRef.current) return false
      pendingLeaveActionRef.current = proceed
      setConfirmLeaveOpen(true)
      return true
    })
  }, [sessionId])

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const handleChange = useCallback((next: string): void => {
    setDraft(next)
    setActionNote(null)
    if (next === normalizedBaseline) {
      unsavedDrafts.delete(draftKey)
    } else {
      unsavedDrafts.set(draftKey, next)
    }
  }, [draftKey, normalizedBaseline])

  const handleRevert = useCallback((): void => {
    if (!dirty || saving) return
    unsavedDrafts.delete(draftKey)
    setDraft(normalizedBaseline)
    setActionNote(null)
  }, [dirty, saving, draftKey, normalizedBaseline])

  const cancelLeaveConfirm = useCallback((): void => {
    pendingLeaveActionRef.current = null
    setConfirmLeaveOpen(false)
  }, [])

  const handleBackClick = useCallback((): void => {
    if (!onBack) return
    if (dirty) {
      pendingLeaveActionRef.current = null
      setConfirmLeaveOpen(true)
      return
    }
    onBack()
  }, [onBack, dirty])

  const confirmDiscardAndLeave = useCallback((): void => {
    unsavedDrafts.delete(draftKey)
    setDraft(normalizedBaseline)
    setActionNote(null)
    setConfirmLeaveOpen(false)
    const pending = pendingLeaveActionRef.current
    pendingLeaveActionRef.current = null
    if (pending) {
      pending()
    } else {
      onBack?.()
    }
  }, [draftKey, normalizedBaseline, onBack])

  useEffect(() => {
    if (!confirmLeaveOpen) return
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') cancelLeaveConfirm()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmLeaveOpen, cancelLeaveConfirm])

  const save = useCallback(async (): Promise<void> => {
    if (!editable || !dirty || saving) return
    setSaving(true)
    setActionNote(null)
    const payload = originalEol === '\r\n' ? draft.replace(/\n/gu, '\r\n') : draft
    try {
      const res = await api.saveFile(cwd, file, payload)
      if (res.ok && res.value.ok) {
        setBaselineText(payload)
        unsavedDrafts.delete(draftKey)
        setActionNote({ text: t('diff.saved'), kind: 'ok' })
        window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
      } else {
        const msg = res.ok
          ? (tError(res.value.error?.code, res.value.error?.message ?? '') || t('diff.saveFailed'))
          : (tError(res.error.code, res.error.message) || t('diff.saveFailed'))
        setActionNote({ text: msg, kind: 'err' })
      }
    } catch (err) {
      setActionNote({ text: String(err), kind: 'err' })
    } finally {
      setSaving(false)
    }
  }, [api, cwd, file, editable, dirty, saving, originalEol, draft, draftKey, t])

  const replaceRange = useCallback((
    el: HTMLTextAreaElement,
    replaceStart: number,
    replaceEnd: number,
    replacement: string,
    nextStart: number,
    nextEnd: number,
  ): void => {
    el.focus()
    el.setSelectionRange(replaceStart, replaceEnd)
    let inserted = false
    try {
      inserted = typeof document.execCommand === 'function' && document.execCommand('insertText', false, replacement)
    } catch {
      inserted = false
    }
    if (!inserted) {
      handleChange(`${draft.slice(0, replaceStart)}${replacement}${draft.slice(replaceEnd)}`)
    }
    requestAnimationFrame(() => {
      el.setSelectionRange(nextStart, nextEnd)
    })
  }, [draft, handleChange])

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void save()
      return
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === '/' || e.code === 'Slash')) {
      if (!editable) return
      e.preventDefault()
      const el = e.currentTarget
      const plan = computeToggleComment(el.value, el.selectionStart, el.selectionEnd, file)
      replaceRange(el, plan.replaceStart, plan.replaceEnd, plan.replacement, plan.nextSelectionStart, plan.nextSelectionEnd)
      return
    }
    if (e.key === 'Escape') {
      e.currentTarget.blur()
      return
    }
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!editable) return
      e.preventDefault()
      const el = e.currentTarget
      const start = el.selectionStart
      replaceRange(el, start, el.selectionEnd, '  ', start + 2, start + 2)
    }
  }, [save, editable, file, replaceRange])

  const highlighted = useMemo(
    () => (loading || error !== null || binary ? null : highlightPreviewHtml(draft, file)),
    [loading, error, binary, draft, file],
  )

  const lineCount = useMemo(() => {
    let count = 1
    for (let i = 0; i < draft.length; i += 1) {
      if (draft.charCodeAt(i) === 10) count += 1
    }
    return count
  }, [draft])

  const gutterText = useMemo(
    () => Array.from({ length: lineCount }, (_, i) => i + 1).join('\n'),
    [lineCount],
  )

  const gutterWidth = Math.max(48, String(lineCount).length * 9 + 18)
  const textFlowStyle = useMemo(
    () => ({
      fontSize,
      whiteSpace: wrap ? 'pre-wrap' : 'pre',
      overflowWrap: wrap ? 'break-word' : 'normal',
      wordBreak: 'normal',
    }) as const,
    [fontSize, wrap],
  )

  const plainRender = draft === '' || draft.endsWith('\n') ? `${draft}\u200b` : draft

  return (
    <div className="dsh-review-root">
      <div className="dsh-review-wt-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 240px' }}>
          {onBack ? (
            <button
              type="button"
              className="dsh-review-diff-btn"
              style={{ flex: 'none' }}
              onClick={handleBackClick}
              title={t('review.backToGraph')}
            >
              {icon('arrowLeft', 12)} {t('review.backToGraph')}
            </button>
          ) : null}
          <span style={{ display: 'inline-flex', flex: 'none', color: 'var(--review-muted)' }}>{icon('file', 14)}</span>
          <span
            className="dsh-review-wt-title"
            title={file}
            style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {file}
          </span>
          {highlighted?.languageLabel ? <span className="dsh-review-lang-badge">{highlighted.languageLabel}</span> : null}
          {highlighted?.skippedTooLarge ? (
            <span className="dsh-review-wt-meta">{t('diff.highlightSkipped', { limit: '200KB / 5000L' })}</span>
          ) : null}
          {truncated ? (
            <span className="dsh-review-wt-meta">{t('diff.truncatedReadonly')}</span>
          ) : null}
          {actionNote ? (
            <span
              className="dsh-review-wt-meta"
              style={{ color: actionNote.kind === 'err' ? 'var(--review-del-color)' : 'var(--review-add-color)' }}
              title={actionNote.text}
            >
              {actionNote.text}
            </span>
          ) : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', maxWidth: '100%' }}>
          <button
            type="button"
            className="dsh-review-diff-btn"
            onClick={() => setWrap((v) => !v)}
            title={t('diff.wrap')}
          >
            {icon('wrap', 12)} {wrap ? t('diff.unwrap') : t('diff.wrapShort')}
          </button>
          <button
            type="button"
            className="dsh-review-diff-btn"
            onClick={() => setFontSize((v) => Math.max(10, v - 1))}
            title={t('diff.fontSmaller')}
          >
            A-
          </button>
          <button
            type="button"
            className="dsh-review-diff-btn"
            onClick={() => setFontSize((v) => Math.min(20, v + 1))}
            title={t('diff.fontLarger')}
          >
            A+
          </button>
          {dirty ? (
            <button
              type="button"
              className="dsh-review-diff-btn"
              onClick={handleRevert}
              disabled={saving}
              title={t('diff.revertUnsaved')}
            >
              {icon('undo', 12)} {t('diff.revertUnsaved')}
            </button>
          ) : null}
          {!truncated && !binary && error === null ? (
            <button
              type="button"
              className={`dsh-review-diff-btn${dirty ? ' dirty' : ''}`}
              onClick={() => void save()}
              disabled={!editable || !dirty || saving}
              title={dirty ? `${t('diff.saveToWorkspace')} (Ctrl+S)` : t('diff.inSync')}
            >
              {icon(dirty ? 'save' : 'check', 12)} {saving ? '...' : dirty ? t('diff.save') : t('diff.synced')}
            </button>
          ) : null}
          <button
            type="button"
            className="dsh-review-diff-btn"
            onClick={() => void api.openPath(cwd, file).then((r) => setActionNote(r.ok ? null : { text: tError(r.error.code, r.error.message), kind: 'err' }))}
            title={t('diff.openOfficial')}
          >
            {icon('external', 12)} {t('diff.systemOpen')}
          </button>
          <button
            type="button"
            className="dsh-review-diff-btn"
            onClick={() => void api.openPath(cwd, file, true).then((r) => setActionNote(r.ok ? null : { text: tError(r.error.code, r.error.message), kind: 'err' }))}
            title={t('diff.openInFolderTitle')}
          >
            {icon('folder', 12)} {t('diff.openInFolder')}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="dsh-review-wt-empty">
          <span className="dsh-gp-spinner lg" />
          <div>{t('diff.loading')}</div>
        </div>
      ) : error ? (
        <div className="dsh-review-wt-empty" style={{ color: 'var(--review-del-color)' }}>
          <div>{error}</div>
        </div>
      ) : binary ? (
        <div className="dsh-review-wt-empty">
          <div>{t('diff.binary')}</div>
        </div>
      ) : (
        <div className="dsh-review-editor-scroll">
          <div className={`dsh-review-editor-body${wrap ? ' wrap' : ''}`}>
            {!wrap ? (
              <div
                className="dsh-review-editor-gutter"
                aria-hidden="true"
                style={{ width: gutterWidth, minWidth: gutterWidth, fontSize, whiteSpace: 'pre' }}
              >
                {gutterText}
              </div>
            ) : null}
            <div className={`dsh-review-editor-stage${wrap ? ' wrap' : ''}`}>
              <pre
                className="dsh-review-editor-layer dsh-review-editor-pre"
                aria-hidden="true"
                style={textFlowStyle}
              >
                {highlighted?.html !== null && highlighted?.html !== undefined ? (
                  <code className="dsh-review-code-pre" dangerouslySetInnerHTML={{ __html: highlighted.html }} />
                ) : (
                  <code>{plainRender}</code>
                )}
              </pre>
              <textarea
                className="dsh-review-editor-layer dsh-review-editor-input"
                style={textFlowStyle}
                value={draft}
                readOnly={!editable}
                wrap={wrap ? 'soft' : 'off'}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                aria-label={file}
                onChange={(e) => handleChange(e.target.value)}
                onKeyDown={handleKeyDown}
              />
            </div>
          </div>
        </div>
      )}

      {confirmLeaveOpen && typeof document !== 'undefined' ? createPortal(
        <div
          className="dsh-gp-modal-backdrop"
          onClick={cancelLeaveConfirm}
          onKeyDown={(e) => {
            if (e.key === 'Enter') confirmDiscardAndLeave()
          }}
        >
          <div
            className="dsh-gp-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dsh-gp-preview-leave-title"
            aria-describedby="dsh-gp-preview-leave-desc"
            onClick={(e) => e.stopPropagation()}
          >
            <div id="dsh-gp-preview-leave-title" className="dsh-gp-modal-title">
              <span style={{ color: 'var(--danger)', display: 'inline-flex' }}>{icon('undo', 15)}</span>
              <span>{t('review.unsavedLeaveTitle')}</span>
            </div>
            <div id="dsh-gp-preview-leave-desc" className="dsh-gp-modal-desc">
              <div>{t('review.unsavedLeaveDesc', { file })}</div>
            </div>
            <div className="dsh-gp-modal-actions">
              <button
                type="button"
                className="dsh-gp-modal-btn"
                onClick={cancelLeaveConfirm}
              >
                {t('menu.cancel')}
              </button>
              <button
                type="button"
                className="dsh-gp-modal-btn danger"
                autoFocus
                onClick={confirmDiscardAndLeave}
              >
                {t('review.discardAndBack')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  )
})
