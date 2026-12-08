/**
 * 中间会话主区域「审查」Tab 的工作区分支：工作区变更文件树 + 单文件差异。
 *
 * 与提交审查共用同一个 Tab（B 方案）：reviewStore 里有提交目标时看提交，
 * 否则看工作区。点 Git 面板「变更区」的文件即落到这里。
 *
 * 差异正文直接复用 GitDiffView：它自带取数（HEAD / 工作区 / 状态），
 * 只需要一条 resourceAddress，因此这里不做任何 diff 逻辑。
 *
 * @module dsh-git-panel/client/review/WorkingChangesView
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CommitFileItem, DiffScope } from '../../core/types.ts'
import { GitPanelApi } from '../api.ts'
import { GitDiffView } from '../GitDiffView.tsx'
import { statusLetter } from '../git-status.ts'
import { tError, useT } from '../i18n.ts'
import { icon } from '../icons.tsx'
import { addressOf } from '../refs.ts'
import { getUiZoom } from '../ui-zoom.ts'
import { CommitFileTree } from './CommitFileTree.tsx'
import { reviewStore, useChangesFile, useChangesScope, useChangesSeq } from './review-store.ts'

export interface WorkingChangesViewProps {
  sessionId?: string
  cwd?: string
  api?: GitPanelApi
  sessions?: unknown
}

const STORAGE_TREE_WIDTH_KEY = 'dsh-git-panel.review.treeWidth'
const DEFAULT_TREE_WIDTH = 220
const MIN_TREE_WIDTH = 160
const MAX_TREE_WIDTH = 420

function readTreeWidth(): number {
  try {
    const stored = Number(localStorage.getItem(STORAGE_TREE_WIDTH_KEY))
    if (Number.isFinite(stored) && stored >= MIN_TREE_WIDTH && stored <= MAX_TREE_WIDTH) return stored
  } catch {
    /* ignore */
  }
  return DEFAULT_TREE_WIDTH
}

export const WorkingChangesView = memo(function WorkingChangesView(props: WorkingChangesViewProps) {
  const t = useT()
  const [api] = useState(() => props.api ?? new GitPanelApi())
  const selected = useChangesFile(props.sessionId)
  // 作用域由 Git 面板的入口决定（已暂存组 / 更改组）；从本 Tab 的文件树点进来是工作区总览。
  const scope = useChangesScope(props.sessionId)
  // 左侧点击变更文件的递增序号：用于触发清单刷新并在同文件同分组二次点击时强刷 Diff。
  const changesSeq = useChangesSeq(props.sessionId)
  const [files, setFiles] = useState<CommitFileItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [treeWidth, setTreeWidth] = useState<number>(readTreeWidth)
  /** 已随列表拉取对齐过的 changesSeq：刷新落地前锁定目标文件，避免回落首项造成作用域错配。 */
  const [settledChangesSeq, setSettledChangesSeq] = useState(-1)
  /** 手动点击右上「刷新」按钮的序号：后台静默同步文件树时不变，避免打断滚动与编辑。 */
  const [manualRefreshSeq, setManualRefreshSeq] = useState(0)
  const loadTokenRef = useRef(0)
  const loadedCwdRef = useRef<string | null>(null)
  const changesSeqRef = useRef(changesSeq)
  changesSeqRef.current = changesSeq

  const cwd = props.cwd ?? ''

  /** 拉取工作区变更清单，并折算成文件树需要的条目（无增删统计）。 */
  const load = useCallback(async (opts?: { silent?: boolean; forChangesSeq?: number }): Promise<void> => {
    const token = ++loadTokenRef.current
    const targetSeq = opts?.forChangesSeq ?? changesSeqRef.current
    if (!cwd || !props.sessionId) {
      setFiles([])
      setLoading(false)
      setSettledChangesSeq(targetSeq)
      return
    }
    if (!opts?.silent) setLoading(true)
    // status 同时给出变更清单与两套 numstat；fileStatus 只有状态码没有行数，
    // 文件树要显示 +N/-N 就只能走这里。
    const [result, statusResult] = await Promise.all([
      api.fileStatus(cwd),
      api.status(cwd),
    ])
    if (token !== loadTokenRef.current) return
    setLoading(false)
    setSettledChangesSeq(targetSeq)
    if (!result.ok) {
      setError(tError(result.error.code, result.error.message) || t('panel.opFailed'))
      setFiles([])
      return
    }
    loadedCwdRef.current = cwd
    setError(null)
    const stagedStats = statusResult.ok
      ? (statusResult.value as { stagedStats?: Record<string, { insertions: number; deletions: number }> }).stagedStats ?? {}
      : {}
    const unstagedStats = statusResult.ok
      ? (statusResult.value as { unstagedStats?: Record<string, { insertions: number; deletions: number }> }).unstagedStats ?? {}
      : {}
    const nextFiles = result.value.entries.map((entry) => {
      // 已暂存优先看暂存区统计，否则看工作区；未跟踪文件由宿主补了行数。
      const stat = stagedStats[entry.path] ?? unstagedStats[entry.path]
      return {
        path: entry.path,
        status: statusLetter(entry.code),
        added: stat?.insertions ?? 0,
        deleted: stat?.deletions ?? 0,
      }
    })
    // 内容不变时复用旧数组：否则每次刷新都换引用，导致整棵子树重渲染。
    setFiles((prev) => {
      if (prev.length !== nextFiles.length) return nextFiles
      for (let i = 0; i < nextFiles.length; i += 1) {
        const a = prev[i]
        const b = nextFiles[i]
        if (a === undefined || b === undefined) return nextFiles
        if (a.path !== b.path || a.status !== b.status || a.added !== b.added || a.deleted !== b.deleted) return nextFiles
      }
      return prev
    })
    window.dispatchEvent(new CustomEvent('dsh-git-panel:status-sync', { detail: { path: cwd, changedCount: nextFiles.length } }))
  }, [api, cwd, props.sessionId])

  useEffect(() => {
    const silent = loadedCwdRef.current === cwd
    void load({ silent, forChangesSeq: changesSeq })
  }, [load, cwd, changesSeq])

  useEffect(() => {
    const onSwitched = (): void => { void load({ silent: true }) }
    const onStatusSync = (event: Event): void => {
      const detail = (event as CustomEvent<{ path?: string; changed?: boolean }>).detail
      if (detail?.path === cwd && detail?.changed === true) {
        void load({ silent: true })
      }
    }
    window.addEventListener('dsh-git-panel:switched', onSwitched)
    window.addEventListener('dsh-git-panel:status-sync', onStatusSync)
    return () => {
      window.removeEventListener('dsh-git-panel:switched', onSwitched)
      window.removeEventListener('dsh-git-panel:status-sync', onStatusSync)
    }
  }, [load, cwd])

  const pendingSelectionSync = selected !== null && selected !== '' && settledChangesSeq !== changesSeq

  /** 选中项：优先会话里绑定的那个（刷新落地前绝不回 fallback 到首文件），否则第一个变更文件。 */
  const current = useMemo(() => {
    if (selected !== null && selected !== '') {
      if (files.some((file) => file.path === selected)) return selected
      if (loading || pendingSelectionSync) return selected
    }
    return files[0]?.path ?? null
  }, [selected, files, loading, pendingSelectionSync])

  /** 首次有清单时写回默认选中；或当已选文件确实从工作区消失时对齐到真实首文件与作用域。 */
  useEffect(() => {
    if ((selected === null || selected === '') && current !== null) {
      reviewStore.setChangesFile(props.sessionId, current, 'worktree')
    } else if (!loading && !pendingSelectionSync && current !== null && current !== selected) {
      reviewStore.setChangesFile(props.sessionId, current, 'worktree')
    }
  }, [selected, current, loading, pendingSelectionSync, props.sessionId])

  const onSelectFile = useCallback((file: CommitFileItem): void => {
    reviewStore.setChangesFile(props.sessionId, file.path, 'worktree')
  }, [props.sessionId])

  // 树宽拖拽：与 ReviewView 同一套交互，共享同一个持久键。
  const handleMouseDown = useCallback((event: React.MouseEvent): void => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = treeWidth
    const onMove = (moveEvent: MouseEvent): void => {
      const delta = (moveEvent.clientX - startX) / getUiZoom()
      setTreeWidth(Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, startWidth + delta)))
    }
    const onUp = (): void => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      setTreeWidth((width) => {
        try {
          localStorage.setItem(STORAGE_TREE_WIDTH_KEY, String(width))
        } catch {
          /* ignore */
        }
        return width
      })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [treeWidth])

  return (
    <div className="dsh-review-root" data-conversation-composer-overlay="">
      {/* 顶部信息条：返回图谱置左上角，与提交审查面板布局对齐 */}
      <div className="dsh-review-wt-bar">
        <button
          type="button"
          className="dsh-review-diff-btn"
          onClick={() => reviewStore.clearChangesFile(props.sessionId)}
          title={t('review.backToGraph')}
        >
          {icon('arrowLeft', 12)} {t('review.backToGraph')}
        </button>
        <span className="dsh-review-wt-title">{t('review.workspace')}</span>
        <span className="dsh-review-wt-meta">
          {loading ? t('review.loadingChanges') : t('review.filesCount', { count: String(files.length) })}
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="dsh-review-diff-btn"
          onClick={() => {
            setManualRefreshSeq((n) => n + 1)
            void load()
          }}
          disabled={loading}
        >
          {icon('refresh', 12)} {t('review.refresh')}
        </button>
      </div>

      {error !== null && files.length === 0 ? (
        <div className="dsh-review-wt-empty">
          <div style={{ fontSize: 13, fontWeight: 600 }}>{t('panel.opFailed')}</div>
          <div style={{ fontSize: 12.5 }}>{error}</div>
        </div>
      ) : files.length === 0 ? (
        <div className="dsh-review-wt-empty">
          <div style={{ fontSize: 13, fontWeight: 600 }}>{t('review.workspaceClean')}</div>
          <div style={{ fontSize: 12.5 }}>{t('review.workspaceCleanHint')}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flex: 1, minHeight: 0, position: 'relative' }}>
          <div className="dsh-review-tree" style={{ width: treeWidth }}>
            <CommitFileTree files={files} selectedPath={current} onSelectFile={onSelectFile} />
          </div>
          <div
            onMouseDown={handleMouseDown}
            style={{ width: 4, cursor: 'col-resize', background: 'transparent', position: 'relative', zIndex: 10, marginLeft: -2, marginRight: -2 }}
            title={t('review.treeWidth')}
          />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {current !== null && props.sessionId !== undefined ? (
              <WorkingDiff
                api={api}
                cwd={cwd}
                sessionId={props.sessionId}
                file={current}
                scope={scope}
                refreshKey={`${changesSeq}:${manualRefreshSeq}`}
              />
            ) : (
              <div className="dsh-review-wt-empty">
                <div style={{ fontSize: 12.5 }}>{t('review.pickFile')}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** 单文件差异：GitDiffView 只吃一条资源地址，跨文件/显式刷新时按 key 重挂载即可重新取数。 */
const WorkingDiff = memo(function WorkingDiff(props: {
  api: GitPanelApi
  cwd: string
  sessionId: string
  file: string
  scope: DiffScope
  refreshKey: string
}) {
  return (
    <GitDiffView
      // 作用域与显式刷新号进 key：切换或点击刷新时重挂载重新取数，后台静默同步文件树时不变。
      key={`${props.cwd}:${props.file}:${props.scope}:${props.refreshKey}`}
      api={props.api}
      cwd={props.cwd}
      resourceAddress={addressOf(props.sessionId, props.file, props.scope)}
    />
  )
})
