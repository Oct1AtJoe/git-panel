/**
 * 全局命令面板（Ctrl/Cmd+K）：仓库切换、当前仓库分支操作、提交跳转、外观与系统动作。
 * 墨玉 Mono 风格；键盘上下选择、Enter 执行、Esc 关闭。
 * @module dsh-git-panel/client/CommandPalette
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BranchesView, GraphCommit, NestedRepo, RepoEntry } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { confirmAction } from './ConfirmDialog.tsx'
import { icon, type IconName } from './icons.tsx'
import { useT, type Lang } from './i18n.ts'
import { reviewStore } from './review/review-store.ts'
import { buildRepoTree, repoBasename, type RepoTreeNode } from './repo-tree.ts'

export type PaletteTheme = 'light' | 'dark' | 'system'

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  api: GitPanelApi
  activeRepo: string
  activeLabel: string
  repoEntries: RepoEntry[]
  nestedRepos: NestedRepo[]
  nestedAliases: Record<string, string>
  theme: PaletteTheme
  onSetTheme: (theme: PaletteTheme) => void
  lang: Lang
  onChangeLang: (lang: Lang) => void
  onSelectRepo: (path: string) => void
  onAddRepo: () => void
  onOpenScan: () => void
  onOpenAi: () => void
  onRestart: () => void
  onShutdown: () => void
  onAfterGit: () => void
}

interface Cmd {
  id: string
  group: string
  label: string
  hint?: string
  icon: IconName
  keepOpen?: boolean
  run: () => void | Promise<void>
}

const MAX_COMMITS = 50

export function CommandPalette(props: CommandPaletteProps): React.ReactElement | null {
  const {
    open, onClose, api, activeRepo, repoEntries, nestedRepos, nestedAliases, theme,
    onSetTheme, lang, onChangeLang, onSelectRepo, onAddRepo, onOpenScan,
    onOpenAi, onRestart, onShutdown, onAfterGit,
  } = props
  const t = useT()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [branches, setBranches] = useState<BranchesView | null>(null)
  const [commits, setCommits] = useState<GraphCommit[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    setBranches(null)
    setCommits([])
    window.setTimeout(() => inputRef.current?.focus(), 0)
    if (!activeRepo) return
    let cancelled = false
    void (async () => {
      const [b, g] = await Promise.all([api.branches(activeRepo), api.graph(activeRepo)])
      if (cancelled) return
      if (b.ok) setBranches(b.value)
      if (g.ok) setCommits(g.value.commits.slice(0, MAX_COMMITS))
    })()
    return () => {
      cancelled = true
    }
  }, [open, activeRepo, api])

  const repoTree = useMemo(
    () => buildRepoTree(repoEntries, nestedRepos, nestedAliases),
    [repoEntries, nestedRepos, nestedAliases],
  )
  const allRepoNodes = useMemo(() => {
    const out: RepoTreeNode[] = []
    const walk = (node: RepoTreeNode): void => {
      out.push(node)
      for (const child of node.children) walk(child)
    }
    for (const root of repoTree) walk(root)
    return out
  }, [repoTree])

  const commands = useMemo<Cmd[]>(() => {
    const list: Cmd[] = []
    const gRepo = t('cmd.group.repo')
    const gBranch = t('cmd.group.branch')
    const gCommit = t('cmd.group.commit')
    const gApp = t('cmd.group.app')

    // —— 仓库 ——
    for (const node of allRepoNodes) {
      if (node.path === activeRepo) continue
      const name = node.alias || repoBasename(node.path)
      const hint = node.explicit ? node.path : `${node.relativePath} · ${node.parentPath}`
      list.push({ id: `repo:${node.path}`, group: gRepo, label: `${t('cmd.switchTo')} · ${name}`, hint, icon: 'folder', run: () => onSelectRepo(node.path) })
    }
    list.push({ id: 'repo:add', group: gRepo, label: t('cmd.addRepo'), icon: 'plus', run: () => onAddRepo() })
    list.push({ id: 'repo:scan', group: gRepo, label: t('cmd.scanRepo'), icon: 'search', run: () => onOpenScan() })
    for (const node of repoTree) {
      if (!node.explicit) continue
      const name = node.alias || repoBasename(node.path)
      list.push({
        id: `pin:${node.path}`, group: gRepo, label: `${t('cmd.pinRepo')} · ${name}`, icon: 'pin',
        run: async () => { await api.updateRepo(node.path, { pinned: node.pinned !== true }); onAfterGit() },
      })
    }
    for (const node of repoTree) {
      if (!node.explicit) continue
      const name = node.alias || repoBasename(node.path)
      list.push({
        id: `remove:${node.path}`, group: gRepo, label: `${t('cmd.removeRepo')} · ${name}`, icon: 'trash',
        run: async () => {
          const ok = await confirmAction({
            title: t('confirm.removeRepoTitle'),
            description: node.children.length > 0 ? t('confirm.removeRepoWithChildrenDesc') : t('confirm.removeRepoDesc'),
            confirmLabel: t('confirm.ok'),
            cancelLabel: t('confirm.cancel'),
            danger: true,
          })
          if (!ok) return
          await api.removeRepo(node.path)
          onAfterGit()
        },
      })
    }

    // —— 当前仓库分支 ——
    if (activeRepo) {
      const local = branches?.local ?? []
      const current = branches?.current
      for (const b of local) {
        if (b.name === current) continue
        list.push({
          id: `checkout:${b.name}`, group: gBranch, label: `${t('cmd.checkout')} · ${b.name}`, icon: 'branch',
          run: async () => { await api.switchBranch(activeRepo, b.name); onAfterGit() },
        })
      }
      list.push({ id: 'git:pull', group: gBranch, label: t('cmd.pull'), icon: 'arrowDown', run: async () => { await api.pull(activeRepo); onAfterGit() } })
      list.push({ id: 'git:push', group: gBranch, label: t('cmd.push'), icon: 'arrowUp', run: async () => { await api.push(activeRepo); onAfterGit() } })
      list.push({ id: 'git:fetch', group: gBranch, label: t('cmd.fetch'), icon: 'fetch', run: async () => { await api.fetchAll(activeRepo); onAfterGit() } })
      for (const b of local) {
        if (b.name === current) continue
        list.push({
          id: `delbranch:${b.name}`, group: gBranch, label: `${t('cmd.deleteBranch')} · ${b.name}`, icon: 'trash',
          run: async () => {
            const ok = await confirmAction({
              title: t('confirm.deleteBranchTitle'),
              description: t('confirm.deleteBranchDesc'),
              confirmLabel: t('confirm.ok'),
              cancelLabel: t('confirm.cancel'),
              danger: true,
            })
            if (!ok) return
            await api.deleteBranch(activeRepo, b.name)
            onAfterGit()
          },
        })
      }

      // —— 提交：跳转打开详情 ——
      for (const c of commits) {
        list.push({
          id: `commit:${c.sha}`, group: gCommit, label: t('cmd.viewCommit') + ' · ' + c.subject,
          hint: c.sha.slice(0, 7), icon: 'file',
          run: () => reviewStore.selectCommitAndActivate({
            sessionId: activeRepo, cwd: activeRepo, sha: c.sha, subject: c.subject, author: c.author, date: c.date,
          }),
        })
      }
    }

    // —— 外观与系统 ——
    list.push({ id: 'app:theme-light', group: gApp, label: t('cmd.themeLight'), icon: 'sun', keepOpen: true, run: () => onSetTheme('light') })
    list.push({ id: 'app:theme-dark', group: gApp, label: t('cmd.themeDark'), icon: 'moon', keepOpen: true, run: () => onSetTheme('dark') })
    list.push({ id: 'app:theme-system', group: gApp, label: t('cmd.themeSystem'), icon: 'sliders', keepOpen: true, run: () => onSetTheme('system') })
    list.push({ id: 'app:lang-zh', group: gApp, label: t('cmd.langZh'), icon: 'info', keepOpen: true, run: () => onChangeLang('zh') })
    list.push({ id: 'app:lang-en', group: gApp, label: t('cmd.langEn'), icon: 'info', keepOpen: true, run: () => onChangeLang('en') })
    list.push({ id: 'app:ai', group: gApp, label: t('cmd.aiConfig'), icon: 'sparkles', run: () => onOpenAi() })
    list.push({ id: 'app:restart', group: gApp, label: t('cmd.restart'), icon: 'refresh', run: () => onRestart() })
    list.push({ id: 'app:shutdown', group: gApp, label: t('cmd.shutdown'), icon: 'power', run: () => onShutdown() })
    return list
  }, [t, repoTree, allRepoNodes, activeRepo, branches, commits, api, onSelectRepo, onAddRepo, onOpenScan, onAfterGit, onSetTheme, onChangeLang, onOpenAi, onRestart, onShutdown])

  const items = useMemo<Cmd[]>(() => {
    const q = query.trim().toLowerCase()
    if (q === '') return commands
    return commands.filter((c) => c.label.toLowerCase().includes(q) || (c.hint ? c.hint.toLowerCase().includes(q) : false))
  }, [commands, query])

  const activeIdx = items.length === 0 ? -1 : Math.min(active, items.length - 1)

  useEffect(() => {
    if (activeIdx < 0) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  const execute = (item: Cmd | undefined): void => {
    if (!item) return
    void Promise.resolve(item.run()).finally(() => {
      if (item.keepOpen !== true) onClose()
    })
  }

  if (!open) return null

  let lastGroup = ''
  return (
    <div className="gp-cmd-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="gp-cmd" role="dialog" aria-modal="true" aria-label={t('cmd.title')}>
        <div className="gp-cmd-search">
          {icon('search', 15)}
          <input
            ref={inputRef}
            value={query}
            placeholder={t('cmd.placeholder')}
            onChange={(event) => { setQuery(event.target.value); setActive(0) }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') { event.preventDefault(); setActive((i) => Math.min((items.length - 1), (activeIdx < 0 ? 0 : i + 1))) }
              else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => Math.max(0, (activeIdx < 0 ? 0 : i - 1))) }
              else if (event.key === 'Enter') { event.preventDefault(); execute(items[activeIdx]) }
              else if (event.key === 'Escape') { event.preventDefault(); onClose() }
            }}
          />
        </div>
        <div className="gp-cmd-list" ref={listRef}>
          {items.length === 0 ? (
            <div className="gp-cmd-empty">{t('cmd.empty')}</div>
          ) : (
            items.map((item, idx) => {
              const header = item.group !== lastGroup ? item.group : null
              lastGroup = item.group
              return (
                <div key={item.id}>
                  {header ? <div className="gp-cmd-group">{header}</div> : null}
                  <div
                    className={`gp-cmd-item${idx === activeIdx ? ' active' : ''}`}
                    data-idx={idx}
                    onMouseMove={() => setActive(idx)}
                    onClick={() => execute(item)}
                  >
                    <span className="cmd-ico">{icon(item.icon, 14)}</span>
                    <span className="cmd-label">{item.label}</span>
                    {item.hint ? <span className="cmd-hint">{item.hint}</span> : null}
                  </div>
                </div>
              )
            })
          )}
        </div>
        <div className="gp-cmd-foot">{t('cmd.hint')}</div>
      </div>
    </div>
  )
}
