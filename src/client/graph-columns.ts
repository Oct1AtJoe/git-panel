/**
 * 提交图谱 5 列（线图 / 提交 / 分支 / 提交人 / 日期）固定总宽布局与偏好持久化。
 *
 * 所有 5 列始终同时装入容器净宽 `usableWidth` 内（总宽度严格等于 `usableWidth`，
 * 无横向溢出，窄栏下亦不隐藏「提交人」）；拖动内部分隔线时采用邻列优先让宽并向
 * 同侧顺延触底止步，同时按比例 `ratios` 分 `compact` / `wide` 持久化记忆。
 *
 * @module dsh-git-panel/client/graph-columns
 */

export type GraphColId = 'lanes' | 'commit' | 'branch' | 'author' | 'date'
export type GraphLayoutMode = 'compact' | 'wide'

export const DEFAULT_GRAPH_COL_ORDER: readonly GraphColId[] = ['lanes', 'commit', 'branch', 'author', 'date']

export const GRAPH_COL_MIN: Record<GraphColId, number> = {
  lanes: 40,
  commit: 64,
  branch: 48,
  author: 44,
  date: 56,
}

export interface GraphColPrefs {
  order: GraphColId[]
  /** 用户拖拽调整后记住的 5 列占比（和为 1）；null 表示尚未手调，按当前内容自适应分配。 */
  ratios: Record<GraphColId, number> | null
}

export interface ResolvedGraphCol {
  id: GraphColId
  x: number
  width: number
  minWidth: number
}

const STORAGE_PREFIX = 'dsh-gp.graphCols.'

function isGraphColId(v: unknown): v is GraphColId {
  return v === 'lanes' || v === 'commit' || v === 'branch' || v === 'author' || v === 'date'
}

export function normalizeGraphColOrder(raw: unknown): GraphColId[] {
  const out: GraphColId[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isGraphColId(item) && !out.includes(item)) out.push(item)
    }
  }
  for (const def of DEFAULT_GRAPH_COL_ORDER) {
    if (!out.includes(def)) out.push(def)
  }
  return out
}

export function normalizeRatios(raw: unknown): Record<GraphColId, number> | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const out = {} as Record<GraphColId, number>
  let sum = 0
  for (const id of DEFAULT_GRAPH_COL_ORDER) {
    const val = Number(obj[id])
    if (!Number.isFinite(val) || val <= 0) return null
    out[id] = val
    sum += val
  }
  if (sum <= 0) return null
  for (const id of DEFAULT_GRAPH_COL_ORDER) out[id] = out[id] / sum
  return out
}

export function readGraphColPrefs(mode: GraphLayoutMode): GraphColPrefs {
  const fallback: GraphColPrefs = { order: [...DEFAULT_GRAPH_COL_ORDER], ratios: null }
  try {
    const text = localStorage.getItem(`${STORAGE_PREFIX}${mode}`)
    if (!text) return fallback
    const parsed = JSON.parse(text) as { order?: unknown; ratios?: unknown } | null
    if (!parsed || typeof parsed !== 'object') return fallback
    return {
      order: normalizeGraphColOrder(parsed.order),
      ratios: normalizeRatios(parsed.ratios),
    }
  } catch {
    return fallback
  }
}

export function saveGraphColPrefs(mode: GraphLayoutMode, prefs: GraphColPrefs): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${mode}`, JSON.stringify(prefs))
  } catch {}
}

export function resetGraphColPrefs(mode: GraphLayoutMode): GraphColPrefs {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${mode}`)
  } catch {}
  return { order: [...DEFAULT_GRAPH_COL_ORDER], ratios: null }
}

/** 拖拽调换列顺序：insertAfter 控制放到目标列左侧或右侧。 */
export function reorderGraphCols(
  order: readonly GraphColId[],
  fromId: GraphColId,
  toId: GraphColId,
  insertAfter: boolean,
): GraphColId[] {
  if (fromId === toId) return [...order]
  const next = order.filter((id) => id !== fromId)
  const targetIdx = next.indexOf(toId)
  if (targetIdx < 0) return [...order]
  next.splice(insertAfter ? targetIdx + 1 : targetIdx, 0, fromId)
  return next
}

/** 计算当前总宽下每列有效最小底线（极窄容器若低于名义底线之和则等比压缩底线）。 */
export function effectiveMinWidths(order: readonly GraphColId[], totalWidth: number): number[] {
  const rawMins = order.map((id) => GRAPH_COL_MIN[id])
  const minSum = rawMins.reduce((a, b) => a + b, 0)
  if (minSum <= totalWidth) return rawMins
  const scale = totalWidth / minSum
  const scaled = rawMins.map((m) => Math.max(20, Math.floor(m * scale)))
  let diff = scaled.reduce((a, b) => a + b, 0) - totalWidth
  for (let i = 0; i < scaled.length && diff > 0; i += 1) {
    const cut = Math.min(diff, Math.max(0, scaled[i]! - 12))
    scaled[i] = scaled[i]! - cut
    diff -= cut
  }
  return scaled
}

/**
 * 给定各列期望浮点数宽与有效下限，用最大余数法精准对齐整数和 === totalWidth。
 */
function allocateToTotal(desired: number[], mins: number[], totalWidth: number): number[] {
  const minSum = mins.reduce((a, b) => a + b, 0)
  const remaining = Math.max(0, totalWidth - minSum)
  const extras = desired.map((w, i) => Math.max(0, w - mins[i]!))
  const extraSum = extras.reduce((a, b) => a + b, 0)

  const exact = mins.map((m, i) => {
    if (remaining === 0) return m
    if (extraSum <= 0) return m + remaining / mins.length
    return m + (remaining * extras[i]!) / extraSum
  })

  const floored = exact.map((val, i) => Math.max(mins[i]!, Math.floor(val)))
  let left = totalWidth - floored.reduce((a, b) => a + b, 0)
  const ranked = exact
    .map((val, idx) => ({ idx, frac: val - floored[idx]! }))
    .sort((a, b) => b.frac - a.frac)

  let cursor = 0
  while (left > 0 && ranked.length > 0) {
    const targetIdx = ranked[cursor % ranked.length]!.idx
    floored[targetIdx] = floored[targetIdx]! + 1
    left -= 1
    cursor += 1
  }
  while (left < 0 && ranked.length > 0) {
    const targetIdx = ranked[ranked.length - 1 - (cursor % ranked.length)]!.idx
    if (floored[targetIdx]! > 1) {
      floored[targetIdx] = floored[targetIdx]! - 1
      left += 1
    }
    cursor += 1
  }
  return floored
}

/**
 * 在固定总宽 `usableWidth` 下计算 5 列精确 `x` 与 `width`（恒满足 sum === totalWidth）。
 */
export function resolveGraphColumnLayout(input: {
  order: readonly GraphColId[]
  ratios: Record<GraphColId, number> | null
  autoWidths: Record<'lanes' | 'branch' | 'author' | 'date', number>
  usableWidth: number
}): { columns: ResolvedGraphCol[]; byId: Record<GraphColId, ResolvedGraphCol>; totalWidth: number } {
  const order = normalizeGraphColOrder(input.order)
  const totalWidth = Math.max(120, Math.round(input.usableWidth))
  const mins = effectiveMinWidths(order, totalWidth)

  let desired: number[]
  if (input.ratios !== null) {
    desired = order.map((id, i) => Math.max(mins[i]!, input.ratios![id] * totalWidth))
  } else {
    const fixedSum = input.autoWidths.lanes + input.autoWidths.branch + input.autoWidths.author + input.autoWidths.date
    const commitDesired = Math.max(GRAPH_COL_MIN.commit, totalWidth - fixedSum)
    desired = order.map((id) => (id === 'commit' ? commitDesired : input.autoWidths[id]))
  }

  const widths = allocateToTotal(desired, mins, totalWidth)
  let x = 0
  const columns: ResolvedGraphCol[] = []
  const byId = {} as Record<GraphColId, ResolvedGraphCol>
  for (let i = 0; i < order.length; i += 1) {
    const id = order[i]!
    const col: ResolvedGraphCol = { id, x, width: widths[i]!, minWidth: mins[i]! }
    columns.push(col)
    byId[id] = col
    x += col.width
  }
  return { columns, byId, totalWidth }
}

/**
 * 拖动第 `colIndex` 与 `colIndex + 1` 列之间的分隔线（偏移 `rawDelta`）。
 * 向右推（>0）时由右邻列优先让宽并向右顺延；向左推（<0）时由左邻列优先让宽并向左顺延。
 * 任何情况下总宽不变且各列不少于各自最小宽度。
 */
export function resizeGraphColumnBoundary(
  startWidths: readonly number[],
  mins: readonly number[],
  colIndex: number,
  rawDelta: number,
): number[] {
  const next = [...startWidths]
  if (colIndex < 0 || colIndex >= next.length - 1 || !Number.isFinite(rawDelta)) return next
  const delta = Math.round(rawDelta)
  if (delta === 0) return next

  if (delta > 0) {
    let avail = 0
    for (let k = colIndex + 1; k < next.length; k += 1) avail += Math.max(0, next[k]! - mins[k]!)
    let take = Math.min(delta, avail)
    next[colIndex] = next[colIndex]! + take
    for (let k = colIndex + 1; k < next.length && take > 0; k += 1) {
      const give = Math.min(take, Math.max(0, next[k]! - mins[k]!))
      next[k] = next[k]! - give
      take -= give
    }
  } else {
    let avail = 0
    for (let k = colIndex; k >= 0; k -= 1) avail += Math.max(0, next[k]! - mins[k]!)
    let take = Math.min(-delta, avail)
    next[colIndex + 1] = next[colIndex + 1]! + take
    for (let k = colIndex; k >= 0 && take > 0; k -= 1) {
      const give = Math.min(take, Math.max(0, next[k]! - mins[k]!))
      next[k] = next[k]! - give
      take -= give
    }
  }
  return next
}

export function widthsToRatios(order: readonly GraphColId[], widths: readonly number[]): Record<GraphColId, number> {
  const sum = widths.reduce((a, b) => a + b, 0) || 1
  const ratios = {} as Record<GraphColId, number>
  for (let i = 0; i < order.length; i += 1) {
    ratios[order[i]!] = Math.max(0.01, widths[i]! / sum)
  }
  return normalizeRatios(ratios) ?? { lanes: 0.16, commit: 0.34, branch: 0.2, author: 0.14, date: 0.16 }
}
