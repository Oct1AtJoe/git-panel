/**
 * 顶部工作台分支选择器 chip：显示当前分支，点击下拉切换本地分支。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BranchesView } from '../core/types.ts'
import { GitPanelApi } from './api.ts'
import { icon } from './icons.tsx'
import { tError, useT } from './i18n.ts'
import { getUiZoom } from './ui-zoom.ts'

const CHIP_STYLE = `
.dsh-gpc-host {
  display: inline-flex;
  flex: none;
  align-items: center;
}
.dsh-gpc {
  --gpc-fg: var(--dsw-alias-label-primary, #0F172A);
  --gpc-border: var(--dsw-alias-border-l2, rgba(15,23,42,0.16));
  --gpc-hover: var(--dsw-alias-interactive-bg-hover, rgba(15,23,42,0.05));
  --gpc-bg: var(--dsw-alias-bg-layer-2, #F8FAFC);
  --gpc-muted: var(--dsw-alias-label-caption, #5B6574);
  --gpc-accent: var(--dsw-alias-brand-primary, #2563EB);
  --gpc-danger: var(--dsw-alias-state-error-primary, #DC2626);
  --gpc-pop-bg: var(--dsw-specific-menu, #FFFFFF);
  position: relative;
  display: flex;
  width: auto;
  margin: 0;
}
[data-ds-dark-theme] .dsh-gpc {
  --gpc-fg: var(--dsw-alias-label-primary, #EDF2F7);
  --gpc-border: var(--dsw-alias-border-l2, rgba(226,232,240,0.16));
  --gpc-hover: var(--dsw-alias-interactive-bg-hover, rgba(226,232,240,0.07));
  --gpc-bg: var(--dsw-alias-bg-layer-2, #131720);
  --gpc-muted: var(--dsw-alias-label-caption, #8794A6);
  --gpc-accent: var(--dsw-alias-brand-primary, #58A6FF);
  --gpc-danger: var(--dsw-alias-state-error-primary, #F85149);
  --gpc-pop-bg: var(--dsw-specific-menu, #1C222E);
}
.dsh-gpc-anchor { position: relative; display: inline-flex; }
.dsh-gpc-chip {
  display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 220px;
  height: 24px; padding: 0 7px; border: none; border-radius: 6px;
  background: transparent; color: var(--gpc-fg); font-size: 12px; line-height: 20px; font-weight: 500;
  font-family: inherit; white-space: nowrap; cursor: pointer; transition: background 0.12s ease, color 0.12s ease;
}
.dsh-gpc-chip:not(:disabled):hover, .dsh-gpc-chip[aria-expanded='true'] { background: var(--gpc-hover); }
.dsh-gpc-chip:disabled { cursor: default; opacity: 0.6; }
.dsh-gpc-chip .icon { flex: none; color: var(--gpc-accent); }
.dsh-gpc-chip .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-gpc-chip .chevron { flex: none; color: var(--gpc-muted); }
.dsh-gpc-spin {
  width: 12px; height: 12px; flex: none; border-radius: 50%;
  border: 2px solid color-mix(in srgb, var(--gpc-muted) 25%, transparent);
  border-top-color: var(--gpc-accent); animation: dsh-gpc-spin 0.75s linear infinite; box-sizing: border-box;
}
@keyframes dsh-gpc-spin { to { transform: rotate(360deg); } }
.dsh-gpc-backdrop { position: fixed; inset: 0; z-index: 950; }
.dsh-gpc-pop {
  position: absolute; left: 0; z-index: 951; min-width: 230px; max-width: 340px;
  overflow-y: auto; padding: 4px; background-color: var(--gpc-pop-bg);
  border: 1px solid var(--gpc-border); border-radius: 8px;
  box-shadow: var(--dsw-elevation-panel, 0 10px 28px rgba(0,0,0,0.22)); font-size: 12px; color: var(--gpc-fg);
}
.dsh-gpc-pop .head { padding: 5px 8px 6px; font-size: 11px; font-weight: 600; color: var(--gpc-muted); border-bottom: 1px solid var(--dsw-alias-border-l1, var(--gpc-border)); margin-bottom: 3px; }
.dsh-gpc-row { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 5px; cursor: pointer; transition: background 0.1s ease; }
.dsh-gpc-row:hover { background: var(--gpc-hover); }
.dsh-gpc-row.current { font-weight: 600; color: var(--gpc-accent); background: color-mix(in srgb, var(--gpc-accent) 9%, transparent); }
.dsh-gpc-row .check { width: 12px; display: inline-flex; flex: none; }
.dsh-gpc-row .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-gpc-err { padding: 6px 8px; font-size: 11px; color: var(--gpc-danger); }
.dsh-gpc-empty { padding: 8px; font-size: 11px; color: var(--gpc-muted); }
`

let chipStyleInjected = false
function ensureChipStyle(): void {
  if (chipStyleInjected || typeof document === 'undefined') return
  chipStyleInjected = true
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-git-panel-chip-css'
  tag.textContent = CHIP_STYLE
  document.head.appendChild(tag)
}

export interface BranchChipProps {
  cwd?: string
  api?: GitPanelApi
}

export function BranchChip(props: BranchChipProps): React.ReactElement | null {
  const cwd = props.cwd ?? ''
  const t = useT()
  const [api] = useState(() => props.api ?? new GitPanelApi())
  const [current, setCurrent] = useState<string | null>(null)
  const [view, setView] = useState<BranchesView | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const fetchSeq = useRef(0)
  const [openUp, setOpenUp] = useState(false)
  const chipRef = useRef<HTMLButtonElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)

  const updateDirection = useCallback(() => {
    const chip = chipRef.current
    if (chip === null) return
    const z = getUiZoom()
    const chipRect = chip.getBoundingClientRect()
    const spaceBelow = window.innerHeight - chipRect.bottom
    const spaceAbove = chipRect.top
    const height = popRef.current?.getBoundingClientRect().height ?? 240 * z
    const opensUp = spaceBelow < height + 10 * z
    setOpenUp(opensUp)
    const pop = popRef.current
    if (pop === null) return
    const max = opensUp ? Math.max(160, (spaceAbove - 12) / z) : Math.max(120, (spaceBelow - 12) / z)
    pop.style.maxHeight = `${Math.min(max, 340)}px`
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updateDirection()
    window.addEventListener('resize', updateDirection)
    return () => window.removeEventListener('resize', updateDirection)
  }, [open, view, error, loading, updateDirection])

  ensureChipStyle()

  const refetchCurrent = useCallback(async () => {
    if (!cwd) {
      setCurrent(null)
      return
    }
    const seq = ++fetchSeq.current
    const result = await api.current(cwd)
    if (seq !== fetchSeq.current) return
    if (result.ok) {
      setCurrent(result.value.current || null)
      setError(null)
    } else {
      setCurrent(null)
      setError(tError(result.error.code, result.error.message))
    }
  }, [cwd, api])

  useEffect(() => {
    void refetchCurrent()
  }, [refetchCurrent])

  useEffect(() => {
    const onSwitched = () => void refetchCurrent()
    window.addEventListener('dsh-git-panel:switched', onSwitched)
    return () => window.removeEventListener('dsh-git-panel:switched', onSwitched)
  }, [refetchCurrent])

  const refetchList = useCallback(async () => {
    if (!cwd) {
      setView(null)
      return
    }
    const seq = ++fetchSeq.current
    setLoading(true)
    const result = await api.branches(cwd)
    if (seq !== fetchSeq.current) return
    setLoading(false)
    if (result.ok) {
      setView(result.value)
      setError(null)
    } else {
      setError(tError(result.error.code, result.error.message))
    }
  }, [cwd, api])

  useEffect(() => {
    if (!open) return
    void refetchList()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, refetchList])

  if (current === null && !loading) return null

  const switchTo = async (branch: string): Promise<void> => {
    if (busy || branch === current) {
      setOpen(false)
      return
    }
    setBusy(true)
    setError(null)
    const result = await api.switchBranch(cwd, branch)
    setBusy(false)
    if (result.ok) {
      setOpen(false)
      await refetchCurrent()
      window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    } else {
      setError(tError(result.error.code, result.error.message))
    }
  }

  return (
    <div className="dsh-gpc-host">
      <div className="dsh-gpc">
        <div className="dsh-gpc-anchor">
          <button ref={chipRef} type="button" className="dsh-gpc-chip" title={t('chip.title')}
            aria-haspopup="listbox" aria-expanded={open} disabled={loading}
            onClick={() => {
              if (loading) return
              setOpen((v) => !v)
            }}>
            <span className="icon">{icon('branch', 13)}</span>
            <span className="label">{current}</span>
            {loading ? <span className="dsh-gpc-spin" aria-label={t('aria.loading')} /> : <span className="chevron">{icon('chevronDown', 12)}</span>}
          </button>

          {open ? (
            <>
              <div className="dsh-gpc-backdrop" onClick={() => setOpen(false)} />
              <div ref={popRef} className="dsh-gpc-pop" role="listbox"
                style={openUp ? { bottom: 'calc(100% + 6px)', top: 'auto' } : { top: 'calc(100% + 6px)', bottom: 'auto' }}>
                <div className="head">{t('chip.head')}</div>
                {error && view === null ? <div className="dsh-gpc-err">{error}</div> : null}
                {loading && view === null ? <div className="dsh-gpc-empty">{t('loading')}</div> : null}
                {!loading && error && view !== null ? <div className="dsh-gpc-err">{error}</div> : null}
                {!loading && !error && view !== null && view.local.length === 0 ? <div className="dsh-gpc-empty">{t('empty.local')}</div> : null}
                {view?.local.map((branch) => (
                  <div key={branch.name} role="option" aria-selected={branch.name === current}
                    className={`dsh-gpc-row${branch.name === current ? ' current' : ''}`}
                    onClick={() => void switchTo(branch.name)}>
                    <span className="check">{branch.name === current ? icon('check', 12) : null}</span>
                    <span className="name">{branch.name}</span>
                    {branch.ahead || branch.behind ? (
                      <span style={{ color: 'var(--gpc-muted)', fontSize: 11 }}>
                        {branch.ahead ? <>{icon('arrowUp', 11)}{branch.ahead}</> : null}{branch.behind ? <>{icon('arrowDown', 11)}{branch.behind}</> : null}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
