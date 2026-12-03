/**
 * 独立版 AI 模型配置弹窗：支持 OpenAI 兼容端点 / DeepSeek / Ollama 与多模型 fallback 排序。
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppConfigSnapshot } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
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
      setStatusMsg({ kind: 'ok', text: `连接成功（${row.model}）：${res.value.message}` })
    } else {
      setStatusMsg({ kind: 'err', text: `连接失败（${row.model}）：${res.error.message}` })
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
      setStatusMsg({ kind: 'err', text: res.error.message })
    }
  }

  return createPortal(
    <div className="gp-modal-backdrop" onClick={onClose}>
      <div className="gp-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gp-modal-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            {icon('sparkles', 15)} AI 提交信息模型配置（支持多模型优先级 fallback）
          </span>
          <button type="button" className="gp-icon-btn" onClick={onClose}>{icon('close', 14)}</button>
        </div>

        <div className="gp-modal-body">
          <div style={{ fontSize: 12, color: 'var(--app-muted)', marginBottom: 10 }}>
            按从上到下顺序依次尝试。兼容 OpenAI 格式（DeepSeek / OpenAI / 中转 / 本地 Ollama），Key 仅保存于本机 <code>~/.git-panel/state.json</code>。
          </div>

          {rows.length === 0 ? (
            <div className="gp-modal-empty">
              暂无模型配置。点击下方预设或「添加模型」即可启用一键生成 Commit Message。
            </div>
          ) : null}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rows.map((row, idx) => (
              <div key={row.id} className="gp-model-card">
                <div className="gp-model-card-head">
                  <span style={{ fontWeight: 600, fontSize: 12 }}>#{idx + 1} 候选模型</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" className="gp-mini-btn" disabled={idx === 0} onClick={() => moveRow(idx, -1)} title="上移" aria-label="上移">{icon('arrowUp', 12)}</button>
                    <button type="button" className="gp-mini-btn" disabled={idx === rows.length - 1} onClick={() => moveRow(idx, 1)} title="下移" aria-label="下移">{icon('arrowDown', 12)}</button>
                    <button
                      type="button"
                      className="gp-mini-btn"
                      disabled={testingId === row.id || !row.baseUrl || !row.model}
                      onClick={() => void testRow(row)}
                    >
                      {testingId === row.id ? '测试中…' : '测试连接'}
                    </button>
                    <button type="button" className="gp-mini-btn danger" onClick={() => removeRow(row.id)}>删除</button>
                  </div>
                </div>
                <div className="gp-model-grid">
                  <label>
                    <span>显示名（可选）</span>
                    <input value={row.name} placeholder="例如 DeepSeek" onChange={(e) => updateRow(row.id, { name: e.target.value })} />
                  </label>
                  <label>
                    <span>Model ID *</span>
                    <input value={row.model} placeholder="deepseek-chat / gpt-4o-mini / qwen2.5" onChange={(e) => updateRow(row.id, { model: e.target.value })} />
                  </label>
                  <label style={{ gridColumn: '1 / -1' }}>
                    <span>Base URL *</span>
                    <input value={row.baseUrl} placeholder="https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1" onChange={(e) => updateRow(row.id, { baseUrl: e.target.value })} />
                  </label>
                  <label>
                    <span>API Key（本地 Ollama 可留空）</span>
                    <input
                      type="password"
                      value={row.apiKey}
                      placeholder={row.hasApiKey ? '已保存（留空则保持不变）' : 'sk-...'}
                      onChange={(e) => updateRow(row.id, { apiKey: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Reasoning Effort（可选）</span>
                    <input value={row.reasoningEffort} placeholder="留空或 low / medium / high" onChange={(e) => updateRow(row.id, { reasoningEffort: e.target.value })} />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" className="gp-btn" onClick={() => addRow()}>
              {icon('plus', 13)}
              <span>添加模型</span>
            </button>
            <button type="button" className="gp-btn" onClick={() => addRow({ name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })}>
              {icon('sparkles', 13)}
              <span>DeepSeek 预设</span>
            </button>
            <button type="button" className="gp-btn" onClick={() => addRow({ name: 'Ollama 本地', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:7b' })}>
              {icon('sparkles', 13)}
              <span>Ollama 本地预设</span>
            </button>
          </div>

          {statusMsg ? (
            <div className={`gp-modal-msg ${statusMsg.kind}`}>{statusMsg.text}</div>
          ) : null}
        </div>

        <div className="gp-modal-foot">
          <button type="button" className="gp-btn" onClick={onClose}>取消</button>
          <button type="button" className="gp-btn primary" disabled={saving} onClick={() => void save()}>
            {saving ? '保存中…' : '保存配置'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
