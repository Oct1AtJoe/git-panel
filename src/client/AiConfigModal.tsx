/**
 * 独立版 AI 模型配置弹窗：支持 OpenAI 兼容端点 / DeepSeek / Ollama 与多模型 fallback 排序。
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppConfigSnapshot } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { tError, useT } from './i18n.ts'
import { icon } from './icons.tsx'

interface EditableModel {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  hasApiKey: boolean
  model: string
  reasoningEffort: string
}

export interface AiConfigModalProps {
  open: boolean
  api: GitPanelApi
  initialModels: AppConfigSnapshot['aiModels']
  onClose: () => void
  onSaved: (snapshot: AppConfigSnapshot) => void
}

function toEditable(list: AppConfigSnapshot['aiModels']): EditableModel[] {
  return list.map((m) => ({
    id: m.id,
    name: m.name ?? '',
    baseUrl: m.baseUrl,
    apiKey: '',
    hasApiKey: m.hasApiKey,
    model: m.model,
    reasoningEffort: m.reasoningEffort ?? '',
  }))
}

export function AiConfigModal(props: AiConfigModalProps): React.ReactElement | null {
  const { open, api, initialModels, onClose, onSaved } = props
  const t = useT()
  const [rows, setRows] = useState<EditableModel[]>(() => toEditable(initialModels))
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    setRows(toEditable(initialModels))
    setStatusMsg(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, initialModels, onClose])

  if (!open) return null

  const addRow = (preset?: Partial<EditableModel>): void => {
    setRows((prev) => [
      ...prev,
      {
        id: `m-${Date.now()}-${prev.length}`,
        name: preset?.name ?? '',
        baseUrl: preset?.baseUrl ?? 'https://api.deepseek.com/v1',
        apiKey: '',
        hasApiKey: false,
        model: preset?.model ?? 'deepseek-chat',
        reasoningEffort: preset?.reasoningEffort ?? '',
      },
    ])
  }

  const updateRow = (id: string, patch: Partial<EditableModel>): void => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const moveRow = (idx: number, delta: -1 | 1): void => {
    const target = idx + delta
    if (target < 0 || target >= rows.length) return
    const next = [...rows]
    const [item] = next.splice(idx, 1)
    next.splice(target, 0, item!)
    setRows(next)
  }

  const removeRow = (id: string): void => {
    setRows((prev) => prev.filter((r) => r.id !== id))
  }

  const testRow = async (row: EditableModel): Promise<void> => {
    setTestingId(row.id)
    setStatusMsg(null)
    const res = await api.testAiModel({
      id: row.id,
      name: row.name,
      baseUrl: row.baseUrl,
      apiKey: row.apiKey,
      keepExistingKey: row.hasApiKey && row.apiKey.trim() === '',
      model: row.model,
      reasoningEffort: row.reasoningEffort,
    })
    setTestingId(null)
    if (res.ok) {
      setStatusMsg({ kind: 'ok', text: t('ai.testOk', { model: row.model, message: res.value.message }) })
    } else {
      setStatusMsg({ kind: 'err', text: t('ai.testFail', { model: row.model, reason: tError(res.error.code, res.error.message) }) })
    }
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setStatusMsg(null)
    const payload = rows.map((r) => ({
      id: r.id,
      name: r.name,
      baseUrl: r.baseUrl,
      apiKey: r.apiKey,
      keepExistingKey: r.hasApiKey && r.apiKey.trim() === '',
      model: r.model,
      reasoningEffort: r.reasoningEffort,
    }))
    const res = await api.saveAiModels(payload)
    setSaving(false)
    if (res.ok) {
      onSaved(res.value)
      onClose()
    } else {
      setStatusMsg({ kind: 'err', text: tError(res.error.code, res.error.message) })
    }
  }

  return createPortal(
    <div className="gp-modal-backdrop" onClick={onClose}>
      <div className="gp-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gp-modal-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            {icon('sparkles', 15)} {t('ai.title')}
          </span>
          <button type="button" className="gp-icon-btn" onClick={onClose}>{icon('close', 14)}</button>
        </div>

        <div className="gp-modal-body">
          <div style={{ fontSize: 12, color: 'var(--app-muted)', marginBottom: 10 }}>
            {t('ai.descPrefix')}<code>~/.git-panel/state.json</code>{t('ai.descSuffix')}
          </div>

          {rows.length === 0 ? (
            <div className="gp-modal-empty">
              {t('ai.empty')}
            </div>
          ) : null}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rows.map((row, idx) => (
              <div key={row.id} className="gp-model-card">
                <div className="gp-model-card-head">
                  <span style={{ fontWeight: 600, fontSize: 12 }}>{t('ai.candidate', { index: String(idx + 1) })}</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" className="gp-mini-btn" disabled={idx === 0} onClick={() => moveRow(idx, -1)} title={t('ai.moveUp')} aria-label={t('ai.moveUp')}>{icon('arrowUp', 12)}</button>
                    <button type="button" className="gp-mini-btn" disabled={idx === rows.length - 1} onClick={() => moveRow(idx, 1)} title={t('ai.moveDown')} aria-label={t('ai.moveDown')}>{icon('arrowDown', 12)}</button>
                    <button
                      type="button"
                      className="gp-mini-btn"
                      disabled={testingId === row.id || !row.baseUrl || !row.model}
                      onClick={() => void testRow(row)}
                    >
                      {testingId === row.id ? t('ai.testing') : t('ai.testConn')}
                    </button>
                    <button type="button" className="gp-mini-btn danger" onClick={() => removeRow(row.id)}>{t('op.delete')}</button>
                  </div>
                </div>
                <div className="gp-model-grid">
                  <label>
                    <span>{t('ai.fieldName')}</span>
                    <input value={row.name} placeholder={t('ai.fieldNamePh')} onChange={(e) => updateRow(row.id, { name: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('ai.fieldModel')}</span>
                    <input value={row.model} placeholder="deepseek-chat / gpt-4o-mini / qwen2.5" onChange={(e) => updateRow(row.id, { model: e.target.value })} />
                  </label>
                  <label style={{ gridColumn: '1 / -1' }}>
                    <span>{t('ai.fieldBaseUrl')}</span>
                    <input value={row.baseUrl} placeholder={t('ai.fieldBaseUrlPh')} onChange={(e) => updateRow(row.id, { baseUrl: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('ai.fieldKey')}</span>
                    <input
                      type="password"
                      value={row.apiKey}
                      placeholder={row.hasApiKey ? t('ai.fieldKeySaved') : 'sk-...'}
                      onChange={(e) => updateRow(row.id, { apiKey: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('ai.fieldEffort')}</span>
                    <input value={row.reasoningEffort} placeholder={t('ai.fieldEffortPh')} onChange={(e) => updateRow(row.id, { reasoningEffort: e.target.value })} />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" className="gp-btn" onClick={() => addRow()}>
              {icon('plus', 13)}
              <span>{t('ai.addModel')}</span>
            </button>
            <button type="button" className="gp-btn" onClick={() => addRow({ name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })}>
              {icon('sparkles', 13)}
              <span>{t('ai.presetDeepSeek')}</span>
            </button>
            <button type="button" className="gp-btn" onClick={() => addRow({ name: t('ai.ollamaDefaultName'), baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:7b' })}>
              {icon('sparkles', 13)}
              <span>{t('ai.presetOllama')}</span>
            </button>
          </div>

          {statusMsg ? (
            <div className={`gp-modal-msg ${statusMsg.kind}`}>{statusMsg.text}</div>
          ) : null}
        </div>

        <div className="gp-modal-foot">
          <button type="button" className="gp-btn" onClick={onClose}>{t('menu.cancel')}</button>
          <button type="button" className="gp-btn primary" disabled={saving} onClick={() => void save()}>
            {saving ? t('ai.saving') : t('ai.saveConfig')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
