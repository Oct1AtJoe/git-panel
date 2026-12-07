/**
 * 仓库全量目录树（按层懒加载 + Git 状态字母徽章与目录圆点）。
 */
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import type { FileTreeEntry } from '../core/types.ts'
import type { GitPanelApi } from './api.ts'
import { STATUS_COLORS, statusLetter } from './git-status.ts'
import { useT } from './i18n.ts'
import { icon } from './icons.tsx'
import { FileTypeIcon } from './FileTypeIcon.tsx'

export interface FileTreeTabProps {
  cwd: string
  api: GitPanelApi
  changes: Array<{ code: string; file: string }>
  activeFile?: string | null
  onSelectFile: (filePath: string, changed: boolean) => void
}

export const FileTreeTab = memo(function FileTreeTab(props: FileTreeTabProps) {
  const { cwd, api, changes, activeFile, onSelectFile } = props
  const t = useT()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']))
  const [childrenByDir, setChildrenByDir] = useState<Record<string, FileTreeEntry[]>>({})
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set())
  const [filter, setFilter] = useState('')

  const statusMap = useMemo(() => {
    const fileLetters = new Map<string, string>()
    const dirtyDirs = new Set<string>()
    for (const item of changes) {
      const letter = statusLetter(item.code)
      fileLetters.set(item.file, letter)
      let idx = item.file.lastIndexOf('/')
      while (idx > 0) {
        dirtyDirs.add(item.file.slice(0, idx))
        idx = item.file.lastIndexOf('/', idx - 1)
      }
    }
    return { fileLetters, dirtyDirs }
  }, [changes])

  const loadDir = useCallback(async (dir: string) => {
    if (!cwd) return
    setLoadingDirs((prev) => new Set(prev).add(dir))
    const res = await api.listTree(cwd, dir)
    setLoadingDirs((prev) => {
      const next = new Set(prev)
      next.delete(dir)
      return next
    })
    if (res.ok) {
      setChildrenByDir((prev) => ({ ...prev, [dir]: res.value }))
    }
  }, [api, cwd])

  useEffect(() => {
    setChildrenByDir({})
    setExpanded(new Set(['']))
    if (cwd) void loadDir('')
  }, [cwd, loadDir])

  const toggleDir = useCallback((dirPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(dirPath)) {
        next.delete(dirPath)
      } else {
        next.add(dirPath)
        if (childrenByDir[dirPath] === undefined) {
          void loadDir(dirPath)
        }
      }
      return next
    })
  }, [childrenByDir, loadDir])

  const q = filter.trim().toLowerCase()

  const renderDir = (dirPath: string, depth: number): React.ReactNode => {
    const entries = childrenByDir[dirPath]
    if (!entries) {
      if (loadingDirs.has(dirPath)) {
        return (
          <div key={`loading-${dirPath}`} style={{ padding: `4px 10px 4px ${12 + depth * 14}px`, fontSize: 11.5, color: 'var(--muted)' }}>
            {t('loading')}
          </div>
        )
      }
      return null
    }
    return entries.map((entry) => {
      if (entry.kind === 'directory') {
        const isOpen = expanded.has(entry.path)
        const hasDirty = statusMap.dirtyDirs.has(entry.path)
        if (q && !entry.name.toLowerCase().includes(q) && !hasDirty && !isOpen) {
          return null
        }
        return (
          <div key={entry.path}>
            <div
              className="dsh-gp-ft-row"
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => toggleDir(entry.path)}
              title={entry.path}
            >
              <span className="dsh-gp-ft-chev">{icon(isOpen ? 'chevronDown' : 'chevronRight', 11)}</span>
              <span className="dsh-gp-ft-ico">
                <FileTypeIcon kind="folder" name={entry.name} open={isOpen} size={15} />
              </span>
              <span className="dsh-gp-ft-name" style={{ fontWeight: 500 }}>{entry.name}</span>
              {hasDirty ? <span className="dsh-gp-ft-dot" style={{ color: STATUS_COLORS['•'] }}>•</span> : null}
            </div>
            {isOpen ? renderDir(entry.path, depth + 1) : null}
          </div>
        )
      }

      if (q && !entry.path.toLowerCase().includes(q)) return null
      const letter = statusMap.fileLetters.get(entry.path)
      const color = letter ? STATUS_COLORS[letter] : undefined
      const isActive = activeFile === entry.path
      return (
        <div
          key={entry.path}
          className={`dsh-gp-ft-row${isActive ? ' active' : ''}`}
          style={{ paddingLeft: 25 + depth * 14 }}
          onClick={() => onSelectFile(entry.path, letter !== undefined)}
          title={entry.path}
        >
          <span className="dsh-gp-ft-ico">
            <FileTypeIcon kind="file" name={entry.name} size={15} />
          </span>
          <span className="dsh-gp-ft-name" style={color ? { color } : undefined}>{entry.name}</span>
          {letter ? <span className="dsh-gp-ft-badge" style={{ color }}>{letter}</span> : null}
        </div>
      )
    })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px' }}>
        <input
          className="dsh-gp-branch-search"
          style={{ width: '100%', margin: 0 }}
          value={filter}
          placeholder={t('files.filterPh')}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          type="button"
          className="dsh-gp-btn"
          title={t('files.refreshTitle')}
          onClick={() => {
            for (const dir of expanded) void loadDir(dir)
          }}
        >
          {icon('refresh', 12)}
        </button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', paddingBottom: 8 }}>
        {renderDir('', 0)}
      </div>
    </div>
  )
})
