/**
 * 批量扫描父目录并导入多个 Git 仓库弹窗。
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppConfigSnapshot, ScannedRepo } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { icon } from './icons.tsx'

export interface RepoScanModalProps {
  open: boolean
  api: GitPanelApi
  defaultDir?: string
  onClose: () => void
  onImported: (snapshot: AppConfigSnapshot) => void
}

export function RepoScanModal(props: RepoScanModalProps): React.ReactElement | null {
  const { open, api, defaultDir, onClose, onImported } = props
  const [dirInput, setDirInput] = useState('')
  const [scannedRoot, setScannedRoot] = useState('')
  const [repos, setRepos] = useState<ScannedRepo[]>([])
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [scanning, setScanning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setError(null)
    setFilter('')
    if (!dirInput && defaultDir) {
      const parent = defaultDir.replace(/[\\/][^\\/]+$/, '')
      if (parent) setDirInput(parent)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, defaultDir, dirInput, onClose])

  if (!open) return null

  const applyScanResult = (root: string, items: ScannedRepo[]): void => {
    setScannedRoot(root)
    setRepos(items)
    setSelected(new Set(items.filter((i) => !i.alreadyAdded).map((i) => i.path)))
  }

  const runScan = async (customDir?: string): Promise<void> => {
    setScanning(true)
    setError(null)
    const res = await api.scanRepos(customDir)
    setScanning(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    if (res.value.cancelled) {
      if (res.value.error) setError(res.value.error)
      return
    }
    setDirInput(res.value.root)
    applyScanResult(res.value.root, res.value.repos)
  }

  const toggleOne = (path: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const q = filter.trim().toLowerCase()
  const visible = repos.filter((r) => !q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q))

  const importSelected = async (): Promise<void> => {
    const targets = Array.from(selected)
    if (targets.length === 0) return
    setImporting(true)
    setError(null)
    const res = await api.batchAddRepos(targets)
    setImporting(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    onImported(res.value.snapshot)
    onClose()
  }

  return createPortal(
    <div className="gp-modal-backdrop" onClick={onClose}>
      <div className="gp-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gp-modal-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            {icon('folder', 15)} 批量扫描并添加 Git 仓库
          </span>
          <button type="button" className="gp-icon-btn" onClick={onClose}>{icon('close', 14)}</button>
        </div>

        <div className="gp-modal-body">
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <input
              className="gp-path-input"
              value={dirInput}
              placeholder="输入父目录路径，例如 E:\vibeCoding"
              onChange={(e) => setDirInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && dirInput.trim()) void runScan(dirInput.trim())
              }}
            />
            <button
              type="button"
              className="gp-btn"
              disabled={scanning || !dirInput.trim()}
              onClick={() => void runScan(dirInput.trim())}
            >
              {scanning ? '扫描中…' : '扫描'}
            </button>
            <button
              type="button"
              className="gp-btn"
              disabled={scanning}
              onClick={() => void runScan()}
            >
              {scanning ? '等待选择…' : '选择文件夹…'}
            </button>
          </div>

          {error ? <div className="gp-modal-msg err" style={{ marginTop: 0, marginBottom: 10 }}>{error}</div> : null}

          {scannedRoot ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 12 }}>
                <span style={{ color: 'var(--app-muted)' }}>
                  在 <code>{scannedRoot}</code> 找到 {repos.length} 个仓库（已选 {selected.size} 个）
                </span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="gp-mini-btn"
                  onClick={() => setSelected(new Set(visible.map((r) => r.path)))}
                >
                  全选
                </button>
                <button
                  type="button"
                  className="gp-mini-btn"
                  onClick={() => setSelected(new Set())}
                >
                  清空
                </button>
              </div>

              {repos.length > 5 ? (
                <input
                  className="gp-path-input"
                  style={{ width: '100%', marginBottom: 8 }}
                  value={filter}
                  placeholder="过滤扫描出的仓库…"
                  onChange={(e) => setFilter(e.target.value)}
                />
              ) : null}

              {visible.length === 0 ? (
                <div className="gp-modal-empty">未扫描到包含 <code>.git</code> 的目录</div>
              ) : (
                <div className="gp-scan-list">
                  {visible.map((item) => {
                    const checked = selected.has(item.path)
                    return (
                      <label key={item.path} className={`gp-scan-item${checked ? ' checked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(item.path)}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 12.5 }}>{item.name}</span>
                            {item.alreadyAdded ? (
                              <span className="gp-tag-muted">已在列表</span>
                            ) : null}
                          </div>
                          <div className="gp-scan-path" title={item.path}>{item.path}</div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="gp-modal-empty">
              输入或选择一个上级目录（最多向下扫描 3 层），即可批量发现并勾选多个本地 Git 仓库加入永久列表。
            </div>
          )}
        </div>

        <div className="gp-modal-foot">
          <button type="button" className="gp-btn" onClick={onClose}>取消</button>
          <button
            type="button"
            className="gp-btn primary"
            disabled={importing || selected.size === 0}
            onClick={() => void importSelected()}
          >
            {importing ? '导入中…' : `添加选中的 ${selected.size} 个仓库`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
