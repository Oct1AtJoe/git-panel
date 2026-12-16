/**
 * 常驻多仓库管理侧边栏：显示全部已持久化存储的仓库（别名/置顶/当前分支/变更数）
 * 以及自动探测出的嵌套子仓库树，支持折叠展开、搜索过滤、点击秒切、内联重命名、
 * 置顶排序、移除以及扫描批量导入。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppConfigSnapshot, NestedRepo, RepoEntry, RepoSummary } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { useT } from './i18n.ts'
import { icon } from './icons.tsx'
import { confirmAction } from './ConfirmDialog.tsx'
import {
  buildRepoTree,
  countSubtreeNodes,
  filterRepoTree,
  findTreeAncestors,
  flattenTreePaths,
  repoPathKey,
  sumSubtreeChanges,
  type RepoTreeNode,
} from './repo-tree.ts'

export interface RepoSidebarProps {
  api: GitPanelApi
  entries: RepoEntry[]
  nestedRepos: NestedRepo[]
  nestedAliases: Record<string, string>
  activeRepo: string
  picking: boolean
  onSelectRepo: (path: string) => void
  onPickRepo: () => void
  onOpenManualInput: () => void
  onOpenScanModal: () => void
  onSnapshotChange: (snapshot: AppConfigSnapshot) => void
  onNestedReposChange: (list: NestedRepo[]) => void
}

const EXPANDED_STORAGE_KEY = 'git-panel.repoTreeExpanded'

function defaultName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

function readExpanded(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'))
    }
  } catch {}
  return new Set()
}

function persistExpanded(next: Set<string>): void {
  try {
    localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(Array.from(next)))
  } catch {}
}

export const RepoSidebar = memo(function RepoSidebar(props: RepoSidebarProps) {
  const {
    api,
    entries,
    nestedRepos,
    nestedAliases,
    activeRepo,
    picking,
    onSelectRepo,
    onPickRepo,
    onOpenManualInput,
    onOpenScanModal,
    onSnapshotChange,
    onNestedReposChange,
  } = props
  const t = useT()

  const [filter, setFilter] = useState('')
  const [summaries, setSummaries] = useState<Record<string, RepoSummary>>({})
  const [refreshing, setRefreshing] = useState(false)
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const [aliasDraft, setAliasDraft] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => readExpanded())

  const summariesInFlightRef = useRef(false)
  const pendingFullRefreshRef = useRef(false)
  const refreshSummariesRef = useRef<((paths?: string[], silent?: boolean) => Promise<boolean>) | null>(null)

  const entriesKey = entries
    .map((e) => `${e.path}\u0000${e.alias ?? ''}\u0000${e.pinned ? '1' : '0'}`)
    .join('\n')
  const nestedKey = nestedRepos.map((n) => `${n.path}\u0000${n.relativePath}`).join('\n')
  const aliasesKey = JSON.stringify(nestedAliases)
  const tree = useMemo(
    () => buildRepoTree(entries, nestedRepos, nestedAliases),
    [entriesKey, nestedKey, aliasesKey],
  )
  const treePaths = useMemo(() => flattenTreePaths(tree), [tree])
  const treePathsKey = treePaths.join('\n')
  const treePathsRef = useRef<string[]>([])
  treePathsRef.current = treePaths

  const refreshSummaries = useCallback(async (paths?: string[], silent = false): Promise<boolean> => {
    if ((paths ?? treePathsRef.current).length === 0) {
      setSummaries({})
      return true
    }
    if (summariesInFlightRef.current) {
      if (!silent) pendingFullRefreshRef.current = true
      return false
    }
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
      if (pendingFullRefreshRef.current) {
        pendingFullRefreshRef.current = false
        void refreshSummariesRef.current?.(undefined, false)
      }
    }
    return true
  }, [api])
  refreshSummariesRef.current = refreshSummaries

  useEffect(() => {
    void refreshSummaries()
  }, [treePathsKey, refreshSummaries])

  // 激活仓库落在某个子节点下时，自动展开并持久化其祖先链路。
  useEffect(() => {
    if (!activeRepo) return
    const ancestors = findTreeAncestors(tree, activeRepo).map(repoPathKey)
    if (ancestors.length === 0) return
    setExpanded((prev) => {
      if (ancestors.every((p) => prev.has(p))) return prev
      const next = new Set(prev)
      for (const p of ancestors) next.add(p)
      persistExpanded(next)
      return next
    })
  }, [activeRepo, tree])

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
    if (treePathsRef.current.length === 0) return undefined
    const refreshOthers = (): void => {
      const activeKey = repoPathKey(activeRepo)
      const others = treePathsRef.current.filter((p) => repoPathKey(p) !== activeKey)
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
  }, [treePathsKey, activeRepo, refreshSummaries])

  const toggleExpand = (path: string): void => {
    const key = repoPathKey(path)
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      persistExpanded(next)
      return next
    })
  }

  const startRename = (node: RepoTreeNode): void => {
    setEditingPath(node.path)
    setAliasDraft(node.alias ?? defaultName(node.path))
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

  const togglePin = async (node: RepoTreeNode): Promise<void> => {
    const res = await api.updateRepo(node.path, { pinned: node.pinned !== true })
    if (res.ok) onSnapshotChange(res.value)
  }

  const removeOne = async (node: RepoTreeNode, hasChildren: boolean): Promise<void> => {
    const ok = await confirmAction({
      title: t('confirm.removeRepoTitle'),
      description: hasChildren ? t('confirm.removeRepoWithChildrenDesc') : t('confirm.removeRepoDesc'),
      confirmLabel: t('confirm.ok'),
      cancelLabel: t('confirm.cancel'),
      danger: true,
    })
    if (!ok) return
    const res = await api.removeRepo(node.path)
    if (res.ok) onSnapshotChange(res.value)
  }

  const pruneMissing = async (): Promise<void> => {
    const res = await api.pruneMissingRepos()
    if (!res.ok) return
    onSnapshotChange(res.value.snapshot)
    const nestedRes = await api.getNestedRepos(3)
    if (nestedRes.ok) onNestedReposChange(nestedRes.value)
  }

  const refreshAll = async (): Promise<void> => {
    setRefreshing(true)
    let handoff = false
    try {
      const res = await api.getNestedRepos(3)
      let nextNested = nestedRepos
      if (res.ok) {
        nextNested = res.value
        onNestedReposChange(res.value)
      }
      const paths = flattenTreePaths(buildRepoTree(entries, nextNested, nestedAliases))
      const completed = await refreshSummaries(paths)
      // 遭遇 in-flight 时已置位 pendingFullRefreshRef，由补发的全量刷新接管 refreshing 状态
      handoff = !completed
    } finally {
      if (!handoff) setRefreshing(false)
    }
  }

  const missingCount = entries.filter((e) => summaries[e.path]?.exists === false).length
  const filteredRoots = useMemo(() => filterRepoTree(tree, filter), [tree, filter])

  const renderNode = (node: RepoTreeNode): React.ReactNode => {
    const key = repoPathKey(node.path)
    const hasChildren = node.children.length > 0
    const isExpanded = hasChildren && (expanded.has(key) || node.forceExpand === true)
    const isCollapsed = hasChildren && !isExpanded
    const active = key === repoPathKey(activeRepo)
    const summary = summaries[node.path]
    const missing = summary?.exists === false
    const title = node.alias || defaultName(node.path)
    const isEditing = editingPath === node.path
    const isRoot = node.depth === 0
    const groupOnly = hasChildren && summary !== undefined && !summary.isGit
    const subtreeDirty = isCollapsed ? sumSubtreeChanges(node, summaries) : 0
    const subCount = hasChildren ? countSubtreeNodes(node) : 0
    const displayPath = node.depth > 0 ? node.relativePath : node.path
    const selectNode = (): void => {
      if (isEditing) return
      if (groupOnly) toggleExpand(node.path)
      else onSelectRepo(node.path)
    }

    return (
      <div key={node.path} className="gp-repo-node">
        <div
          role="button"
          tabIndex={0}
          className={`gp-repo-card${node.depth > 0 ? ' child' : ''}${active ? ' active' : ''}${missing ? ' missing' : ''}`}
          onClick={selectNode}
          onKeyDown={(e) => {
            if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              selectNode()
            }
          }}
          title={node.path}
        >
          <div className="gp-repo-card-top">
            {hasChildren ? (
              <button
                type="button"
                className="gp-repo-toggle"
                title={isExpanded ? t('repos.collapseChildren') : t('repos.expandChildren')}
                aria-expanded={isExpanded}
                onClick={(e) => {
                  e.stopPropagation()
                  toggleExpand(node.path)
                }}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {icon(isExpanded ? 'chevronDown' : 'chevronRight', 11)}
              </button>
            ) : null}
            {isRoot && node.pinned ? (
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

            {!isEditing && hasChildren ? (
              <span
                className="gp-repo-subcount"
                title={t('repos.subRepoCount', { count: String(subCount) })}
              >
                {subCount}
              </span>
            ) : null}

            {!isEditing ? (
              <div className="gp-repo-actions" onClick={(e) => e.stopPropagation()}>
                {isRoot ? (
                  <button
                    type="button"
                    className="gp-repo-act-btn"
                    title={node.pinned ? t('repos.unpin') : t('repos.pin')}
                    onClick={() => void togglePin(node)}
                  >
                    {icon('pin', 11)}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="gp-repo-act-btn"
                  title={t('repos.renameAlias')}
                  onClick={() => startRename(node)}
                >
                  {icon('edit', 11)}
                </button>
                {isRoot ? (
                  <button
                    type="button"
                    className="gp-repo-act-btn danger"
                    title={t('repos.removeHint')}
                    onClick={() => void removeOne(node, hasChildren)}
                  >
                    {icon('close', 11)}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="gp-repo-card-sub">
            {missing ? (
              <span className="gp-repo-badge err">{t('repos.missingPath')}</span>
            ) : summary && !summary.isGit ? (
              <span className="gp-repo-badge">{groupOnly ? t('repos.dirGroup') : t('repos.notGit')}</span>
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

            {subtreeDirty > 0 ? (
              <span className="gp-repo-badge subtree" title={t('repos.subtreeDirty', { count: String(subtreeDirty) })}>
                +{subtreeDirty}
              </span>
            ) : null}

            <span className="gp-repo-path" title={node.path}>{displayPath}</span>
          </div>
        </div>
        {hasChildren && isExpanded ? (
          <div className={`gp-repo-children${node.depth >= 3 ? ' flat' : ''}`}>
            {node.children.map((child) => renderNode(child))}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="gp-repos">
      <div className="gp-repos-head">
        <span className="gp-repos-title">{t('repos.title', { count: String(treePaths.length) })}</span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="gp-icon-btn"
          disabled={refreshing || treePaths.length === 0}
          onClick={() => void refreshAll()}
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
        {tree.length === 0 ? (
          <div className="gp-repos-empty">
            <div>{t('repos.emptyTitle')}</div>
            <div style={{ fontSize: 11.5, marginTop: 4 }}>
              {t('repos.emptyAddPre')}<strong>+</strong>{t('repos.emptyAddMid')}<strong>{t('repos.batchScan')}</strong>{t('repos.emptyAddPost')}
            </div>
          </div>
        ) : filteredRoots.length === 0 ? (
          <div className="gp-repos-empty">{t('repos.noMatch')}</div>
        ) : (
          filteredRoots.map((node) => renderNode(node))
        )}
      </div>
    </div>
  )
})
