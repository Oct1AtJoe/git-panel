/**
 * 审查 Tab 下的全局图谱主视图：无选定提交时，在会话区域全屏自适应展示 Git 提交图谱。
 * @module dsh-git-panel/client/review/ReviewGraphView
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { BranchesView, GraphView } from '../../core/types.ts'
import type { GitPanelApi } from '../api.ts'
import { tError, useT } from '../i18n.ts'
import { areBranchesEqual, ensureStyle, GraphViewComponent } from '../Panel.tsx'
import { getUiZoom } from '../ui-zoom.ts'
import { ensureReviewStyle } from './review.css.ts'
import { reviewStore, useGraphBranch } from './review-store.ts'

export interface ReviewGraphViewProps {
  cwd: string
  sessionId?: string
  api: GitPanelApi
  refreshSeq?: number
  /** 当前图谱是否处于可见状态：隐藏在 Diff/工作区背后时暂停轮询。 */
  visible?: boolean
  onRefreshingChange?: (refreshing: boolean) => void
}

/** 仅在图谱可见且前台激活时的后台低频轮询间隔（避免频繁 fork git log --all）。 */
const GRAPH_POLL_MS = 15000
/** focus 与 visibilitychange 同帧双触发时的节流窗口。 */
const SILENT_THROTTLE_MS = 800

/** 模块级内存缓存：避免切换会话或组件重挂载时白屏转圈 */
const graphDataCache = new Map<string, { graph: GraphView; branches: BranchesView }>()

/** 比较两次图谱快照是否一致：无新提交或引用移动时复用旧引用，避免 SVG 整表重绘。 */
function isGraphEqual(a: GraphView | null, b: GraphView | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.repo !== b.repo || a.current !== b.current) return false
  if (a.commits.length !== b.commits.length) return false
  const aTips = Object.entries(a.tips)
  if (aTips.length !== Object.keys(b.tips).length) return false
  for (const [name, sha] of aTips) {
    if (b.tips[name] !== sha) return false
  }
  for (let i = 0; i < a.commits.length; i += 1) {
    const c1 = a.commits[i]!
    const c2 = b.commits[i]!
    if (c1.sha !== c2.sha || c1.parents.length !== c2.parents.length) return false
    for (let j = 0; j < c1.parents.length; j += 1) {
      if (c1.parents[j] !== c2.parents[j]) return false
    }
  }
  return true
}

export const ReviewGraphView = memo(function ReviewGraphView(props: ReviewGraphViewProps) {
  const { cwd, sessionId, api, refreshSeq = 0, visible = true, onRefreshingChange } = props
  ensureStyle()
  ensureReviewStyle()
  const t = useT()
  const filterBranch = useGraphBranch(sessionId)

  const cached = cwd ? graphDataCache.get(cwd) : undefined
  const [graph, setGraph] = useState<GraphView | null>(() => cached?.graph ?? null)
  const [branches, setBranches] = useState<BranchesView | null>(() => cached?.branches ?? null)
  const [loading, setLoading] = useState(() => !cached)
  const [error, setError] = useState<string | null>(null)
  /** 工作区不是 Git 仓库：这是业务状态，不是故障，应显示空态而非报错。 */
  const [notRepo, setNotRepo] = useState(false)

  const loadSeqRef = useRef(0)
  const inFlightRef = useRef(false)
  const lastSilentAtRef = useRef(0)
  const refreshingPendingRef = useRef(false)
  const mountedRef = useRef(true)
  const graphRef = useRef(graph)
  const branchesRef = useRef(branches)
  graphRef.current = graph
  branchesRef.current = branches
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number>(() => (typeof window !== 'undefined' ? Math.round(window.innerWidth / getUiZoom()) - 300 : 800))

  useEffect(() => {
    if (!containerRef.current || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(Math.floor(entry.contentRect.width))
        }
      }
    })
    ro.observe(containerRef.current)
    return () => ro.disconnect()
  }, [])

  // 当 cwd 变化时，如果已有缓存立刻使用，避免 loading
  useEffect(() => {
    if (!cwd) return
    const c = graphDataCache.get(cwd)
    if (c) {
      setGraph(c.graph)
      setBranches(c.branches)
      setLoading(false)
    }
  }, [cwd])

  const loadData = useCallback((opts?: { silent?: boolean; force?: boolean }) => {
    const silent = opts?.silent === true
    if (!cwd) {
      inFlightRef.current = false
      setGraph(null)
      setBranches(null)
      setLoading(false)
      if (refreshingPendingRef.current) {
        refreshingPendingRef.current = false
        onRefreshingChange?.(false)
      }
      return
    }
    if (silent && !opts?.force) {
      const now = Date.now()
      if (inFlightRef.current || now - lastSilentAtRef.current < SILENT_THROTTLE_MS) return
      lastSilentAtRef.current = now
    }

    const seq = ++loadSeqRef.current
    inFlightRef.current = true
    const hasCache = graphDataCache.has(cwd) || graphRef.current !== null
    if (!hasCache) {
      setLoading(true)
    }
    if (!silent) {
      setError(null)
      setNotRepo(false)
      refreshingPendingRef.current = true
      onRefreshingChange?.(true)
    }

    Promise.all([api.graph(cwd), api.branches(cwd)]).then(([gRes, bRes]) => {
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      inFlightRef.current = false
      setLoading(false)
      if (refreshingPendingRef.current) {
        refreshingPendingRef.current = false
        onRefreshingChange?.(false)
      }
      if (gRes.ok && bRes.ok) {
        setError(null)
        setNotRepo(false)
        const nextGraph = isGraphEqual(graphRef.current, gRes.value) ? graphRef.current! : gRes.value
        const nextBranches = areBranchesEqual(branchesRef.current, bRes.value) ? branchesRef.current! : bRes.value
        if (nextGraph !== graphRef.current) setGraph(nextGraph)
        if (nextBranches !== branchesRef.current) setBranches(nextBranches)
        if (nextGraph !== graphRef.current || nextBranches !== branchesRef.current) {
          graphDataCache.set(cwd, { graph: nextGraph, branches: nextBranches })
        }
      } else {
        // 非 Git 仓库是**预期状态**：宿主返回 not-a-repo 时不该按故障报红。
        // 直接给出空态说明，避免用户看到原始 git 报错文本。
        const notRepoHit = (!gRes.ok && gRes.error.code === 'not-a-repo')
          || (!bRes.ok && bRes.error.code === 'not-a-repo')
        if (notRepoHit) {
          if (!hasCache) setNotRepo(true)
          return
        }
        const err = (!gRes.ok ? tError(gRes.error.code, gRes.error.message) : '')
          || (!bRes.ok ? tError(bRes.error.code, bRes.error.message) : '')
          || t('graph.loadFailed')
        if (!hasCache) setError(err)
      }
    }).catch((err) => {
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      inFlightRef.current = false
      setLoading(false)
      if (refreshingPendingRef.current) {
        refreshingPendingRef.current = false
        onRefreshingChange?.(false)
      }
      if (!hasCache) setError(String(err))
    })
  }, [api, cwd, onRefreshingChange])

  useEffect(() => {
    loadData()
  }, [loadData, refreshSeq])

  // 从 Diff / 工作区变更 / 预览页返回图谱时，立刻后台静默同步一次。
  const wasVisibleRef = useRef(visible)
  useEffect(() => {
    const prev = wasVisibleRef.current
    wasVisibleRef.current = visible
    if (!prev && visible) {
      loadData({ silent: true, force: true })
    }
  }, [loadData, visible])

  // 仅当图谱正处于可见展示态时：开启 15 秒低频轮询与切回窗口前台即刷，隐藏时彻底停止。
  useEffect(() => {
    if (!cwd || !visible) return undefined
    const onFocusOrVisible = (): void => {
      if (document.visibilityState === 'visible') {
        loadData({ silent: true })
      }
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadData({ silent: true })
      }
    }, GRAPH_POLL_MS)
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
    }
  }, [loadData, cwd, visible])

  useEffect(() => {
    const onSwitched = (): void => {
      loadData({ silent: true, force: true })
    }
    window.addEventListener('dsh-git-panel:switched', onSwitched)
    return () => window.removeEventListener('dsh-git-panel:switched', onSwitched)
  }, [loadData])

  if (!cwd) {
    return (
      <div
        className="dsh-review-root"
        data-conversation-composer-overlay=""
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: 'var(--muted)',
          padding: 24,
          fontSize: 13,
        }}
      >
        {t('panel.empty')}
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="dsh-review-root dsh-gp"
      data-conversation-composer-overlay=""
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        background: 'var(--bg)',
        boxSizing: 'border-box',
        padding: '6px 14px 20px',
      }}
    >
      {loading && !graph ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            color: 'var(--muted)',
            gap: 8,
            fontSize: 13,
          }}
        >
          <span className="dsh-gp-spinner lg" />
          <span>{t('loading')}</span>
        </div>
      ) : notRepo ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            color: 'var(--muted)',
            gap: 8,
            padding: 24,
            fontSize: 13,
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 600 }}>{t('panel.notRepo')}</div>
          <div style={{ fontSize: 12.5 }}>{t('panel.notRepoHint')}</div>
        </div>
      ) : error && !graph ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            color: 'var(--danger)',
            gap: 8,
            padding: 24,
            fontSize: 13,
          }}
        >
          <div>{error}</div>
          <button type="button" className="dsh-gp-btn" onClick={() => loadData()}>
            {t('op.refresh')}
          </button>
        </div>
      ) : graph ? (
        <GraphViewComponent
          graph={graph}
          width={width}
          layoutMode="wide"
          branches={branches}
          path={cwd}
          sessionId={sessionId}
          filterBranch={filterBranch}
          onFilterBranchChange={(branch) => reviewStore.setGraphBranch(sessionId, branch)}
          onClearFilter={() => reviewStore.setGraphBranch(sessionId, null)}
        />
      ) : null}
    </div>
  )
})
