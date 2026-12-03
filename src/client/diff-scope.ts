/**
 * diff 作用域的取数映射：中间区双栏对比到底取哪两份内容。
 *
 * git 有两个互相独立的差异方向，面板变更区的分组与它们一一对应：
 * - `staged`：HEAD ↔ 暂存区（`git diff --cached`），对应「已暂存的更改」；
 * - `unstaged`：暂存区 ↔ 工作区（`git diff`），对应「更改」；
 * - `worktree`：HEAD ↔ 工作区（`git diff HEAD`），审查 Tab 的工作区总览，
 *   也是历史默认行为（旧资源地址没有 `stage` query 时一律落到这里）。
 *
 * 抽成纯函数是为了在没有 React 的环境里自检：三种作用域的左/右取数、是否可编辑、
 * 暂存按钮语义都能被直接断言，而不必从组件里抠逻辑。
 *
 * @module dsh-git-panel/client/diff-scope
 */

import type { DiffScope } from '../core/types.ts'

export type { DiffScope }

/** 默认作用域：保持旧地址与旧入口（中间审查 Tab）的行为不变。 */
export const DEFAULT_DIFF_SCOPE: DiffScope = 'worktree'

/** 暂存动作语义。 */
export type StageAction = 'stage' | 'unstage'

/** 把地址 query 或宿主回传的原始值归一成合法作用域；未知值一律回落默认。 */
export function parseScope(raw: string | null | undefined): DiffScope {
  return raw === 'staged' || raw === 'unstaged' ? raw : DEFAULT_DIFF_SCOPE
}

/** 作用域 → 资源地址 query（默认作用域不拼 query，保证旧地址逐字节不变）。 */
export function scopeQuery(scope: DiffScope): string {
  return scope === DEFAULT_DIFF_SCOPE ? '' : `?stage=${scope}`
}

/** 该作用域是否需要暂存区内容。 */
export function needsIndex(scope: DiffScope): boolean {
  return scope !== 'worktree'
}

/** 该作用域是否需要 HEAD 内容。 */
export function needsHead(scope: DiffScope): boolean {
  return scope !== 'unstaged'
}

/** 该作用域右栏是否就是工作区（决定能否编辑保存、能否解析冲突标记）。 */
export function rightIsWorking(scope: DiffScope): boolean {
  return scope !== 'staged'
}

/** 作用域取数结果。 */
export interface ScopeSources {
  /** 左栏（旧版本）文本。 */
  left: string
  /** 右栏（新版本）文本。 */
  right: string
  /** 右栏是否可编辑并保存回工作区。 */
  editable: boolean
  /** 暂存按钮语义。 */
  toggle: StageAction
}

/**
 * 按作用域选出左右两份内容。
 *
 * `statusCode` 只在 `worktree` 作用域下参与判定：同一文件可能同时有暂存与未暂存
 * 改动（porcelain `MM`），折叠后的展示字母无法区分，必须看 X 位（暂存区相对 HEAD）。
 */
export function resolveScopeSources(input: {
  scope: DiffScope
  head: string
  index: string
  working: string
  statusCode?: string | undefined
}): ScopeSources {
  if (input.scope === 'staged') {
    return { left: input.head, right: input.index, editable: false, toggle: 'unstage' }
  }
  if (input.scope === 'unstaged') {
    return { left: input.index, right: input.working, editable: true, toggle: 'stage' }
  }
  const code = input.statusCode ?? ''
  const hasStaged = code !== '' && code[0] !== ' ' && code[0] !== '?'
  return { left: input.head, right: input.working, editable: true, toggle: hasStaged ? 'unstage' : 'stage' }
}
