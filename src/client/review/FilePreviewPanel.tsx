/**
 * 未改动文件只读预览面板：当从左侧「文件」目录树点选未修改文件时在右侧主区展示。
 */
import { memo, useEffect, useState } from 'react'
import type { GitPanelApi } from '../api.ts'
import { useT } from '../i18n.ts'
import { icon } from '../icons.tsx'

export interface FilePreviewPanelProps {
  api: GitPanelApi
  cwd: string
  file: string
  onBack: () => void
}

export const FilePreviewPanel = memo(function FilePreviewPanel(props: FilePreviewPanelProps) {
  const { api, cwd, file, onBack } = props
  const t = useT()
  const [text, setText] = useState('')
  const [binary, setBinary] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [wrap, setWrap] = useState(false)
  const [fontSize, setFontSize] = useState(12.5)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    api.readFile(cwd, file).then((res) => {
      if (cancelled) return
      setLoading(false)
      if (!res.ok) {
        setError(res.error.message || t('diff.loadFailed'))
        return
      }
      if (!res.value.ok) {
        setError(res.value.error?.message || t('diff.loadFailed'))
        return
      }
      setBinary(res.value.binary)
      setTruncated(res.value.truncated)
      setText(res.value.text)
    }).catch((err) => {
      if (cancelled) return
      setLoading(false)
      setError(String(err))
    })
    return () => { cancelled = true }
  }, [api, cwd, file, t])

  const lines = text.replace(/\r\n?/gu, '\n').split('\n')

  return (
    <div className="dsh-review-root">
      <div className="dsh-review-wt-bar">
        <span style={{ display: 'inline-flex', color: 'var(--review-muted)' }}>{icon('file', 14)}</span>
        <span className="dsh-review-wt-title" title={file}>{file}</span>
        {truncated ? <span className="dsh-review-wt-meta">（内容过长已截断）</span> : null}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="dsh-review-diff-btn"
          onClick={() => setWrap((v) => !v)}
          title={t('diff.wrap')}
        >
          {icon('wrap', 12)} {wrap ? '取消折行' : '折行'}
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
        <button
          type="button"
          className="dsh-review-diff-btn"
          onClick={() => void api.openPath(cwd, file)}
          title={t('diff.openOfficial')}
        >
          {icon('external', 12)} 系统打开
        </button>
        <button type="button" className="dsh-review-diff-btn" onClick={onBack}>
          {icon('arrowLeft', 12)} {t('review.backToGraph')}
        </button>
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
        <div style={{ flex: 1, overflow: 'auto', fontFamily: 'var(--ds-font-family-code, ui-monospace, Consolas, monospace)', fontSize, lineHeight: 1.6 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {lines.map((line, i) => (
                <tr key={i}>
                  <td style={{
                    width: 48,
                    minWidth: 48,
                    textAlign: 'right',
                    padding: '0 8px 0 6px',
                    color: 'var(--review-muted)',
                    background: 'color-mix(in srgb, var(--dsw-alias-bg-layer-2, transparent) 55%, transparent)',
                    borderRight: '1px solid var(--review-border)',
                    fontVariantNumeric: 'tabular-nums',
                    userSelect: 'none',
                    verticalAlign: 'top',
                  }}>
                    {i + 1}
                  </td>
                  <td style={{
                    padding: '0 12px 0 10px',
                    whiteSpace: wrap ? 'pre-wrap' : 'pre',
                    wordBreak: wrap ? 'break-word' : 'normal',
                  }}>
                    {line || ' '}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
})
