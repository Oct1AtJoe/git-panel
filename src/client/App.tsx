/**
 * 独立 Git 工作台主外壳（三栏布局）：
 * 顶部栏（仓库栏开关 + 当前仓库 + BranchChip + AI 模型 + 语言/主题）
 * 左栏（常驻多仓库列表）｜ 中栏（分支/图谱/文件 + 变更/提交）｜ 右栏（双栏 Diff / 冲突 / 审查）
 */
import { listen } from '@tauri-apps/api/event'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppConfigSnapshot, NestedRepo, RepoEntry, WindowState } from '../core/types.ts'
import { AiConfigModal } from './AiConfigModal.tsx'
import { GitPanelApi } from './api.ts'
import { BranchChip } from './BranchChip.tsx'
import type { DiffScope } from './diff-scope.ts'
import { getLang, setLang, tError, useT, type Lang } from './i18n.ts'
import { icon } from './icons.tsx'
import { GitPanel } from './Panel.tsx'
import { RepoScanModal } from './RepoScanModal.tsx'
import { RepoSidebar } from './RepoSidebar.tsx'
import { reviewStore } from './review/review-store.ts'
import { ReviewView } from './review/ReviewView.tsx'
import { CommandPalette } from './CommandPalette.tsx'
import { confirmAction } from './ConfirmDialog.tsx'
import { buildRepoTree, flattenTreePaths, resolveNestedAlias } from './repo-tree.ts'
import { applyUiZoom, getUiZoom, normalizeUiZoom, readUiZoom, UI_ZOOM_OPTIONS } from './ui-zoom.ts'

const REPOS_WIDTH_KEY = 'git-panel.reposWidth'
const REPOS_COLLAPSED_KEY = 'git-panel.reposCollapsed'
const PANEL_WIDTH_KEY = 'git-panel.sidebarWidth'
const THEME_STORAGE_KEY = 'git-panel.theme'

const DEFAULT_REPOS_WIDTH = 220
const MIN_REPOS_WIDTH = 170
const MAX_REPOS_WIDTH = 360

const DEFAULT_PANEL_WIDTH = 360
const MIN_PANEL_WIDTH = 280
const MAX_PANEL_WIDTH = 620

type ThemeMode = 'light' | 'dark' | 'system'

function initialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
  } catch {}
  return 'system'
}

function readStoredWidth(key: string, def: number, min: number, max: number): number {
  try {
    const n = Number(localStorage.getItem(key))
    if (Number.isFinite(n) && n >= min && n <= max) return n
  } catch {}
  return def
}

export function App(): React.ReactElement {
  const t = useT()
  const [api] = useState(() => new GitPanelApi())
  const [snapshot, setSnapshot] = useState<AppConfigSnapshot>({
    repos: [],
    repoEntries: [],
    activeRepo: '',
    nestedAliases: {},
    aiModels: [],
  })
  const [nestedRepos, setNestedRepos] = useState<NestedRepo[]>([])
  const [loadingState, setLoadingState] = useState(true)
  const [repoError, setRepoError] = useState<string | null>(null)
  const [pathInputOpen, setPathInputOpen] = useState(false)
  const [manualPath, setManualPath] = useState('')
  const [scanModalOpen, setScanModalOpen] = useState(false)
  const [aiModalOpen, setAiModalOpen] = useState(false)
  const [lang, setLangState] = useState<Lang>(() => getLang())
  const [theme, setTheme] = useState<ThemeMode>(initialTheme)
  const [uiZoom, setUiZoom] = useState<number>(readUiZoom)
  const [picking, setPicking] = useState(false)
  const [serverPhase, setServerPhase] = useState<'idle' | 'restarting' | 'stopped'>('idle')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [gitNonce, setGitNonce] = useState(0)

  const [reposCollapsed, setReposCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(REPOS_COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })
  const [reposWidth, setReposWidth] = useState<number>(() =>
    readStoredWidth(REPOS_WIDTH_KEY, DEFAULT_REPOS_WIDTH, MIN_REPOS_WIDTH, MAX_REPOS_WIDTH),
  )
  const [panelWidth, setPanelWidth] = useState<number>(() =>
    readStoredWidth(PANEL_WIDTH_KEY, DEFAULT_PANEL_WIDTH, MIN_PANEL_WIDTH, MAX_PANEL_WIDTH),
  )

  useEffect(() => {
    const mq = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && mq?.matches === true)
      const root = document.documentElement
      if (dark) {
        root.setAttribute('data-ds-dark-theme', '')
        document.body.setAttribute('data-ds-dark-theme', '')
      } else {
        root.removeAttribute('data-ds-dark-theme')
        document.body.removeAttribute('data-ds-dark-theme')
      }
    }
    apply()
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {}
    if (theme === 'system' && mq) {
      const onChange = (): void => apply()
      mq.addEventListener?.('change', onChange)
      return () => mq.removeEventListener?.('change', onChange)
    }
    return undefined
  }, [theme])

  useEffect(() => {
    applyUiZoom(uiZoom)
    window.dispatchEvent(new Event('resize'))
  }, [uiZoom])

  const loadState = useCallback(async () => {
    const res = await api.getAppState()
    setLoadingState(false)
    if (res.ok) {
      setSnapshot(res.value)
    }
  }, [api])

  useEffect(() => {
    void loadState()
  }, [loadState])

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    void listen('git-panel://repo-opened', () => {
      if (!disposed) void loadState()
    }).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [loadState])

  const refreshAfterGit = useCallback((): void => {
    setGitNonce((n) => n + 1)
    void loadState()
  }, [loadState])

  const handleRetry = useCallback(async (): Promise<void> => {
    setRepoError(null)
    await loadState()
  }, [loadState])

  const entries: RepoEntry[] = snapshot.repoEntries?.length
    ? snapshot.repoEntries
    : snapshot.repos.map((path) => ({ path }))
  const nestedAliases = snapshot.nestedAliases ?? {}
  const entriesKey = entries.map((e) => e.path).join('\n')

  const loadNestedRepos = useCallback(async (): Promise<void> => {
    const res = await api.getNestedRepos(3)
    if (res.ok) setNestedRepos(res.value)
  }, [api])

  useEffect(() => {
    void loadNestedRepos()
  }, [entriesKey, loadNestedRepos])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && (event.key === 'k' || event.key === 'K')) {
        event.preventDefault()
        setCmdOpen(true)
        return
      }
      if (event.key === 'Escape') {
        setCmdOpen(false)
        setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const readMetrics = (): Partial<WindowState> | null => {
      const x = Math.round(window.screenX)
      const y = Math.round(window.screenY)
      const width = Math.round(window.outerWidth)
      const height = Math.round(window.outerHeight)
      // 过滤最小化 (-32000) 及无效小窗口
      if (x <= -10000 || y <= -10000 || width < 360 || height < 260) return null
      const scr = window.screen as Screen & { availLeft?: number; availTop?: number }
      const availLeft = scr.availLeft ?? 0
      const availTop = scr.availTop ?? 0
      const maximized =
        width >= window.screen.availWidth - 4 &&
        height >= window.screen.availHeight - 4 &&
        x <= availLeft + 8 &&
        y <= availTop + 8
      return maximized ? { maximized: true } : { x, y, width, height, maximized: false }
    }

    let armed = false
    let lastSent = ''
    let debounceTimer: number | undefined

    const flush = (): void => {
      if (!armed) return
      const metrics = readMetrics()
      if (!metrics) return
      const body = JSON.stringify(metrics)
      if (body === lastSent) return
      lastSent = body
      void api.saveWindowState(metrics)
    }

    const scheduleFlush = (): void => {
      if (!armed) return
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer)
      debounceTimer = window.setTimeout(() => flush(), 350)
    }

    // 挂载即刻检查是否落在了已拔除副屏的离屏坐标外，发现即后台拉回主屏
    const initX = Math.round(window.screenX)
    const initY = Math.round(window.screenY)
    const initW = Math.round(window.outerWidth)
    const initH = Math.round(window.outerHeight)
    const scr0 = window.screen as Screen & { availLeft?: number; availTop?: number }
    const al0 = scr0.availLeft ?? 0
    const at0 = scr0.availTop ?? 0
    if (
      initX > -10000 &&
      initY > -10000 &&
      initW >= 360 &&
      initH >= 260 &&
      (initX > al0 + window.screen.availWidth - 80 ||
        initX + initW < al0 + 80 ||
        initY > at0 + window.screen.availHeight - 60 ||
        initY + initH < at0 + 40)
    ) {
      void api.rescueOffscreenWindow({
        x: al0 + 60,
        y: at0 + 40,
        curX: initX,
        curY: initY,
        width: Math.min(initW, Math.max(480, window.screen.availWidth - 120)),
        height: Math.min(initH, Math.max(360, window.screen.availHeight - 100)),
        title: document.title || 'Git Panel',
      })
    }

    const armTimer = window.setTimeout(() => {
      armed = true
      const init = readMetrics()
      if (init) lastSent = JSON.stringify(init)
    }, 800)

    const onBlurOrHide = (): void => flush()
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush()
    }

    // 浏览器无原生 move 事件，低频对比捕捉纯拖拽移动标题栏的位置变化
    const movePoll = window.setInterval(() => {
      if (!armed || document.visibilityState !== 'visible') return
      const cur = readMetrics()
      if (cur && JSON.stringify(cur) !== lastSent) scheduleFlush()
    }, 900)

    window.addEventListener('resize', scheduleFlush)
    window.addEventListener('blur', onBlurOrHide)
    window.addEventListener('pagehide', onBlurOrHide)
    window.addEventListener('beforeunload', onBlurOrHide)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      window.clearTimeout(armTimer)
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer)
      window.clearInterval(movePoll)
      window.removeEventListener('resize', scheduleFlush)
      window.removeEventListener('blur', onBlurOrHide)
      window.removeEventListener('pagehide', onBlurOrHide)
      window.removeEventListener('beforeunload', onBlurOrHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [api])

  const activeRepo = snapshot.activeRepo
  const activeEntry = entries.find((e) => e.path === activeRepo)
  const activeLabel =
    activeEntry?.alias ||
    resolveNestedAlias(nestedAliases, activeRepo) ||
    activeRepo.split(/[\\/]/).filter(Boolean).pop() ||
    ''
  const totalRepos = flattenTreePaths(buildRepoTree(entries, nestedRepos, nestedAliases)).length

  useEffect(() => {
    document.title = activeLabel ? `${activeLabel} - Git Panel` : 'Git Panel'
  }, [activeLabel])

  const handleSelectRepo = useCallback(async (repoPath: string): Promise<void> => {
    if (repoPath === activeRepo) return
    setRepoError(null)
    const res = await api.selectRepo(repoPath)
    if (res.ok) {
      setSnapshot(res.value)
    } else {
      setRepoError(tError(res.error.code, res.error.message))
    }
  }, [api, activeRepo])

  const handleOpenManual = async (): Promise<void> => {
    const clean = manualPath.trim()
    if (!clean) return
    setRepoError(null)
    const res = await api.openRepo(clean)
    if (res.ok) {
      setSnapshot(res.value)
      setManualPath('')
      setPathInputOpen(false)
    } else {
      setRepoError(tError(res.error.code, res.error.message))
    }
  }

  const handlePickDirectory = useCallback(async (): Promise<void> => {
    if (picking) return
    setPicking(true)
    setRepoError(null)
    const res = await api.pickRepo(activeRepo, t('app.pickRepoTitle'))
    setPicking(false)
    if (!res.ok) {
      setRepoError(tError(res.error.code, res.error.message))
      return
    }
    if (!res.value.cancelled) {
      setSnapshot(res.value.snapshot)
    } else if (res.value.error) {
      setRepoError(tError(res.value.errorCode, res.value.error))
      setPathInputOpen(true)
    }
  }, [api, picking, activeRepo, t])

  const toggleReposCollapsed = (): void => {
    setReposCollapsed((prev) => {
      const next = !prev
      try { localStorage.setItem(REPOS_COLLAPSED_KEY, next ? '1' : '0') } catch {}
      return next
    })
  }

  const dragReposRef = useRef<{ startX: number; startW: number } | null>(null)
  const startResizeRepos = (e: React.MouseEvent): void => {
    e.preventDefault()
    dragReposRef.current = { startX: e.clientX, startW: reposWidth }
    const onMove = (ev: MouseEvent): void => {
      if (!dragReposRef.current) return
      const delta = (ev.clientX - dragReposRef.current.startX) / getUiZoom()
      const next = Math.min(MAX_REPOS_WIDTH, Math.max(MIN_REPOS_WIDTH, dragReposRef.current.startW + delta))
      setReposWidth(next)
    }
    const onUp = (): void => {
      dragReposRef.current = null
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      setReposWidth((w) => {
        try { localStorage.setItem(REPOS_WIDTH_KEY, String(w)) } catch {}
        return w
      })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  const dragPanelRef = useRef<{ startX: number; startW: number } | null>(null)
  const startResizePanel = (e: React.MouseEvent): void => {
    e.preventDefault()
    dragPanelRef.current = { startX: e.clientX, startW: panelWidth }
    const onMove = (ev: MouseEvent): void => {
      if (!dragPanelRef.current) return
      const delta = (ev.clientX - dragPanelRef.current.startX) / getUiZoom()
      const next = Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, dragPanelRef.current.startW + delta))
      setPanelWidth(next)
    }
    const onUp = (): void => {
      dragPanelRef.current = null
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      setPanelWidth((w) => {
        try { localStorage.setItem(PANEL_WIDTH_KEY, String(w)) } catch {}
        return w
      })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  const openDiffFromSidebar = useCallback((file: string, scope: DiffScope): boolean => {
    if (!activeRepo || !file) return false
    reviewStore.selectChangesFileAndActivate(activeRepo, file, scope)
    return true
  }, [activeRepo])

  const changeLang = (next: Lang): void => {
    setLang(next)
    setLangState(next)
  }

  const handleRestartServer = async (): Promise<void> => {
    if (serverPhase !== 'idle') return
    setRepoError(null)
    setServerPhase('restarting')
    const res = await api.restartServer()
    if (!res.ok) {
      setServerPhase('idle')
      setRepoError(tError(res.error.code, res.error.message))
    }
  }

  const handleShutdownServer = async (): Promise<void> => {
    if (serverPhase !== 'idle') return
    const ok = await confirmAction({
      title: t('confirm.shutdownTitle'),
      description: t('confirm.shutdownDesc'),
      confirmLabel: t('app.shutdown'),
      cancelLabel: t('confirm.cancel'),
      danger: true,
    })
    if (!ok) return
    setRepoError(null)
    setServerPhase('stopped')
    const res = await api.shutdownServer()
    if (!res.ok) {
      setServerPhase('idle')
      setRepoError(tError(res.error.code, res.error.message))
      return
    }
    window.setTimeout(() => {
      try { window.close() } catch {}
    }, 180)
  }

  if (serverPhase === 'stopped') {
    return (
      <div className="gp-shell">
        <div className="gp-empty-stage">
          <div className="gp-empty-card">
            <img src="/icon.svg" alt="" width={28} height={28} />
            <div style={{ fontSize: 15.5, fontWeight: 600 }}>{t('app.stoppedTitle')}</div>
            <div style={{ fontSize: 12.5, color: 'var(--app-muted)', lineHeight: 1.6 }}>
              {t('app.stoppedDesc')}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="gp-shell">
      <header className="gp-topbar">
        <button
          type="button"
          className={`gp-btn${!reposCollapsed ? ' active-soft' : ''}`}
          onClick={toggleReposCollapsed}
          title={reposCollapsed ? t('app.reposExpand') : t('app.reposCollapse')}
        >
          {icon('list', 13)}
          <span>{t('app.repos')}</span>
          <span className="gp-badge-count">{totalRepos}</span>
        </button>

        {activeRepo ? (
          <div className="gp-context-pill">
            <div className="gp-current-repo" title={activeRepo}>
              {icon('folder', 13)}
              <span className="gp-current-name">{activeLabel}</span>
              <span className="gp-current-path">{activeRepo}</span>
            </div>
            <span className="gp-context-sep" aria-hidden="true" />
            <BranchChip cwd={activeRepo} api={api} />
          </div>
        ) : (
          <BranchChip cwd={activeRepo} api={api} />
        )}

        <span style={{ flex: 1 }} />

        <div className="gp-top-actions">
          <button
            type="button"
            className="gp-btn"
            onClick={() => setAiModalOpen(true)}
            title={t('app.aiModelsTitle')}
          >
            {icon('sparkles', 13)}
            <span>{t('app.aiModels')}</span>
            <span className="gp-badge-count">{snapshot.aiModels.length}</span>
          </button>

          <div className="gp-settings-wrap">
            <button
              type="button"
              className={`gp-btn${settingsOpen ? ' active-soft' : ''}`}
              onClick={() => setSettingsOpen((v) => !v)}
              title={t('app.settingsTitle')}
              aria-label={t('app.settingsTitle')}
              aria-expanded={settingsOpen}
            >
              {icon('sliders', 13)}
              <span>{t('app.settings')}</span>
            </button>

            {settingsOpen ? (
              <>
                <div className="gp-set-backdrop" onClick={() => setSettingsOpen(false)} />
                <div className="gp-settings-pop" role="menu" aria-label={t('app.settingsTitle')}>
                  <div className="gp-set-row">
                    <span className="gp-set-label">{t('app.theme')}</span>
                    <div className="gp-seg">
                      <button type="button" className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}>{t('theme.light')}</button>
                      <button type="button" className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}>{t('theme.dark')}</button>
                      <button type="button" className={theme === 'system' ? 'on' : ''} onClick={() => setTheme('system')}>{t('theme.system')}</button>
                    </div>
                  </div>
                  <div className="gp-set-row">
                    <span className="gp-set-label">{t('app.langLabel')}</span>
                    <div className="gp-seg">
                      <button type="button" className={lang === 'zh' ? 'on' : ''} onClick={() => changeLang('zh')}>中文</button>
                      <button type="button" className={lang === 'en' ? 'on' : ''} onClick={() => changeLang('en')}>EN</button>
                    </div>
                  </div>
                  <div className="gp-set-row">
                    <span className="gp-set-label">{t('app.zoomLabel')}</span>
                    <select
                      className="gp-select compact"
                      value={String(uiZoom)}
                      onChange={(e) => setUiZoom(normalizeUiZoom(Number(e.target.value)))}
                      aria-label={t('app.zoomLabel')}
                    >
                      {UI_ZOOM_OPTIONS.map((z) => (
                        <option key={z} value={String(z)}>{`${Math.round(z * 100)}%`}</option>
                      ))}
                    </select>
                  </div>
                  <div className="gp-set-divider" />
                  <button
                    type="button"
                    className="gp-set-action"
                    disabled={serverPhase !== 'idle'}
                    onClick={() => { setSettingsOpen(false); void handleRestartServer() }}
                  >
                    {serverPhase === 'restarting' ? <span className="dsh-gp-spinner" /> : icon('refresh', 13)}
                    <span>{serverPhase === 'restarting' ? t('app.restarting') : t('app.restart')}</span>
                  </button>
                  <button
                    type="button"
                    className="gp-set-action danger"
                    disabled={serverPhase !== 'idle'}
                    onClick={() => { setSettingsOpen(false); void handleShutdownServer() }}
                  >
                    {icon('power', 13)}
                    <span>{t('app.shutdown')}</span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {pathInputOpen ? (
        <div className="gp-path-prompt">
          <input
            className="gp-path-input"
            value={manualPath}
            placeholder={t('app.pathPlaceholder')}
            autoFocus
            onChange={(e) => setManualPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleOpenManual()
              if (e.key === 'Escape') setPathInputOpen(false)
            }}
          />
          <button type="button" className="gp-btn primary" onClick={() => void handleOpenManual()}>{t('app.addAndOpen')}</button>
          <button type="button" className="gp-btn" onClick={() => setPathInputOpen(false)}>{t('menu.cancel')}</button>
        </div>
      ) : null}

      {repoError ? (
        <div className="gp-error-banner">
          <span>{repoError}</span>
          <div className="gp-error-actions">
            <button type="button" className="gp-mini-btn" onClick={() => void handleRetry()}>{t('app.retry')}</button>
            <button type="button" className="gp-icon-btn" onClick={() => setRepoError(null)}>{icon('close', 12)}</button>
          </div>
        </div>
      ) : null}

      {loadingState ? (
        <div className="gp-empty-stage">
          <span className="dsh-gp-spinner lg" />
          <span>{t('loading')}</span>
        </div>
      ) : (
        <main className="gp-workspace">
          {!reposCollapsed ? (
            <>
              <aside className="gp-repos-col" style={{ width: reposWidth }}>
                <RepoSidebar
                  api={api}
                  entries={entries}
                  nestedRepos={nestedRepos}
                  nestedAliases={nestedAliases}
                  activeRepo={activeRepo}
                  picking={picking}
                  onSelectRepo={(p) => void handleSelectRepo(p)}
                  onPickRepo={() => void handlePickDirectory()}
                  onOpenManualInput={() => setPathInputOpen((v) => !v)}
                  onOpenScanModal={() => setScanModalOpen(true)}
                  onSnapshotChange={setSnapshot}
                  onNestedReposChange={setNestedRepos}
                />
              </aside>
              <div
                className="gp-splitter"
                onMouseDown={startResizeRepos}
                title={t('app.splitterReposTitle')}
              />
            </>
          ) : null}

          {!activeRepo ? (
            <div className="gp-empty-stage">
              <div className="gp-empty-card">
                <img src="/icon.svg" alt="" width={32} height={32} />
                <div style={{ fontSize: 15.5, fontWeight: 600 }}>{t('app.emptyTitle')}</div>
                <div style={{ fontSize: 12.5, color: 'var(--app-muted)', lineHeight: 1.6 }}>
                  {t('app.emptyDescPrefix')}<code>~/.git-panel/state.json</code>{t('app.emptyDescSuffix')}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button type="button" className="gp-btn primary" onClick={() => setScanModalOpen(true)}>
                    {icon('folder', 13)}
                    <span>{t('app.batchScanDir')}</span>
                  </button>
                  <button type="button" className="gp-btn" disabled={picking} onClick={() => void handlePickDirectory()}>
                    {picking ? <span className="dsh-gp-spinner" /> : icon('plus', 13)}
                    <span>{picking ? t('app.pickingDir') : t('app.addSingleRepo')}</span>
                  </button>
                  <button type="button" className="gp-btn" onClick={() => setPathInputOpen(true)}>
                    {icon('edit', 13)}
                    <span>{t('app.enterPath')}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <aside className="gp-left" style={{ width: panelWidth }}>
                <GitPanel
                  key={`${activeRepo}:${gitNonce}`}
                  path={activeRepo}
                  api={api}
                  sessionId={activeRepo}
                  onOpenDiff={openDiffFromSidebar}
                  onOpenAiSettings={() => setAiModalOpen(true)}
                />
              </aside>

              <div
                className="gp-splitter"
                onMouseDown={startResizePanel}
                title={t('app.splitterPanelTitle')}
              />

              <section className="gp-right">
                <ReviewView
                  key={`${activeRepo}:${gitNonce}`}
                  sessionId={activeRepo}
                  cwd={activeRepo}
                  api={api}
                />
              </section>
            </>
          )}
        </main>
      )}

      <RepoScanModal
        open={scanModalOpen}
        api={api}
        defaultDir={activeRepo}
        onClose={() => setScanModalOpen(false)}
        onImported={(next) => setSnapshot(next)}
      />

      <AiConfigModal
        open={aiModalOpen}
        api={api}
        initialModels={snapshot.aiModels}
        onClose={() => setAiModalOpen(false)}
        onSaved={(next) => setSnapshot(next)}
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        api={api}
        activeRepo={activeRepo}
        activeLabel={activeLabel}
        repoEntries={entries}
        nestedRepos={nestedRepos}
        nestedAliases={nestedAliases}
        theme={theme}
        onSetTheme={setTheme}
        lang={lang}
        onChangeLang={changeLang}
        onSelectRepo={(p) => void handleSelectRepo(p)}
        onAddRepo={() => void handlePickDirectory()}
        onOpenScan={() => setScanModalOpen(true)}
        onOpenAi={() => setAiModalOpen(true)}
        onRestart={() => void handleRestartServer()}
        onShutdown={() => void handleShutdownServer()}
        onAfterGit={refreshAfterGit}
      />
    </div>
  )
}
