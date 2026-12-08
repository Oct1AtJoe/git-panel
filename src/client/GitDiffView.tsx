/**
 * Git 变更对比视图：VS Code 风格的双栏 Diff + 合并冲突一键解决。
 *
 * 这是 `dsh-git-panel` 注册的第二个官方右侧栏标签类型（`kind: 'git-diff'`）的
 * 正文。它与官方文件预览各自独立：
 *
 * - 数据来源全部走本插件自己的宿主路由（HEAD 版本、工作区内容、变更清单），
 *   不依赖官方 Remote 服务的具体版本；
 * - 门禁由 `canOpen` 完成——只有「当前有 git 改动」的文件才会被这个类型接手，
 *   其余文件仍然走官方预览；视图内的「查看源码」按钮用显式 kind 打开官方文本
 *   预览，两条路互不干扰。
 *
 * @module dsh-git-panel/client/GitDiffView
 */

import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GitPanelApi } from './api.ts'
import { t, tError, useT } from './i18n.ts'
import { icon, type IconName } from './icons.tsx'
import { diffRows, diffStat, type DiffRow } from './diff.ts'
import { DEFAULT_DIFF_SCOPE, needsHead, needsIndex, resolveScopeSources, rightIsWorking } from './diff-scope.ts'
import { basenameOf, parseFileAddress } from './refs.ts'
import { STATUS_COLORS, statusLetter } from './git-status.ts'
import { buildDiffDisplay, DiffTable, DIFF_CONTEXT_LINES } from './review/DiffTable.tsx'

/** 折叠未改动区域时保留的上下文行数。 */
/** 折叠上下文行数（与共用表格同一常量，避免两处各写一个 3）。 */
const CONTEXT_LINES = DIFF_CONTEXT_LINES

/** 单个冲突块。 */
interface ConflictBlock {
  /** 起始行下标（0 基，指向 `<<<<<<<`）。 */
  start: number
  /** 分隔行下标（`=======`）。 */
  middle: number
  /** 结束行下标（`>>>>>>>`）。 */
  end: number
  /** 当前分支（ours）内容。 */
  ours: string
  /** 传入分支（theirs）内容。 */
  theirs: string
  /** 传入分支名。 */
  label: string
}

/** 视图模式。 */
type Mode = 'split' | 'unified' | 'conflict' | 'edit'

/**
 * 正文 props。
 *
 * 现在唯一入口是中间会话区的工作区变更视图，地址由 `resourceAddress` 直接给出；
 * `useTabInfo` / `sidebarRight` 已随右侧栏 `git-diff` 标签类型一起下线。
 */
export interface GitDiffViewProps {
  api?: GitPanelApi
  cwd?: string
  sessions?: unknown
  /** 工作区文件资源地址（`dsh-resource://file/session/<id>/<path>`）。 */
  resourceAddress?: string
}

/** 从会话快照读取 cwd。 */
function readCwd(_sessions: unknown, _sessionId: string): string {
  return ''
}

/** 解析工作区文本里的冲突块。 */
export function parseConflicts(text: string): { blocks: ConflictBlock[]; lines: string[] } {
  const lines = text.replace(/\r\n?/gu, '\n').split('\n')
  const blocks: ConflictBlock[] = []
  let start = -1
  let middle = -1
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.startsWith('<<<<<<<')) {
      start = index
      middle = -1
      continue
    }
    if (start !== -1 && middle === -1 && line.startsWith('=======')) {
      middle = index
      continue
    }
    if (start !== -1 && middle !== -1 && line.startsWith('>>>>>>>')) {
      blocks.push({
        start,
        middle,
        end: index,
        ours: lines.slice(start + 1, middle).join('\n'),
        theirs: lines.slice(middle + 1, index).join('\n'),
        label: line.slice(7).trim() || 'incoming',
      })
      start = -1
      middle = -1
    }
  }
  return { blocks, lines }
}

/** 用选定的一侧替换一个冲突块。 */
function applyResolution(text: string, block: ConflictBlock, choice: 'ours' | 'theirs' | 'both'): string {
  const { lines } = parseConflicts(text)
  const ours = block.ours === '' ? [] : block.ours.split('\n')
  const theirs = block.theirs === '' ? [] : block.theirs.split('\n')
  const replacement = choice === 'ours' ? ours : choice === 'theirs' ? theirs : [...ours, ...theirs]
  const next = [...lines.slice(0, block.start), ...replacement, ...lines.slice(block.end + 1)]
  return next.join('\n')
}

/** 展示项：真实行，或一段被折叠的未改动区域（实现在 review/DiffTable）。 */
type DisplayItem =
  | { kind: 'row'; row: DiffRow; key: string }
  | { kind: 'gap'; from: number; to: number; key: string }

/** 注入一次样式。 */
let styleReady = false
function ensureStyle(): void {
  if (styleReady || typeof document === 'undefined') return
  styleReady = true
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-git-panel-diff'
  tag.textContent = STYLE
  document.head.appendChild(tag)
}

/** 工具栏图标：统一的 15×15 线性图标。 */
/** 图标名映射：视图内的语义名 → 统一图标库的图标名。 */
const GLYPH_MAP: Record<string, IconName> = {
  file: 'file',
  split: 'split',
  unified: 'unified',
  edit: 'edit',
  conflict: 'conflict',
  wrap: 'wrap',
  fold: 'fold',
  code: 'code',
  stage: 'plus',
  save: 'save',
  check: 'check',
  both: 'both',
}

/** 渲染统一风格的图标（全部来自 icons.tsx，保证与面板同一套视觉语言）。 */
function glyph(kind: string): React.ReactElement {
  return icon(GLYPH_MAP[kind] ?? 'info', 15)
}

/** 一个图标开关按钮（选中态用品牌色底）。 */
function iconButton(
  id: string,
  label: string,
  active: boolean,
  onClick: () => void,
  kind: string,
  danger = false,
): React.ReactElement {
  return createElement('button', {
    type: 'button',
    'data-gd-btn': id,
    className: `dsh-gd-ico-btn${active ? ' on' : ''}${danger ? ' danger' : ''}`,
    title: label,
    'aria-label': label,
    'aria-pressed': active,
    onClick,
  }, glyph(kind))
}

/** Git 变更对比视图。 */
export function GitDiffView(props: GitDiffViewProps): React.ReactElement {
  useT() // 订阅语言切换：语言变化时重渲染，下面的 t() 输出对应语种
  ensureStyle()
  /** 唯一的地址来源：slot 注入的工作区文件资源地址。 */
  const address = typeof props.resourceAddress === 'string' ? props.resourceAddress : ''
  const parsed = useMemo(() => parseFileAddress(address), [address])
  const sessionId = parsed?.sessionId ?? ''
  const file = parsed?.path ?? ''
  /** diff 作用域：地址 `?stage=` 决定看 HEAD↔工作区 / HEAD↔暂存区 / 暂存区↔工作区。 */
  const scope = parsed?.scope ?? DEFAULT_DIFF_SCOPE
  const [api] = useState<GitPanelApi>(() => props.api ?? new GitPanelApi())
  const [cwd, setCwd] = useState<string>(() => props.cwd || readCwd(props.sessions, sessionId))

  const [head, setHead] = useState('')
  /** 暂存区（index）内容：`staged` / `unstaged` 作用域的左/右栏来源。 */
  const [index, setIndex] = useState('')
  const [working, setWorking] = useState('')
  const [baseline, setBaseline] = useState('')
  const [status, setStatus] = useState<string | undefined>(undefined)
  /** porcelain 原始两字符状态码（' M' / 'M ' / 'MM' …）：暂存判定必须看 X 位，不能看折叠后的字母。 */
  const [statusCode, setStatusCode] = useState<string | undefined>(undefined)
  /** `unstaged` 作用域下「暂存区里没有这个文件」（未跟踪 / 已暂存删除）。 */
  const [notInIndex, setNotInIndex] = useState(false)
  const [isNew, setIsNew] = useState(false)
  const [missing, setMissing] = useState(false)
  const [binary, setBinary] = useState(false)
  /** 宿主 git numstat 的增删行数：与右侧面板同源；null 表示取不到，回落本地 LCS 统计。 */
  const [hostStat, setHostStat] = useState<{ added: number; removed: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<Mode>('split')
  const [wrap, setWrap] = useState(true)
  const [collapse, setCollapse] = useState(true)
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set<number>())
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null)
  const [fontSize, setFontSize] = useState(12)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 取数序号：快速切换文件/作用域时，只允许最后一次结果落地。 */
  const loadSeq = useRef(0)
  /** 上一次有效的 cwd：sessions 快照瞬时缺失时不回退成空串，避免反复重载。 */
  const lastGoodCwdRef = useRef('')
  /** 最近一次成功加载的 key 与时间：短时同参重复触发直接跳过。 */
  const lastLoadRef = useRef<{ key: string; at: number }>({ key: '', at: 0 })

  useEffect(() => {
    if (props.cwd !== undefined && props.cwd !== '') {
      lastGoodCwdRef.current = props.cwd
      setCwd((prev) => (prev === props.cwd ? prev : props.cwd!))
      return undefined
    }
    return undefined
  }, [props.cwd, props.sessions, sessionId])

  /**
   * 按作用域拉取需要的数据。
   *
   * 只请求该作用域真正用得到的版本：`worktree` 要 HEAD + 工作区；`staged` 要
   * HEAD + 暂存区；`unstaged` 要暂存区 + 工作区（不碰 HEAD，省一次 git 进程）。
   */
  const load = useCallback(async (): Promise<void> => {
    if (cwd === '' || file === '') return
    // 同 file|scope|cwd 在 800ms 内重复触发时跳过，挡住 sessions 快照抖动引起的取数风暴。
    const dedupKey = `${file}|${scope}|${cwd}`
    if (lastLoadRef.current.key === dedupKey && Date.now() - lastLoadRef.current.at < 800) return
    const token = loadSeq.current + 1
    loadSeq.current = token
    setLoading(true)
    setError(null)
    try {
      const [headResult, indexResult, workResult, statusResult, statResult] = await Promise.all([
        needsHead(scope) ? api.showHead(cwd, file) : Promise.resolve(null),
        needsIndex(scope) ? api.showIndex(cwd, file) : Promise.resolve(null),
        rightIsWorking(scope) ? api.readFile(cwd, file) : Promise.resolve(null),
        api.fileStatus(cwd),
        api.diffStat(cwd, file, scope),
      ])
      // 快速切换作用域时旧请求可能后到：只让最后一次结果落地。
      if (token !== loadSeq.current) return
      const hostAdded = statResult.ok && statResult.value.ok ? statResult.value.added : null
      const hostRemoved = statResult.ok && statResult.value.ok ? statResult.value.removed : null
      // 值比较后再写：每次 load 都写入新对象会让子树每轮重渲染（表格重建、滚动复位 → 闪烁）。
      const nextHostStat = hostAdded !== null && hostAdded !== undefined && hostRemoved !== null && hostRemoved !== undefined
        ? { added: hostAdded, removed: hostRemoved }
        : null
      setHostStat((prev) => {
        if (prev === null || nextHostStat === null) return prev === nextHostStat ? prev : nextHostStat
        return prev.added === nextHostStat.added && prev.removed === nextHostStat.removed ? prev : nextHostStat
      })
      const headOk = headResult !== null && headResult.ok && headResult.value.ok
      setHead(headOk ? headResult.value.output : '')
      const indexOk = indexResult !== null && indexResult.ok && indexResult.value.ok
      const indexText = indexOk ? indexResult.value.output : ''
      setIndex(indexText)
      // `not-in-index` 是「暂存区里没有这个文件」，不是错误：按空内容参与对比。
      setNotInIndex(indexResult !== null && !indexOk)
      setIsNew(scope === 'unstaged' ? !indexOk : !headOk)
      if (workResult !== null) {
        if (workResult.ok && workResult.value.ok) {
          const value = workResult.value
          setWorking(value.text)
          setBaseline(value.text)
          setBinary(value.binary || indexText.includes('\u0000'))
          setMissing(value.missing === true)
        } else {
          setWorking('')
          setBaseline('')
          setError(workResult.ok ? tError(workResult.value.error?.code, workResult.value.error?.message ?? t('diff.loadFailed')) : tError(workResult.error.code, workResult.error.message))
        }
      } else {
        // 右栏不是工作区：没有「文件不存在」语义，只按 index 文本判断二进制。
        setBinary(indexText.includes('\u0000'))
        setMissing(false)
      }
      if (statusResult.ok) {
        const entry = statusResult.value.entries.find((candidate) => candidate.path === file)
        setStatus(entry === undefined ? undefined : statusLetter(entry.code))
        // 保留原始 code：'M '（已暂存）与 ' M'（未暂存）折叠后都是 'M'，
        // 只看字母会把两者判成同一件事。
        setStatusCode(entry?.code)
      } else {
        setStatus(undefined)
        setStatusCode(undefined)
      }
    } finally {
      if (token === loadSeq.current) {
        setLoading(false)
        lastLoadRef.current = { key: dedupKey, at: Date.now() }
      }
    }
  }, [api, cwd, file, scope])

  useEffect(() => {
    void load()
  }, [load])

  /** 当前作用域的左/右取数、可编辑性与暂存按钮语义。 */
  const sources = useMemo(
    () => resolveScopeSources({ scope, head, index, working, statusCode }),
    [scope, head, index, working, statusCode],
  )
  const rows = useMemo(() => diffRows(sources.left, sources.right), [sources])
  // 统计优先用宿主 git numstat（与右侧面板同源），取不到时回落本地 LCS 统计。
  const localStat = useMemo(() => diffStat(rows), [rows])
  const stat = hostStat ?? localStat
  // 冲突标记只可能出现在工作区内容里；`staged` 作用域的右栏是 index，不解析。
  const conflicts = useMemo(
    () => (sources.editable ? parseConflicts(sources.right).blocks : []),
    [sources],
  )
  const dirty = sources.editable && working !== baseline
  const display = useMemo(
    () => buildDiffDisplay(rows, expanded, !collapse),
    [rows, collapse, expanded],
  )

  // 有冲突时自动切到冲突面板。
  useEffect(() => {
    if (conflicts.length > 0) setMode('conflict')
  }, [conflicts.length])

  // 切到不可编辑的作用域（已暂存）时，编辑/冲突面板必须退回对比视图。
  useEffect(() => {
    if (!sources.editable && (mode === 'edit' || mode === 'conflict')) setMode('split')
  }, [sources.editable, mode])

  const save = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setNote(null)
    try {
      const result = await api.saveFile(cwd, file, working)
      if (result.ok && result.value.ok) {
        setBaseline(working)
        setNote({ text: t('diff.saved'), kind: 'ok' })
        window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
        await load()
      } else {
        setNote({ text: result.ok ? tError(result.value.error?.code, result.value.error?.message ?? t('diff.saveFailed')) : tError(result.error.code, result.error.message), kind: 'err' })
      }
    } finally {
      setBusy(false)
    }
  }, [api, busy, cwd, file, load, working])

  /**
   * 暂存 / 取消暂存：按钮语义随当前状态切换。
   *
   * 原先固定调 stageFile，已暂存的文件点它只会再 add 一次（无变化），
   * 用户看不到「取消暂存」。
   *
   * 判定必须看 porcelain 的 X 位（暂存区相对 HEAD），不能看折叠后的展示字母：
   * 'M ' 和 ' M' 都折叠成 'M'，用字母判定会把已暂存文件永远判成未暂存。
   */
  // 按钮语义由作用域决定：已暂存视图只能取消暂存，未暂存视图只能暂存；
  // 工作区总览才回落到 porcelain 的 X 位判定（'M ' 已暂存 / ' M' 仅工作区改动）。
  const toggle = sources.toggle
  const stage = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setNote(null)
    try {
      const result = toggle === 'unstage' ? await api.unstageFile(cwd, file) : await api.stageFile(cwd, file)
      if (result.ok && result.value.ok) {
        setNote({ text: t(toggle === 'unstage' ? 'diff.unstaged' : 'diff.staged'), kind: 'ok' })
        window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
        // 立刻按最新状态刷新按钮语义，不必等下一次轮询。
        await load()
      } else {
        setNote({
          text: result.ok
            ? tError(result.value.error?.code, result.value.error?.message ?? t(toggle === 'unstage' ? 'diff.unstageFailed' : 'diff.stageFailed'))
            : tError(result.error.code, result.error.message),
          kind: 'err',
        })
      }
    } finally {
      setBusy(false)
    }
  }, [api, busy, cwd, file, toggle, load])

  const color = status === undefined ? undefined : STATUS_COLORS[status]
  const name = basenameOf(file)

  return createElement('div', { className: 'dsh-gd' },
    createElement('div', { className: 'dsh-gd-head' },
      // ---- 左：身份区（文件名 / 状态 / 完整路径 / 增删统计）----
      createElement('div', { className: 'dsh-gd-id' },
        createElement('span', { className: 'dsh-gd-glyph', 'aria-hidden': 'true' }, glyph('file')),
        createElement('span', { className: 'dsh-gd-name', title: file }, name),
        status !== undefined && createElement('span', {
          className: 'dsh-gd-badge',
          style: { color, borderColor: `${color}66`, background: `${color}1f` },
          title: t('diff.gitStatus', { status: status }),
        }, status),
        // 作用域徽标：只在与默认总览不同的入口显示，说明当前比的是哪两份内容。
        scope !== DEFAULT_DIFF_SCOPE && createElement('span', {
          className: 'dsh-gd-tag',
          title: t(scope === 'staged' ? 'diff.scope.stagedHint' : 'diff.scope.unstagedHint'),
        }, t(scope === 'staged' ? 'diff.scope.staged' : 'diff.scope.unstaged')),
        isNew && createElement('span', {
          className: 'dsh-gd-tag',
          title: t(scope === 'unstaged' ? 'diff.notInIndexHint' : 'diff.notInHead'),
        }, t(scope === 'unstaged' ? 'diff.notInIndex' : 'diff.tagNew')),
        createElement('span', { className: 'dsh-gd-path', title: file }, file),
        createElement('span', { className: 'dsh-gd-stat' },
          createElement('span', { className: 'dsh-gd-add', title: t('diff.linesAdded', { count: String(stat.added) }) }, `+${stat.added}`),
          createElement('span', { className: 'dsh-gd-del', title: t('diff.linesRemoved', { count: String(stat.removed) }) }, `−${stat.removed}`),
        ),
      ),
      createElement('span', { className: 'dsh-gd-spacer' }),
      // ---- 右：控件区（视图 / 选项 / 动作）----
      createElement('div', { className: 'dsh-gd-tools' },
        createElement('div', { className: 'dsh-gd-seg', role: 'group', 'aria-label': t('diff.viewSwitch') },
          iconButton('dsh-gd-split', t('diff.split'), mode === 'split', () => setMode('split'), 'split'),
          iconButton('dsh-gd-unified', t('diff.unified'), mode === 'unified', () => setMode('unified'), 'unified'),
          // 已暂存视图的右栏是 index 内容，编辑并写回工作区语义错误，直接不提供。
          sources.editable && iconButton('dsh-gd-edit', t('diff.edit'), mode === 'edit', () => setMode('edit'), 'edit'),
          conflicts.length > 0 && iconButton(
            'dsh-gd-conflict',
            t('diff.resolveConflicts', { count: String(conflicts.length) }),
            mode === 'conflict',
            () => setMode('conflict'),
            'conflict',
            true,
          ),
        ),
        createElement('span', { className: 'dsh-gd-sep', 'aria-hidden': 'true' }),
        createElement('div', { className: 'dsh-gd-seg', role: 'group', 'aria-label': t('diff.displayOptions') },
          iconButton('dsh-gd-wrap', t('diff.wrap'), wrap, () => setWrap((value) => !value), 'wrap'),
          iconButton('dsh-gd-fold', t('diff.fold'), collapse, () => setCollapse((value) => !value), 'fold'),
        ),
        createElement('div', { className: 'dsh-gd-stepper', role: 'group', 'aria-label': t('diff.fontSizeGroup') },
          createElement('button', {
            type: 'button',
            className: 'dsh-gd-step',
            title: t('diff.fontSmaller'),
            'aria-label': t('diff.fontSmaller'),
            onClick: () => setFontSize((value) => Math.max(10, value - 1)),
          }, 'A−'),
          createElement('span', { className: 'dsh-gd-size', title: t('diff.fontCurrent', { size: String(fontSize) }) }, String(fontSize)),
          createElement('button', {
            type: 'button',
            className: 'dsh-gd-step',
            title: t('diff.fontLarger'),
            'aria-label': t('diff.fontLarger'),
            onClick: () => setFontSize((value) => Math.min(20, value + 1)),
          }, 'A+'),
        ),
        createElement('span', { className: 'dsh-gd-sep', 'aria-hidden': 'true' }),
        createElement('div', { className: 'dsh-gd-actions' },
          createElement('button', {
            type: 'button',
            className: 'dsh-gd-btn',
            title: toggle === 'unstage' ? t('diff.unstageFile') : t('diff.stageFile'),
            disabled: busy,
            onClick: () => void stage(),
          }, glyph(toggle === 'unstage' ? 'undo' : 'stage'), createElement('span', null, toggle === 'unstage' ? t('diff.unstage') : t('diff.stage'))),
          sources.editable && createElement('button', {
            type: 'button',
            'data-gd-btn': 'save',
            className: `dsh-gd-btn${dirty ? ' primary dirty' : ' synced'}`,
            title: dirty ? t('diff.saveToWorkspace') : t('diff.inSync'),
            disabled: busy || !dirty,
            onClick: () => void save(),
          }, glyph(dirty ? 'save' : 'check'), createElement('span', null, busy ? t('diff.processing') : dirty ? t('diff.save') : t('diff.synced'))),
        ),
      ),
    ),
    (note !== null || error !== null || binary || missing || isNew) && createElement('div', { className: 'dsh-gd-notes' },
      error !== null && createElement('span', { className: 'dsh-gd-note err' }, error),
      binary && createElement('span', { className: 'dsh-gd-note' }, t('diff.binary')),
      missing && createElement('span', { className: 'dsh-gd-note' }, t('diff.missing')),
      isNew && createElement('span', { className: 'dsh-gd-note' }, t('diff.newFile')),
      note !== null && createElement('span', { className: `dsh-gd-note ${note.kind}` }, note.text),
    ),
    createElement('div', { className: 'dsh-gd-body', ref: scrollRef },
      // 静默刷新：已有内容时即使正在加载也不遮住正文，避免周期性刷新时整块闪一下。
      loading && rows.length === 0
        ? createElement('div', { className: 'dsh-gd-empty' }, t('diff.loading'))
        : rows.length === 0
          ? createElement('div', { className: 'dsh-gd-empty' }, t('diff.emptyScope'))
          : mode === 'conflict'
          ? renderConflicts(conflicts, working, setWorking, setNote)
          : mode === 'edit'
            ? createElement('textarea', {
              className: 'dsh-gd-editor',
              style: { fontSize: `${fontSize}px`, whiteSpace: wrap ? 'pre-wrap' : 'pre' },
              spellCheck: false,
              value: working,
              onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setWorking(event.target.value),
            })
            : createElement('div', { className: 'dsh-gd-scroll' },
              createElement(DiffTable, {
                items: display as never,
                mode: mode === 'unified' ? 'unified' : 'split',
                onExpandGap: (from: number) => setExpanded((held) => new Set([...held, from])),
                gapLabel: (hidden: number) => t('diff.expandLines', { count: String(hidden) }),
                fontSize,
                wrap,
              }),
            ),
    ),
  )
}

/** 冲突面板：全景行号上下文合并视图（首屏即是靶心，未冲突区域智能折叠）。 */
function renderConflicts(
  conflicts: readonly ConflictBlock[],
  working: string,
  setWorking: (next: string) => void,
  setNote: (note: { text: string; kind: 'ok' | 'err' } | null) => void,
): React.ReactElement {
  if (conflicts.length === 0) {
    return createElement('div', { className: 'dsh-gd-empty ok' }, icon('check', 14), t('diff.allResolved'))
  }

  const lines = working.split('\n')
  const CONTEXT_AROUND = 8 // 冲突上下各保留 8 行紧邻完整上下文代码
  const elements: React.ReactElement[] = []
  let lineIdx = 0

  elements.push(
    createElement(
      'div',
      {
        className: 'dsh-gd-conflict-hint',
        key: 'hint',
        style: {
          padding: '8px 12px',
          background: 'rgba(210, 153, 34, 0.12)',
          borderBottom: '1px solid rgba(210, 153, 34, 0.25)',
          color: 'var(--fg)',
          fontSize: 12,
        },
      },
      icon('bulb', 14),
      t('diff.conflictHint'),
    ),
  )

  for (let cIdx = 0; cIdx < conflicts.length; cIdx += 1) {
    const block = conflicts[cIdx]

    // 1. 如果离上一个冲突块较远，折叠远处的无关代码
    const contextStart = Math.max(lineIdx, block.start - CONTEXT_AROUND)
    if (contextStart > lineIdx) {
      const skippedCount = contextStart - lineIdx
      const fromLine = lineIdx + 1
      const toLine = contextStart
      elements.push(
        createElement(
          'div',
          {
            className: 'dsh-gd-gap',
            key: `gap-before-${cIdx}`,
            style: {
              padding: '6px 12px',
              margin: '4px 0',
              background: 'rgba(128,128,128,0.08)',
              borderRadius: 4,
              fontSize: 11,
              color: 'var(--muted)',
              cursor: 'pointer',
              textAlign: 'center',
            },
            title: t('diff.viewHistory'),
            onClick: () => {
              const el = document.getElementById(`gap-body-${cIdx}`)
              if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none'
            },
          },
          icon('fold', 13),
          t('diff.foldedAbove', { from: String(fromLine), to: String(toLine), count: String(skippedCount) }),
        ),
        createElement(
          'div',
          {
            id: `gap-body-${cIdx}`,
            key: `gap-body-content-${cIdx}`,
            style: { display: 'none' },
          },
          lines.slice(lineIdx, contextStart).map((lText, i) => {
            const num = lineIdx + i + 1
            return createElement(
              'div',
              { className: 'dsh-gd-row normal', key: `line-${num}` },
              createElement('span', { className: 'dsh-gd-marker' }, ' '),
              createElement('span', { className: 'dsh-gd-num' }, String(num)),
              createElement('span', { className: 'dsh-gd-txt', style: { whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, monospace' } }, lText),
            )
          }),
        ),
      )
      lineIdx = contextStart
    }

    // 2. 渲染冲突上方的 8 行紧邻上下文代码
    while (lineIdx < block.start) {
      const num = lineIdx + 1
      const text = lines[lineIdx] ?? ''
      elements.push(
        createElement(
          'div',
          { className: 'dsh-gd-row normal', key: `line-${num}` },
          createElement('span', { className: 'dsh-gd-marker' }, ' '),
          createElement('span', { className: 'dsh-gd-num' }, String(num)),
          createElement('span', { className: 'dsh-gd-txt', style: { whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, monospace' } }, text),
        ),
      )
      lineIdx += 1
    }

    // 3. 渲染冲突核心卡片（首屏即是靶心！）
    elements.push(
      createElement(
        'div',
        {
          id: `conflict-block-${cIdx}`,
          className: 'dsh-gd-conflict-block',
          key: `conflict-${block.start}-${block.middle}`,
          style: {
            margin: '8px 0',
            border: '1px solid var(--danger, #ef4444)',
            borderRadius: 6,
            overflow: 'hidden',
            background: 'rgba(239, 68, 68, 0.04)',
          },
        },
        createElement(
          'div',
          {
            className: 'dsh-gd-conflict-head',
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              background: 'rgba(239, 68, 68, 0.12)',
              borderBottom: '1px solid rgba(239, 68, 68, 0.2)',
              fontSize: 11.5,
            },
          },
          createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, color: 'var(--danger, #ef4444)' } }, icon('conflict', 14), t('diff.conflictHeader', { index: String(cIdx + 1), total: String(conflicts.length), from: String(block.start + 1), to: String(block.end + 1) })),
          createElement('span', { className: 'dsh-gd-spacer', style: { flex: 1 } }),
          createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-gd-btn',
              style: { padding: '3px 8px', fontSize: 11, cursor: 'pointer', fontWeight: 600 },
              onClick: () => {
                setWorking(applyResolution(working, block, 'ours'))
                setNote({ text: t('diff.tookOurs', { line: String(block.start + 1) }), kind: 'ok' })
              },
            },
            icon('check', 13),
            t('diff.takeOurs'),
          ),
          createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-gd-btn',
              style: { padding: '3px 8px', fontSize: 11, cursor: 'pointer', fontWeight: 600 },
              onClick: () => {
                setWorking(applyResolution(working, block, 'theirs'))
                setNote({ text: t('diff.tookTheirs', { label: block.label }), kind: 'ok' })
              },
            },
            icon('check', 13),
            t('diff.takeTheirs', { label: block.label }),
          ),
          createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-gd-btn',
              style: { padding: '3px 8px', fontSize: 11, cursor: 'pointer' },
              onClick: () => {
                setWorking(applyResolution(working, block, 'both'))
                setNote({ text: t('diff.tookBoth'), kind: 'ok' })
              },
            },
            icon('both', 13),
            t('diff.takeBoth'),
          ),
        ),
        createElement(
          'div',
          { className: 'dsh-gd-conflict-panes', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, background: 'rgba(128,128,128,0.15)' } },
          createElement(
            'div',
            { style: { padding: '8px 10px', background: 'rgba(59, 130, 246, 0.08)' } },
            createElement('div', { style: { fontSize: 10.5, color: 'var(--accent, #3b82f6)', marginBottom: 4, fontWeight: 600 } }, t('diff.oursLabel')),
            createElement('pre', { style: { margin: 0, fontSize: 12, fontFamily: 'ui-monospace, monospace', whiteSpace: 'pre-wrap' } }, block.ours || t('diff.empty')),
          ),
          createElement(
            'div',
            { style: { padding: '8px 10px', background: 'rgba(34, 197, 94, 0.08)' } },
            createElement('div', { style: { fontSize: 10.5, color: 'var(--current, #22c55e)', marginBottom: 4, fontWeight: 600 } }, t('diff.theirsLabel', { label: block.label })),
            createElement('pre', { style: { margin: 0, fontSize: 12, fontFamily: 'ui-monospace, monospace', whiteSpace: 'pre-wrap' } }, block.theirs || t('diff.empty')),
          ),
        ),
      ),
    )

    lineIdx = block.end + 1

    // 4. 渲染冲突下方的 8 行紧邻上下文代码
    const contextEnd = Math.min(lines.length, lineIdx + CONTEXT_AROUND)
    while (lineIdx < contextEnd) {
      const num = lineIdx + 1
      const text = lines[lineIdx] ?? ''
      elements.push(
        createElement(
          'div',
          { className: 'dsh-gd-row normal', key: `line-${num}` },
          createElement('span', { className: 'dsh-gd-marker' }, ' '),
          createElement('span', { className: 'dsh-gd-num' }, String(num)),
          createElement('span', { className: 'dsh-gd-txt', style: { whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, monospace' } }, text),
        ),
      )
      lineIdx += 1
    }
  }

  // 5. 如果下方还有大量剩余代码，折叠剩余部分
  if (lineIdx < lines.length) {
    const remainingCount = lines.length - lineIdx
    const fromLine = lineIdx + 1
    const toLine = lines.length
    elements.push(
      createElement(
        'div',
        {
          className: 'dsh-gd-gap',
          key: 'gap-after-last',
          style: {
            padding: '6px 12px',
            margin: '4px 0',
            background: 'rgba(128,128,128,0.08)',
            borderRadius: 4,
            fontSize: 11,
            color: 'var(--muted)',
            cursor: 'pointer',
            textAlign: 'center',
          },
          title: t('diff.expandRest'),
          onClick: () => {
            const el = document.getElementById('gap-body-after-last')
            if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none'
          },
        },
        icon('fold', 13),
        t('diff.foldedBelow', { from: String(fromLine), to: String(toLine), count: String(remainingCount) }),
      ),
      createElement(
        'div',
        {
          id: 'gap-body-after-last',
          key: 'gap-body-content-after-last',
          style: { display: 'none' },
        },
        lines.slice(lineIdx).map((lText, i) => {
          const num = lineIdx + i + 1
          return createElement(
            'div',
            { className: 'dsh-gd-row normal', key: `line-${num}` },
            createElement('span', { className: 'dsh-gd-marker' }, ' '),
            createElement('span', { className: 'dsh-gd-num' }, String(num)),
            createElement('span', { className: 'dsh-gd-txt', style: { whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, monospace' } }, lText),
          )
        }),
      ),
    )
  }

  return createElement('div', { className: 'dsh-gd-conflicts-flow', style: { padding: '8px 12px', overflowY: 'auto' } }, elements)
}

/** 视图样式（跟随 DSH 的深浅色变量）。 */
const STYLE = `
.dsh-gd { --gd-bg:var(--dsw-alias-bg-base, #FFFFFF); --gd-fg:var(--dsw-alias-label-primary, #0F172A);
  --gd-muted:var(--dsw-alias-label-caption, #5B6574); --gd-border:var(--dsw-alias-border-l1, rgba(15,23,42,0.10));
  --gd-border-strong:var(--dsw-alias-border-l2, rgba(15,23,42,0.18));
  --gd-add:var(--dsw-alias-state-success-primary, #15803D); --gd-add-bg:color-mix(in srgb, var(--gd-add) 11%, transparent);
  --gd-del:var(--dsw-alias-state-error-primary, #DC2626); --gd-del-bg:color-mix(in srgb, var(--gd-del) 10%, transparent);
  display:flex; flex-direction:column; height:100%; min-height:0; color:var(--gd-fg); background:var(--gd-bg); contain:layout paint; }
[data-ds-dark-theme] .dsh-gd { --gd-bg:var(--dsw-alias-bg-base, #171C26); --gd-fg:var(--dsw-alias-label-primary, #EDF2F7);
  --gd-muted:var(--dsw-alias-label-caption, #8794A6); --gd-border:var(--dsw-alias-border-l1, rgba(226,232,240,0.09));
  --gd-border-strong:var(--dsw-alias-border-l2, rgba(226,232,240,0.17));
  --gd-add:#3FB950; --gd-add-bg:color-mix(in srgb, #3FB950 13%, transparent);
  --gd-del:#F85149; --gd-del-bg:color-mix(in srgb, #F85149 13%, transparent); }
.dsh-gd-head { display:flex; align-items:center; gap:8px; flex:0 0 auto; padding:6px 10px;
  border-bottom:1px solid var(--gd-border); background:var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.05));
  flex-wrap:wrap; row-gap:4px; min-height:38px; }
.dsh-gd-id { display:flex; align-items:center; gap:6px; min-width:0; flex:0 1 auto; }
.dsh-gd-glyph { display:inline-flex; color:var(--gd-muted); flex:0 0 auto; }
.dsh-gd-name { font-weight:600; font-size:12.5px; white-space:nowrap; }
.dsh-gd-path { font-size:11px; color:var(--gd-muted); font-family:var(--ds-font-family-code, ui-monospace, monospace);
  max-width:42ch; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; direction:rtl; text-align:left; }
.dsh-gd-path:hover { color:var(--gd-fg); }
.dsh-gd-badge { font-size:10px; font-weight:700; border:1px solid; border-radius:4px; padding:0 4px; line-height:15px; flex:0 0 auto; }
.dsh-gd-tag { font-size:10px; color:var(--gd-muted); border:1px solid var(--gd-border-strong); border-radius:4px;
  padding:0 5px; line-height:16px; flex:0 0 auto; }
.dsh-gd-stat { display:flex; align-items:center; gap:4px; flex:0 0 auto;
  font-family:var(--ds-font-family-code, ui-monospace, monospace); font-variant-numeric:tabular-nums; font-size:11px; font-weight:600; }
.dsh-gd-add, .dsh-gd-del { border-radius:4px; padding:0 5px; line-height:17px; }
.dsh-gd-add { color:var(--gd-add); background:var(--gd-add-bg); }
.dsh-gd-del { color:var(--gd-del); background:var(--gd-del-bg); }
.dsh-gd-spacer { flex:1 1 auto; }
.dsh-gd-tools { display:flex; align-items:center; gap:6px; flex:0 0 auto; }
.dsh-gd-seg { display:flex; align-items:center; gap:2px; padding:2px; border-radius:7px;
  background:var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.10)); border:1px solid var(--gd-border); }
.dsh-gd-ico-btn { width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center;
  border-radius:5px; border:1px solid transparent; background:transparent; color:var(--gd-muted); cursor:pointer; padding:0;
  transition:background .12s ease, color .12s ease; }
.dsh-gd-ico-btn:hover { color:var(--gd-fg); background:var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.14)); }
.dsh-gd-ico-btn.on { color:var(--dsw-alias-brand-primary, #2563EB);
  background:var(--dsw-alias-bg-base, #fff); border-color:var(--gd-border-strong);
  box-shadow:0 1px 2px rgba(0,0,0,0.08); }
.dsh-gd-ico-btn.danger { color:var(--gd-del); }
.dsh-gd-ico-btn.danger.on { color:#fff; background:var(--gd-del); border-color:transparent; }
.dsh-gd-stepper { display:flex; align-items:center; gap:1px; padding:2px; border-radius:7px;
  background:var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.10)); border:1px solid var(--gd-border); }
.dsh-gd-step { min-width:24px; height:24px; border:none; border-radius:5px; background:transparent;
  color:var(--gd-muted); cursor:pointer; font-size:11px; font-weight:600; padding:0 4px; }
.dsh-gd-step:hover { color:var(--gd-fg); background:var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.14)); }
.dsh-gd-size { min-width:20px; text-align:center; font-size:11px; color:var(--gd-muted);
  font-family:var(--ds-font-family-code, ui-monospace, monospace); font-variant-numeric:tabular-nums; }
.dsh-gd-actions { display:flex; align-items:center; gap:6px; }
.dsh-gd-sep { width:1px; height:16px; background:var(--gd-border); flex:0 0 auto; }
.dsh-gd-btn { display:inline-flex; align-items:center; gap:5px; height:26px; padding:0 9px; border-radius:6px;
  font-size:11.5px; font-weight:500; cursor:pointer; color:var(--gd-fg); background:var(--dsw-alias-bg-base, transparent);
  border:1px solid var(--gd-border-strong); white-space:nowrap; transition:background .12s ease, border-color .12s ease; }
.dsh-gd-btn .dsh-gd-ico { opacity:.88; }
.dsh-gd-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12)); }
.dsh-gd-btn:disabled { opacity:.48; cursor:default; }
.dsh-gd-btn.on { border-color:var(--dsw-alias-brand-primary, #2563EB); color:var(--dsw-alias-brand-primary, #2563EB); }
.dsh-gd-btn.primary { background:var(--dsw-alias-brand-primary, #2563EB); border-color:transparent; color:var(--app-on-accent, #fff); font-weight:600; }
.dsh-gd-btn.primary:hover:not(:disabled) { filter:brightness(1.08); }
.dsh-gd-btn.primary:disabled { opacity:.5; }
.dsh-gd-btn.synced { color:var(--gd-muted); border-color:var(--gd-border); background:transparent; }
.dsh-gd-btn.synced:disabled { opacity:1; }
.dsh-gd-btn.primary.dirty { box-shadow:0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary, #2563EB) 22%, transparent); }
.dsh-gd-btn.primary.dirty .dsh-gd-ico { animation:dshGdPulse 1.6s ease-in-out infinite; }
@keyframes dshGdPulse { 0%,100% { transform:translateY(0); opacity:.9; } 50% { transform:translateY(1.5px); opacity:1; } }
.dsh-gd-notes { display:flex; gap:6px; flex-wrap:wrap; padding:5px 10px; font-size:11px;
  border-bottom:1px solid var(--gd-border); background:var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.04)); }
.dsh-gd-note { color:var(--gd-muted); border:1px solid var(--gd-border); border-radius:999px; padding:1px 8px; line-height:16px; }
.dsh-gd-note.ok { color:var(--gd-add); border-color:color-mix(in srgb, var(--gd-add) 40%, transparent);
  background:color-mix(in srgb, var(--gd-add) 10%, transparent); }
.dsh-gd-note.err { color:var(--gd-del); border-color:color-mix(in srgb, var(--gd-del) 40%, transparent);
  background:color-mix(in srgb, var(--gd-del) 10%, transparent); }
.dsh-gd-body { flex:1 1 auto; min-height:0; display:flex; }
.dsh-gd-scroll { flex:1 1 auto; min-height:0; overflow:auto; scrollbar-gutter: stable; }
.dsh-gd-rows { min-width:100%; font-family:var(--ds-font-family-code, ui-monospace, monospace); line-height:1.6; }
.dsh-gd-row { display:flex; align-items:stretch; }
.dsh-gd-cell { flex:1 1 50%; min-width:0; display:flex; gap:8px; padding:0 6px 0 0; }
.dsh-gd-cell.left { border-right:1px solid var(--gd-border); }
.dsh-gd-num { flex:0 0 auto; width:3.4em; text-align:right; color:var(--gd-muted);
  background:color-mix(in srgb, var(--dsw-alias-bg-layer-2, transparent) 55%, transparent);
  border-right:1px solid var(--gd-border); user-select:none; padding:0 6px 0 4px;
  font-variant-numeric:tabular-nums; }
.dsh-gd-txt { flex:1 1 auto; min-width:0; white-space:pre; overflow:hidden; text-overflow:ellipsis; }
.dsh-gd-rows.wrap .dsh-gd-txt { white-space:pre-wrap; word-break:break-word; overflow:visible; }
.dsh-gd-row.ins .right, .dsh-gd-row.change .right { background:var(--gd-add-bg); }
.dsh-gd-row.del .left, .dsh-gd-row.change .left { background:var(--gd-del-bg); }
.dsh-gd-row.unified { display:flex; gap:8px; padding-right:8px; }
.dsh-gd-row.unified.ins { background:var(--gd-add-bg); }
.dsh-gd-row.unified.del { background:var(--gd-del-bg); }
.dsh-gd-row.unified.change { background:linear-gradient(90deg, var(--gd-del-bg) 0 50%, var(--gd-add-bg) 50% 100%); }
.dsh-gd-row.unified .dsh-gd-txt.after { border-left:1px dashed var(--gd-border); padding-left:8px; }
.dsh-gd-marker { flex:0 0 auto; width:1em; text-align:center; color:var(--gd-muted); }
.dsh-gd-gap { padding:2px 10px; font-size:11px; color:var(--gd-muted); cursor:pointer;
  background:var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.08)); border-top:1px solid var(--gd-border);
  border-bottom:1px solid var(--gd-border); }
.dsh-gd-gap:hover { color:var(--gd-fg); }
.dsh-gd-empty { padding:24px; text-align:center; color:var(--gd-muted); font-size:12px; }
.dsh-gd-empty.ok { color:var(--gd-add); }
.dsh-gd-editor { flex:1 1 auto; min-height:0; width:100%; border:none; outline:none; resize:none; padding:12px;
  background:transparent; color:var(--gd-fg); font-family:var(--ds-font-family-code, ui-monospace, monospace); line-height:1.6; }
.dsh-gd-conflicts { padding:10px; display:flex; flex-direction:column; gap:10px; width:100%; }
.dsh-gd-conflict-hint { font-size:11.5px; color:var(--gd-muted); }
.dsh-gd-conflict { border:1px solid var(--gd-border-strong); border-radius:8px; overflow:hidden; }
.dsh-gd-conflict-head { display:flex; align-items:center; gap:6px; padding:6px 10px; font-size:11.5px;
  background:var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.08)); border-bottom:1px solid var(--gd-border); }
.dsh-gd-conflict-panes { display:flex; align-items:stretch; }
.dsh-gd-conflict-pane { flex:1 1 50%; min-width:0; padding:8px 10px; }
.dsh-gd-conflict-pane.ours { border-right:1px solid var(--gd-border); background:var(--gd-del-bg); }
.dsh-gd-conflict-pane.theirs { background:var(--gd-add-bg); }
.dsh-gd-conflict-title { font-size:10.5px; font-weight:600; color:var(--gd-muted); margin-bottom:4px; }
.dsh-gd-conflict-pane pre { margin:0; font-family:var(--ds-font-family-code, ui-monospace, monospace); font-size:11.5px;
  white-space:pre-wrap; word-break:break-word; max-height:220px; overflow:auto; }
`
