/**
 * 批量扫描父目录并导入多个 Git 仓库弹窗。
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppConfigSnapshot, ScannedRepo } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { tError, useT } from './i18n.ts'
import { icon } from './icons.tsx'
import { isDescendantPath, relativeRepoPath } from './repo-tree.ts'

export interface RepoScanModalProps {
  open: boolean
  api: GitPanelApi
  defaultDir?: string
  onClose: () => void
  onImported: (snapshot: AppConfigSnapshot) => void
}

export function RepoScanModal(props: RepoScanModalProps): React.ReactElement | null {
  const { open, api, defaultDir, onClose, onImported } = props
  const t = useT()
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
    const res = await api.scanRepos(customDir, 3, t('scan.pickTitle'))
    setScanning(false)
    if (!res.ok) {
      setError(tError(res.error.code, res.error.message))
      return
    }
    if (res.value.cancelled) {
      if (res.value.error) setError(tError(res.value.errorCode, res.value.error))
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

  const findParent = (item: ScannedRepo, pool: ScannedRepo[] = repos): ScannedRepo | undefined => {
    let best: ScannedRepo | undefined
    for (const cand of pool) {
      if (cand.path === item.path) continue
      if (isDescendantPath(cand.path, item.path)) {
        if (!best || cand.path.length > best.path.length) best = cand
      }
    }
    return best
  }

  const nestingDepth = (item: ScannedRepo): number => {
    let depth = 0
    let cur: ScannedRepo | undefined = item
    while (cur) {
      const parent = findParent(cur)
      if (!parent) break
      depth += 1
      cur = parent
    }
    return depth
  }

  // 按父子树 DFS 展平（同级按名称字母序），保证每个嵌套条目紧跟在其父仓库下方
  const flattenByHierarchy = (items: ScannedRepo[]): ScannedRepo[] => {
    const byName = (a: ScannedRepo, b: ScannedRepo): number => {
      const an = a.name.toLowerCase()
      const bn = b.name.toLowerCase()
      if (an !== bn) return an < bn ? -1 : 1
      return a.name.localeCompare(b.name) || a.path.localeCompare(b.path)
    }
    const childMap = new Map<string, ScannedRepo[]>()
    const roots: ScannedRepo[] = []
    for (const item of items) {
      const parent = findParent(item, items)
      if (parent) {
        const list = childMap.get(parent.path) ?? []
        list.push(item)
        childMap.set(parent.path, list)
      } else {
        roots.push(item)
      }
    }
    const ordered: ScannedRepo[] = []
    const walk = (item: ScannedRepo): void => {
      ordered.push(item)
      const kids = childMap.get(item.path)
      if (kids) {
        kids.sort(byName)
        for (const kid of kids) walk(kid)
      }
    }
    roots.sort(byName)
    for (const root of roots) walk(root)
    return ordered
  }

  const q = filter.trim().toLowerCase()
  const orderedRepos = flattenByHierarchy(repos)
  const visible = orderedRepos.filter((r) => !q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q))

  const importSelected = async (): Promise<void> => {
    const targets = Array.from(selected)
    if (targets.length === 0) return
    setImporting(true)
    setError(null)
    const res = await api.batchAddRepos(targets)
    setImporting(false)
    if (!res.ok) {
      setError(tError(res.error.code, res.error.message))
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
            {icon('folder', 15)} {t('scan.title')}
          </span>
          <button type="button" className="gp-icon-btn" onClick={onClose}>{icon('close', 14)}</button>
        </div>

        <div className="gp-modal-body">
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <input
              className="gp-path-input"
              value={dirInput}
              placeholder={t('scan.dirPlaceholder')}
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
              {scanning ? t('scan.scanning') : t('scan.scanBtn')}
            </button>
            <button
              type="button"
              className="gp-btn"
              disabled={scanning}
              onClick={() => void runScan()}
            >
              {scanning ? t('scan.picking') : t('scan.pickBtn')}
            </button>
          </div>

          {error ? <div className="gp-modal-msg err" style={{ marginTop: 0, marginBottom: 10 }}>{error}</div> : null}

          {scannedRoot ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 12 }}>
                <span style={{ color: 'var(--app-muted)' }}>
                  {t('scan.foundPre')}<code>{scannedRoot}</code>{t('scan.foundPost', { total: String(repos.length), selected: String(selected.size) })}
                </span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="gp-mini-btn"
                  onClick={() => setSelected(new Set(visible.map((r) => r.path)))}
                >
                  {t('scan.selectAll')}
                </button>
                <button
                  type="button"
                  className="gp-mini-btn"
                  onClick={() => setSelected(new Set())}
                >
                  {t('scan.clear')}
                </button>
              </div>

              {repos.length > 5 ? (
                <input
                  className="gp-path-input"
                  style={{ width: '100%', marginBottom: 8 }}
                  value={filter}
                  placeholder={t('scan.filterPh')}
                  onChange={(e) => setFilter(e.target.value)}
                />
              ) : null}

              {visible.length === 0 ? (
                <div className="gp-modal-empty">{t('scan.emptyPre')}<code>.git</code>{t('scan.emptyPost')}</div>
              ) : (
                <div className="gp-scan-list">
                  {visible.map((item) => {
                    const checked = selected.has(item.path)
                    const parent = findParent(item)
                    const level = parent ? Math.min(nestingDepth(item), 3) : 0

                    const rel = parent ? relativeRepoPath(parent.path, item.path) : ''
                    return (
                      <label
                        key={item.path}
                        className={`gp-scan-item${checked ? ' checked' : ''}${parent ? ' nested' : ''}`}
                        style={level > 0 ? { marginLeft: level * 14 } : undefined}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(item.path)}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 12.5 }}>{item.name}</span>
                            {item.alreadyAdded ? (
                              <span className="gp-tag-muted">{t('scan.alreadyAdded')}</span>
                            ) : null}
                            {parent ? (
                              <span className="gp-scan-rel" title={item.path}>{rel}</span>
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
              {t('scan.hint')}
            </div>
          )}
        </div>

        <div className="gp-modal-foot">
          <button type="button" className="gp-btn" onClick={onClose}>{t('menu.cancel')}</button>
          <button
            type="button"
            className="gp-btn primary"
            disabled={importing || selected.size === 0}
            onClick={() => void importSelected()}
          >
            {importing ? t('scan.importing') : t('scan.importBtn', { count: String(selected.size) })}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
