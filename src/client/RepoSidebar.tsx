/**
 * 常驻多仓库管理侧边栏：显示全部已持久化存储的仓库（别名/置顶/当前分支/变更数），
 * 支持搜索过滤、点击秒切、内联重命名、置顶排序、移除以及扫描批量导入。
 */
import { memo, useCallback, useEffect, useState } from 'react'
import type { AppConfigSnapshot, RepoEntry, RepoSummary } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { icon } from './icons.tsx'

export interface RepoSidebarProps {
  api: GitPanelApi
  entries: RepoEntry[]
  activeRepo: string
  picking: boolean
  onSelectRepo: (path: string) => void
  onPickRepo: () => void
  onOpenManualInput: () => void
  onOpenScanModal: () => void
  onSnapshotChange: (snapshot: AppConfigSnapshot) => void
}

function defaultName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export const RepoSidebar = memo(function RepoSidebar(props: RepoSidebarProps) {
  const {
    api,
    entries,
    activeRepo,
    picking,
    onSelectRepo,
    onPickRepo,
    onOpenManualInput,
    onOpenScanModal,
    onSnapshotChange,
  } = props

  const [filter, setFilter] = useState('')
  const [summaries, setSummaries] = useState<Record<string, RepoSummary>>({})
  const [refreshing, setRefreshing] = useState(false)
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const [aliasDraft, setAliasDraft] = useState('')

  const refreshSummaries = useCallback(async (paths?: string[]) => {
    if (entries.length === 0) {
      setSummaries({})
      return
    }
    setRefreshing(true)
    const res = await api.getRepoSummaries(paths)
    setRefreshing(false)
    if (res.ok) {
      setSummaries((prev) => (paths ? { ...prev, ...res.value } : res.value))
    }
  }, [api, entries.length])

  useEffect(() => {
    void refreshSummaries()
  }, [entries.length, refreshSummaries])

  useEffect(() => {
    const onSwitched = (): void => {
      if (activeRepo) void refreshSummaries([activeRepo])
    }
    window.addEventListener('dsh-git-panel:switched', onSwitched)
    return () => window.removeEventListener('dsh-git-panel:switched', onSwitched)
  }, [activeRepo, refreshSummaries])

  useEffect(() => {
    const onStatusSync = (event: Event): void => {
      const detail = (event as CustomEvent<{ path?: string; changedCount?: number }>).detail
      const targetPath = detail?.path
      const changedCount = detail?.changedCount
      if (!targetPath || typeof changedCount !== 'number') return
      setSummaries((prev) => {
        const held = prev[targetPath]
        if (!held || !held.isGit || held.changedCount === changedCount) return prev
        return { ...prev, [targetPath]: { ...held, changedCount } }
      })
    }
    window.addEventListener('dsh-git-panel:status-sync', onStatusSync)
    return () => window.removeEventListener('dsh-git-panel:status-sync', onStatusSync)
  }, [])

  const startRename = (entry: RepoEntry): void => {
    setEditingPath(entry.path)
    setAliasDraft(entry.alias ?? defaultName(entry.path))
  }

  const commitRename = async (): Promise<void> => {
    if (!editingPath) return
    const target = editingPath
    const nextAlias = aliasDraft.trim()
    setEditingPath(null)
    const res = await api.updateRepo(target, {
      alias: nextAlias === defaultName(target) ? '' : nextAlias,
    })
    if (res.ok) onSnapshotChange(res.value)
  }

  const togglePin = async (entry: RepoEntry): Promise<void> => {
    const res = await api.updateRepo(entry.path, { pinned: entry.pinned !== true })
    if (res.ok) onSnapshotChange(res.value)
  }

  const removeOne = async (path: string): Promise<void> => {
    const res = await api.removeRepo(path)
    if (res.ok) onSnapshotChange(res.value)
  }

  const pruneMissing = async (): Promise<void> => {
    const res = await api.pruneMissingRepos()
    if (res.ok) onSnapshotChange(res.value.snapshot)
  }

  const missingCount = entries.filter((e) => summaries[e.path]?.exists === false).length
  const q = filter.trim().toLowerCase()
  const filtered = entries.filter((e) => {
    if (!q) return true
    const title = (e.alias || defaultName(e.path)).toLowerCase()
    return title.includes(q) || e.path.toLowerCase().includes(q)
  })

  return (
    <div className="gp-repos">
      <div className="gp-repos-head">
        <span className="gp-repos-title">仓库列表 ({entries.length})</span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="gp-icon-btn"
          disabled={refreshing || entries.length === 0}
          onClick={() => void refreshSummaries()}
          title="刷新全部仓库分支与变更计数"
        >
          {refreshing ? <span className="dsh-gp-spinner" /> : icon('refresh', 13)}
        </button>
        <button
          type="button"
          className="gp-icon-btn"
          onClick={onOpenManualInput}
          title="手动输入路径添加仓库"
        >
          {icon('edit', 13)}
        </button>
        <button
          type="button"
          className="gp-icon-btn"
          disabled={picking}
          onClick={onPickRepo}
          title={picking ? '请在弹出的系统窗口中选择目录…' : '选择文件夹添加单个仓库'}
        >
          {picking ? <span className="dsh-gp-spinner" /> : icon('plus', 13)}
        </button>
      </div>

      <div className="gp-repos-tools">
        <input
          className="gp-repos-search"
          value={filter}
          placeholder="筛选已存仓库…"
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          type="button"
          className="gp-mini-btn"
          onClick={onOpenScanModal}
          title="选择一个父目录批量扫描并添加多个 Git 仓库"
        >
          批量扫描
        </button>
      </div>

      {missingCount > 0 ? (
        <div className="gp-repos-prune">
          <span>{missingCount} 个目录已不存在</span>
          <button type="button" className="gp-mini-btn danger" onClick={() => void pruneMissing()}>
            一键清理
          </button>
        </div>
      ) : null}

      <div className="gp-repos-list">
        {entries.length === 0 ? (
          <div className="gp-repos-empty">
            <div>暂无已存仓库</div>
            <div style={{ fontSize: 11.5, marginTop: 4 }}>
              点右上角 <strong>+</strong> 添加单个，或点 <strong>批量扫描</strong> 一次导入整个工作区。
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="gp-repos-empty">没有匹配的仓库</div>
        ) : (
          filtered.map((entry) => {
            const active = entry.path === activeRepo
            const summary = summaries[entry.path]
            const missing = summary?.exists === false
            const title = entry.alias || defaultName(entry.path)
            const isEditing = editingPath === entry.path

            return (
              <div
                key={entry.path}
                role="button"
                tabIndex={0}
                className={`gp-repo-card${active ? ' active' : ''}${missing ? ' missing' : ''}`}
                onClick={() => {
                  if (!isEditing) onSelectRepo(entry.path)
                }}
                onKeyDown={(e) => {
                  if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    onSelectRepo(entry.path)
                  }
                }}
                title={entry.path}
              >
                <div className="gp-repo-card-top">
                  {entry.pinned ? (
                    <span className="gp-repo-pin" title="已置顶">{icon('pin', 11)}</span>
                  ) : null}
                  {isEditing ? (
                    <input
                      className="gp-repo-alias-input"
                      value={aliasDraft}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setAliasDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitRename()
                        if (e.key === 'Escape') setEditingPath(null)
                      }}
                      onBlur={() => void commitRename()}
                    />
                  ) : (
                    <span className="gp-repo-name">{title}</span>
                  )}

                  {!isEditing ? (
                    <div className="gp-repo-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="gp-repo-act-btn"
                        title={entry.pinned ? '取消置顶' : '置顶此仓库'}
                        onClick={() => void togglePin(entry)}
                      >
                        {icon('pin', 11)}
                      </button>
                      <button
                        type="button"
                        className="gp-repo-act-btn"
                        title="修改显示别名"
                        onClick={() => startRename(entry)}
                      >
                        {icon('edit', 11)}
                      </button>
                      <button
                        type="button"
                        className="gp-repo-act-btn danger"
                        title="从列表移除（不会删除本地文件）"
                        onClick={() => void removeOne(entry.path)}
                      >
                        {icon('close', 11)}
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="gp-repo-card-sub">
                  {missing ? (
                    <span className="gp-repo-badge err">路径失效</span>
                  ) : summary && !summary.isGit ? (
                    <span className="gp-repo-badge">非 Git</span>
                  ) : summary?.branch ? (
                    <span className="gp-repo-badge branch">
                      {icon('branch', 10)} {summary.branch}
                    </span>
                  ) : null}

                  {summary && summary.changedCount > 0 ? (
                    <span className="gp-repo-badge dirty" title={`${summary.changedCount} 个未提交改动`}>
                      {summary.changedCount}
                    </span>
                  ) : null}

                  <span className="gp-repo-path">{entry.path}</span>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
})
