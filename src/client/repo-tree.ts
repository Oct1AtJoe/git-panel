/**
 * 嵌套仓库树纯数据模块：路径规范化、树构建、过滤、子树改动汇总与路径展平。
 */
import type { NestedRepo, RepoEntry, RepoSummary } from '../core/types.ts'

export interface RepoTreeNode {
  path: string
  name: string
  alias?: string
  pinned?: boolean
  explicit: boolean
  parentPath: string
  relativePath: string
  children: RepoTreeNode[]
  depth: number
  forceExpand?: boolean
}

export function repoBasename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export function normalizeRepoPath(path: string): string {
  const s = path.replace(/\\/g, '/')
  return s.length > 1 ? s.replace(/\/+$/, '') : s
}

/** 统一 key：正斜杠 + Windows 盘符 / UNC 路径小写。 */
export function repoPathKey(path: string): string {
  const s = normalizeRepoPath(path)
  return /^[a-zA-Z]:/.test(s) || s.startsWith('//') ? s.toLowerCase() : s
}

export function isDescendantPath(parent: string, child: string): boolean {
  const p = repoPathKey(parent)
  const c = repoPathKey(child)
  if (!p || p === c) return false
  const prefix = p.endsWith('/') ? p : `${p}/`
  return c.startsWith(prefix)
}

export function relativeRepoPath(parent: string, child: string): string {
  const p = normalizeRepoPath(parent)
  const c = normalizeRepoPath(child)
  if (isDescendantPath(parent, child) && c.length > p.length) {
    const rel = c.slice(p.length).replace(/^\/+/, '')
    if (rel) return rel
  }
  return repoBasename(child)
}

export function resolveNestedAlias(
  aliases: Record<string, string> | undefined,
  path: string,
): string | undefined {
  if (!aliases) return undefined
  const direct = aliases[path]
  if (direct) return direct
  const key = repoPathKey(path)
  for (const [k, v] of Object.entries(aliases)) {
    if (repoPathKey(k) === key && v) return v
  }
  return undefined
}

function makeNode(input: {
  path: string
  alias?: string
  pinned?: boolean
  explicit: boolean
  relativePath?: string
}): RepoTreeNode {
  return {
    path: input.path,
    name: repoBasename(input.path),
    alias: input.alias,
    pinned: input.pinned,
    explicit: input.explicit,
    parentPath: '',
    relativePath: input.relativePath ?? repoBasename(input.path),
    children: [],
    depth: 0,
  }
}

export function buildRepoTree(
  entries: RepoEntry[],
  nested: NestedRepo[],
  nestedAliases: Record<string, string> = {},
): RepoTreeNode[] {
  const byKey = new Map<string, RepoTreeNode>()
  for (const entry of entries) {
    const key = repoPathKey(entry.path)
    if (byKey.has(key)) continue
    byKey.set(
      key,
      makeNode({
        path: entry.path,
        alias: entry.alias,
        pinned: entry.pinned,
        explicit: true,
      }),
    )
  }
  for (const item of nested) {
    const key = repoPathKey(item.path)
    if (byKey.has(key)) continue
    byKey.set(
      key,
      makeNode({
        path: item.path,
        alias: resolveNestedAlias(nestedAliases, item.path),
        explicit: false,
        relativePath: item.relativePath,
      }),
    )
  }

  const keyed = Array.from(byKey.entries()).map(([key, node]) => ({ key, node }))
  for (const { key, node } of keyed) {
    let best: { node: RepoTreeNode; len: number } | null = null
    for (const cand of keyed) {
      if (cand.key === key) continue
      if (isDescendantPath(cand.node.path, node.path)) {
        if (!best || cand.key.length > best.len) {
          best = { node: cand.node, len: cand.key.length }
        }
      }
    }
    if (best) {
      node.parentPath = best.node.path
      node.relativePath = relativeRepoPath(best.node.path, node.path)
      best.node.children.push(node)
    }
  }

  const roots: RepoTreeNode[] = []
  const added = new Set<string>()
  for (const entry of entries) {
    const key = repoPathKey(entry.path)
    const node = byKey.get(key)
    if (!node || added.has(key) || node.parentPath) continue
    roots.push(node)
    added.add(key)
  }
  for (const node of byKey.values()) {
    const key = repoPathKey(node.path)
    if (added.has(key) || node.parentPath) continue
    roots.push(node)
    added.add(key)
  }

  const setup = (node: RepoTreeNode, depth: number): void => {
    node.depth = depth
    node.children.sort((a, b) => {
      const al = a.relativePath.toLowerCase()
      const bl = b.relativePath.toLowerCase()
      return al < bl ? -1 : al > bl ? 1 : a.relativePath.localeCompare(b.relativePath)
    })
    for (const child of node.children) setup(child, depth + 1)
  }
  for (const root of roots) setup(root, 0)
  return roots
}

export function filterRepoTree(nodes: RepoTreeNode[], query: string): RepoTreeNode[] {
  const q = query.trim().toLowerCase()
  if (!q) return nodes
  const filterNode = (node: RepoTreeNode): RepoTreeNode | null => {
    const haystacks = [node.name, node.alias ?? '', node.path, node.relativePath]
    if (haystacks.some((s) => s.toLowerCase().includes(q))) {
      return node.children.length > 0 ? { ...node, forceExpand: true } : node
    }
    const children = node.children
      .map(filterNode)
      .filter((c): c is RepoTreeNode => c !== null)
    if (children.length === 0) return null
    return { ...node, children, forceExpand: true }
  }
  return nodes.map(filterNode).filter((n): n is RepoTreeNode => n !== null)
}

export function sumSubtreeChanges(
  node: RepoTreeNode,
  summaries: Record<string, RepoSummary>,
): number {
  let total = 0
  for (const child of node.children) {
    total += summaries[child.path]?.changedCount ?? 0
    total += sumSubtreeChanges(child, summaries)
  }
  return total
}

/** 递归统计该节点全部后代子仓库数量（不含自身）。 */
export function countSubtreeNodes(node: RepoTreeNode): number {
  let total = 0
  for (const child of node.children) {
    total += 1 + countSubtreeNodes(child)
  }
  return total
}

export function flattenTreePaths(nodes: RepoTreeNode[]): string[] {
  const out: string[] = []
  const walk = (node: RepoTreeNode): void => {
    out.push(node.path)
    for (const child of node.children) walk(child)
  }
  for (const node of nodes) walk(node)
  return out
}

/** 返回目标节点从根到父节点的路径链（不含目标自身）。 */
export function findTreeAncestors(nodes: RepoTreeNode[], path: string): string[] {
  const target = repoPathKey(path)
  const walk = (node: RepoTreeNode, trail: string[]): string[] | null => {
    if (repoPathKey(node.path) === target) return trail
    const next = [...trail, node.path]
    for (const child of node.children) {
      const found = walk(child, next)
      if (found) return found
    }
    return null
  }
  for (const root of nodes) {
    const found = walk(root, [])
    if (found) return found
  }
  return []
}
