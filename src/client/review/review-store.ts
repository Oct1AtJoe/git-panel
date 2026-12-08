/**
 * 提交审查状态管理：纯内存、按会话隔离（Session-scoped），不得跨会话保留，绝不持久化。
 * @module dsh-git-panel/client/review/review-store
 */

import { useSyncExternalStore } from 'react'
import { DEFAULT_DIFF_SCOPE, type DiffScope } from '../diff-scope.ts'
import { t } from '../i18n.ts'

export interface ReviewCommitTarget {
  sessionId: string
  cwd: string
  sha: string
  subject?: string
  author?: string
  date?: string
}

class ReviewStore {
  /** 纯内存存储：按会话隔离目标提交，不写入 localStorage/sessionStorage */
  private targetsBySession = new Map<string, ReviewCommitTarget>()
  /**
   * 按会话隔离的「工作区变更」选中项：文件（工作区相对路径）+ diff 作用域。
   * 与提交审查共用同一个中间 Tab：有提交目标时看提交，否则看工作区。
   */
  private changesBySession = new Map<string, { file: string; scope: DiffScope }>()
  /** 每次从左侧变更区点击打开的递增序号：用于触发工作区刷新与同文件二次点击重拉 Diff。 */
  private changesSeqBySession = new Map<string, number>()
  /** 只读源码预览目标（供全量文件树点击未改动文件时展示）。 */
  private previewBySession = new Map<string, string>()
  /** 按会话隔离的右侧图谱当前筛选分支（null / 缺省表示全部分支）。 */
  private graphBranchBySession = new Map<string, string | null>()
  /** 未保存编辑页拦截器：处于 dirty 时负责弹出确认框并接管后续动作。 */
  private previewLeaveGuardBySession = new Map<string, (proceed: () => void) => boolean>()
  private listeners = new Set<() => void>()

  getPreviewFile(sessionId?: string): string | null {
    if (!sessionId) return null
    return this.previewBySession.get(sessionId) ?? null
  }

  selectPreviewFile(sessionId: string | undefined, file: string): void {
    if (!sessionId || !file) return
    this.targetsBySession.delete(sessionId)
    this.changesBySession.delete(sessionId)
    this.previewBySession.set(sessionId, file)
    this.notify()
  }

  clearPreviewFile(sessionId?: string): void {
    if (!sessionId) return
    if (this.previewBySession.delete(sessionId)) this.notify()
  }

  getTarget(sessionId?: string): ReviewCommitTarget | null {
    if (!sessionId) return null
    return this.targetsBySession.get(sessionId) ?? null
  }

  setTarget(target: ReviewCommitTarget): void {
    if (!target.sessionId) return
    this.targetsBySession.set(target.sessionId, target)
    this.notify()
  }

  clearTarget(sessionId?: string): void {
    if (!sessionId) return
    if (this.targetsBySession.has(sessionId)) {
      this.targetsBySession.delete(sessionId)
      this.notify()
    }
  }

  /** 读取当前会话选中的工作区变更文件。 */
  getChangesFile(sessionId?: string): string | null {
    if (!sessionId) return null
    return this.changesBySession.get(sessionId)?.file ?? null
  }

  /** 判断当前是否处于工作区更改模式（包括已选文件或刚切入未选文件）。 */
  hasChangesMode(sessionId?: string): boolean {
    if (!sessionId) return false
    return this.changesBySession.has(sessionId)
  }

  /** 读取当前会话从左侧激活变更文件的序号。 */
  getChangesSeq(sessionId?: string): number {
    if (!sessionId) return 0
    return this.changesSeqBySession.get(sessionId) ?? 0
  }

  /** 读取当前会话选中文件的 diff 作用域（无选中时为默认作用域）。 */
  getChangesScope(sessionId?: string): DiffScope {
    if (!sessionId) return DEFAULT_DIFF_SCOPE
    return this.changesBySession.get(sessionId)?.scope ?? DEFAULT_DIFF_SCOPE
  }

  /**
   * 退出工作区变更视图，回到图谱。
   * @param sessionId - 会话 id。
   */
  clearChangesFile(sessionId?: string): void {
    if (!sessionId) return
    if (this.changesBySession.has(sessionId)) {
      this.changesBySession.delete(sessionId)
      this.notify()
    }
  }

  /** 设定当前会话选中的工作区变更文件与作用域（传 undefined 表示未选中）。 */
  setChangesFile(sessionId: string | undefined, file: string | undefined, scope: DiffScope = DEFAULT_DIFF_SCOPE): void {
    if (!sessionId) return
    const next = file === undefined || file === '' ? undefined : { file, scope }
    const held = this.changesBySession.get(sessionId)
    if (next === undefined) {
      if (held === undefined) return
      this.changesBySession.delete(sessionId)
    } else {
      if (held !== undefined && held.file === next.file && held.scope === next.scope) return
      this.changesBySession.set(sessionId, next)
    }
    this.notify()
  }

  /** 独立工作台快捷入口：直接进入工作区更改视图。 */
  openWorkspaceChanges(sessionId: string | undefined): void {
    if (!sessionId) return
    this.targetsBySession.delete(sessionId)
    this.previewBySession.delete(sessionId)
    this.changesBySession.set(sessionId, { file: '', scope: DEFAULT_DIFF_SCOPE })
    this.notify()
  }

  /** 读取当前会话在右侧图谱中的分支筛选（null 表示全部）。 */
  getGraphBranch(sessionId?: string): string | null {
    if (!sessionId) return null
    return this.graphBranchBySession.get(sessionId) ?? null
  }

  /** 更新当前会话的右侧图谱分支筛选（支持下拉/清除按钮双向同步）。 */
  setGraphBranch(sessionId: string | undefined, branch: string | null): void {
    if (!sessionId) return
    const next = branch && branch.trim() !== '' ? branch : null
    const held = this.graphBranchBySession.get(sessionId) ?? null
    if (held === next) return
    if (next === null) {
      this.graphBranchBySession.delete(sessionId)
    } else {
      this.graphBranchBySession.set(sessionId, next)
    }
    this.notify()
  }

  /** 注册当前会话编辑页未保存离开拦截器，返回取消注册函数。 */
  setPreviewLeaveGuard(
    sessionId: string | undefined,
    guard?: (proceed: () => void) => boolean,
  ): () => void {
    if (!sessionId || !guard) return () => {}
    this.previewLeaveGuardBySession.set(sessionId, guard)
    return () => {
      if (this.previewLeaveGuardBySession.get(sessionId) === guard) {
        this.previewLeaveGuardBySession.delete(sessionId)
      }
    }
  }

  /**
   * 点击分支行时直连右侧图谱：清掉提交 Diff / 工作区变更 / 预览页并按分支筛选。
   * 若编辑页正存在未保存修改，则拦截跳转并唤起确认框，由用户决定是否放弃后继续。
   */
  focusBranchInGraph(sessionId: string | undefined, branch: string): boolean {
    if (!sessionId || !branch) return false
    const apply = (): void => {
      this.targetsBySession.delete(sessionId)
      this.changesBySession.delete(sessionId)
      this.previewBySession.delete(sessionId)
      this.graphBranchBySession.set(sessionId, branch)
      this.notify()
      this.activateTab()
    }
    const guard = this.previewBySession.has(sessionId)
      ? this.previewLeaveGuardBySession.get(sessionId)
      : undefined
    if (guard && guard(apply)) {
      return false
    }
    apply()
    return true
  }

  /**
   * 点击 Git 面板「变更区」的文件：绑定工作区变更视图，并切到中间主区域本插件的 Tab。
   * 同时清掉提交审查目标，让这个 Tab 落到工作区分支。
   * @param sessionId - 会话 id。
   * @param file - 工作区相对路径。
   */
  selectChangesFileAndActivate(sessionId: string | undefined, file: string, scope: DiffScope = DEFAULT_DIFF_SCOPE): void {
    if (!sessionId || !file) return
    this.targetsBySession.delete(sessionId)
    this.previewBySession.delete(sessionId)
    this.changesBySession.set(sessionId, { file, scope })
    this.changesSeqBySession.set(sessionId, (this.changesSeqBySession.get(sessionId) ?? 0) + 1)
    this.notify()
    this.activateTab()
  }

  /** 点击提交时：将提交记录绑定至当前会话，并激活审查视图。 */
  selectCommitAndActivate(target: ReviewCommitTarget): void {
    this.previewBySession.delete(target.sessionId)
    this.setTarget(target)
    this.changesBySession.delete(target.sessionId)
    this.activateTab()
  }

  /** 兼容旧调用名，语义等同 {@link activateTab}。 */
  activateReviewTab(): void {
    this.activateTab()
  }

  /** 独立同屏工作台：左右两栏实时响应 reviewStore，无需模拟点击宿主 Tab。 */
  activateTab(): void {
    /* 同屏工作台无须模拟点击 */
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

export const reviewStore = new ReviewStore()

/** React Hook：响应式获取当前会话选中的工作区变更文件。 */
export function useChangesFile(sessionId?: string): string | null {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.getChangesFile(sessionId),
  )
}

/** React Hook：响应式判断当前是否激活工作区变更分支。 */
export function useHasChangesMode(sessionId?: string): boolean {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.hasChangesMode(sessionId),
  )
}

/** React Hook：响应式获取当前会话从左侧激活变更文件的序号。 */
export function useChangesSeq(sessionId?: string): number {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.getChangesSeq(sessionId),
  )
}

/** React Hook：响应式获取当前会话选中文件的 diff 作用域。 */
export function useChangesScope(sessionId?: string): DiffScope {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.getChangesScope(sessionId),
  )
}

/** React Hook：响应式获取当前指定会话的提交目标。 */
export function useReviewTarget(sessionId?: string): ReviewCommitTarget | null {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.getTarget(sessionId),
  )
}

/** React Hook：响应式获取当前只读预览文件。 */
export function usePreviewFile(sessionId?: string): string | null {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.getPreviewFile(sessionId),
  )
}

/** React Hook：响应式获取当前会话在右侧图谱中的分支筛选。 */
export function useGraphBranch(sessionId?: string): string | null {
  return useSyncExternalStore(
    (cb) => reviewStore.subscribe(cb),
    () => reviewStore.getGraphBranch(sessionId),
  )
}
