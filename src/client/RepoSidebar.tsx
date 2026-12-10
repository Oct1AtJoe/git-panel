/**
 * 常驻多仓库管理侧边栏：显示全部已持久化存储的仓库（别名/置顶/当前分支/变更数），
 * 支持搜索过滤、点击秒切、内联重命名、置顶排序、移除以及扫描批量导入。
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { AppConfigSnapshot, RepoEntry, RepoSummary } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { useT } from './i18n.ts'
import { icon } from './icons.tsx'
import { confirmAction } from './ConfirmDialog.tsx'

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
  const t = useT()

  const [filter, setFilter] = useState('')
  const [summaries, setSummaries] = useState<Record<string, RepoSummary>>({})
  const [refreshing, setRefreshing] = useState(false)
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const [aliasDraft, setAliasDraft] = useState('')

  const summariesInFlightRef = useRef(false)

  const refreshSummaries = useCallback(async (paths?: string[], silent = false) => {
    if (entries.length === 0) {
      setSummaries({})
      return
    }
    if (summariesInFlightRef.current) return
    summariesInFlightRef.current = true
    if (!silent) setRefreshing(true)
    try {
      const res = await api.getRepoSummaries(paths)
      if (res.ok) {
        setSummaries((prev) => {
          if (!paths) return res.value
          let changed = false
          const next = { ...prev }
          for (const [target, item] of Object.entries(res.value)) {
            const held = prev[target]
            if (
              !held ||
              held.exists !== item.exists ||
              held.isGit !== item.isGit ||
              held.branch !== item.branch ||
              held.changedCount !== item.changedCount
            ) {
              next[target] = item
              changed = true
            }
          }
          return changed ? next : prev
        })
      }
    } finally {
      summariesInFlightRef.current = false
      if (!silent) setRefreshing(false)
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

  // 非活动仓库没有 status 轮询：定时静默拉取其摘要，让左侧改动数字自动更新，
  // 不必切过去才刷新。活动仓库由面板 6 秒 status 轮询经 status-sync 回写，此处不重复。
  // 不按 visibilityState 跳过：窗口被遮罩时 Chromium 会把定时器节流到约每分钟一次，
  // 靠「重新可见/聚焦时立即刷一次」保证回到应用时数字马上是最新的。
  useEffect(() => {
    if (entries.length === 0) return undefined
    const refreshOthers = (): void => {
      const others = entries.filter((e) => e.path !== activeRepo).map((e) => e.path)
      if (others.length > 0) void refreshSummaries(others, true)
    }
    const timer = window.setInterval(refreshOthers, 15000)
    window.addEventListener('focus', refreshOthers)
    document.addEventListener('visibilitychange', refreshOthers)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshOthers)
      document.removeEventListener('visibilitychange', refreshOthers)
    }
  }, [entries, activeRepo, refreshSummaries])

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
    const ok = await confirmAction({
      title: t('confirm.removeRepoTitle'),
      description: t('confirm.removeRepoDesc'),
      confirmLabel: t('confirm.ok'),
      cancelLabel: t('confirm.cancel'),
      danger: true,
    })
    if (!ok) return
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
        <span className="gp-repos-title">{t('repos.title', { count: String(entries.length) })}</span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="gp-icon-btn"
          disabled={refreshing || entries.length === 0}
          onClick={() => void refreshSummaries()}
          title={t('repos.refreshAll')}
        >
          {refreshing ? <span className="dsh-gp-spinner" /> : icon('refresh', 13)}
        </button>
        <button
          type="button"
          className="gp-icon-btn"
          onClick={onOpenManualInput}
          title={t('repos.manualAdd')}
        >
          {icon('edit', 13)}
        </button>
        <button
          type="button"
          className="gp-icon-btn"
          disabled={picking}
          onClick={onPickRepo}
          title={picking ? t('repos.pickingWait') : t('repos.pickSingle')}
        >
          {picking ? <span className="dsh-gp-spinner" /> : icon('plus', 13)}
        </button>
      </div>

      <div className="gp-repos-tools">
        <input
          className="gp-repos-search"
          value={filter}
          placeholder={t('repos.filterPlaceholder')}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          type="button"
          className="gp-mini-btn"
          onClick={onOpenScanModal}
          title={t('repos.batchScanTitle')}
        >
          {t('repos.batchScan')}
        </button>
      </div>

      {missingCount > 0 ? (
        <div className="gp-repos-prune">
          <span>{t('repos.missingCount', { count: String(missingCount) })}</span>
          <button type="button" className="gp-mini-btn danger" onClick={() => void pruneMissing()}>
            {t('repos.prune')}
          </button>
        </div>
      ) : null}

      <div className="gp-repos-list">
        {entries.length === 0 ? (
          <div className="gp-repos-empty">
            <div>{t('repos.emptyTitle')}</div>
            <div style={{ fontSize: 11.5, marginTop: 4 }}>
              {t('repos.emptyAddPre')}<strong>+</strong>{t('repos.emptyAddMid')}<strong>{t('repos.batchScan')}</strong>{t('repos.emptyAddPost')}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="gp-repos-empty">{t('repos.noMatch')}</div>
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
                    <span className="gp-repo-pin" title={t('repos.pinned')}>{icon('pin', 11)}</span>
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
                        title={entry.pinned ? t('repos.unpin') : t('repos.pin')}
                        onClick={() => void togglePin(entry)}
                      >
                        {icon('pin', 11)}
                      </button>
                      <button
                        type="button"
                        className="gp-repo-act-btn"
                        title={t('repos.renameAlias')}
                        onClick={() => startRename(entry)}
                      >
                        {icon('edit', 11)}
                      </button>
                      <button
                        type="button"
                        className="gp-repo-act-btn danger"
                        title={t('repos.removeHint')}
                        onClick={() => void removeOne(entry.path)}
                      >
                        {icon('close', 11)}
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="gp-repo-card-sub">
                  {missing ? (
                    <span className="gp-repo-badge err">{t('repos.missingPath')}</span>
                  ) : summary && !summary.isGit ? (
                    <span className="gp-repo-badge">{t('repos.notGit')}</span>
                  ) : summary?.branch ? (
                    <span className="gp-repo-badge branch">
                      {icon('branch', 10)} {summary.branch}
                    </span>
                  ) : null}

                  {summary && summary.changedCount > 0 ? (
                    <span className="gp-repo-badge dirty" title={t('repos.dirtyCount', { count: String(summary.changedCount) })}>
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
