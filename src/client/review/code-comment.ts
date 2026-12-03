/**
 * 编辑页 `Ctrl+/` 行/块注释切换纯逻辑：复用 `detectHighlightLanguage` 识别语言，
 * 并针对 `.vue` / `.svelte` / `.html` 光标前区段区分 `<script>` / `<style>` / `<template>` 注释风格。
 */
import { detectHighlightLanguage } from './code-highlight.ts'

export type CommentSyntax =
  | { kind: 'line'; prefix: string }
  | { kind: 'block'; open: string; close: string }

const COMMENT_BY_LANG: Record<string, CommentSyntax> = {
  typescript: { kind: 'line', prefix: '//' },
  javascript: { kind: 'line', prefix: '//' },
  go: { kind: 'line', prefix: '//' },
  rust: { kind: 'line', prefix: '//' },
  csharp: { kind: 'line', prefix: '//' },
  java: { kind: 'line', prefix: '//' },
  kotlin: { kind: 'line', prefix: '//' },
  c: { kind: 'line', prefix: '//' },
  cpp: { kind: 'line', prefix: '//' },
  scss: { kind: 'line', prefix: '//' },
  less: { kind: 'line', prefix: '//' },
  php: { kind: 'line', prefix: '//' },
  swift: { kind: 'line', prefix: '//' },
  python: { kind: 'line', prefix: '#' },
  bash: { kind: 'line', prefix: '#' },
  shell: { kind: 'line', prefix: '#' },
  powershell: { kind: 'line', prefix: '#' },
  yaml: { kind: 'line', prefix: '#' },
  dockerfile: { kind: 'line', prefix: '#' },
  makefile: { kind: 'line', prefix: '#' },
  nginx: { kind: 'line', prefix: '#' },
  ruby: { kind: 'line', prefix: '#' },
  ini: { kind: 'line', prefix: '#' },
  sql: { kind: 'line', prefix: '--' },
  lua: { kind: 'line', prefix: '--' },
  css: { kind: 'block', open: '/*', close: '*/' },
  xml: { kind: 'block', open: '<!--', close: '-->' },
  markdown: { kind: 'block', open: '<!--', close: '-->' },
}

/**
 * 在 XML/HTML/Vue 文档中检查光标之前最后一次打开且尚未闭合的 `<script>` / `<style>` 区块。
 */
function detectEmbeddedSyntax(textBeforeCursor: string): CommentSyntax | null {
  const tagRegex = /<\/?(script|style|template)\b([^>]*)>/giu
  let current: { tag: string; attrs: string } | null = null
  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(textBeforeCursor)) !== null) {
    const full = match[0]
    const tag = (match[1] ?? '').toLowerCase()
    const attrs = (match[2] ?? '').toLowerCase()
    if (full.startsWith('</')) {
      if (current?.tag === tag) current = null
    } else if (!full.endsWith('/>')) {
      current = { tag, attrs }
    }
  }
  if (!current || current.tag === 'template') return null
  if (current.tag === 'script') return { kind: 'line', prefix: '//' }
  if (current.attrs.includes('scss') || current.attrs.includes('less')) {
    return { kind: 'line', prefix: '//' }
  }
  return { kind: 'block', open: '/*', close: '*/' }
}

export function resolveCommentSyntax(filePath: string, text: string, cursorPos: number): CommentSyntax {
  const detected = detectHighlightLanguage(filePath)
  if (!detected) return { kind: 'line', prefix: '//' }
  if (detected.lang === 'xml') {
    const embedded = detectEmbeddedSyntax(text.slice(0, cursorPos))
    if (embedded) return embedded
  }
  return COMMENT_BY_LANG[detected.lang] ?? { kind: 'line', prefix: '//' }
}

export interface CommentEditPlan {
  replaceStart: number
  replaceEnd: number
  replacement: string
  nextSelectionStart: number
  nextSelectionEnd: number
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

export function computeToggleComment(
  text: string,
  selStart: number,
  selEnd: number,
  filePath: string,
): CommentEditPlan {
  const startLineOffset = selStart <= 0 ? 0 : text.lastIndexOf('\n', selStart - 1) + 1
  // 多行选区终点正好停在下一行行首（上一字符是 \n）时，不把该空白尾巴算进注释范围
  const effectiveEnd = selEnd > selStart && text[selEnd - 1] === '\n' ? selEnd - 1 : selEnd
  const rawLineEnd = text.indexOf('\n', effectiveEnd)
  const blockEnd = rawLineEnd === -1 ? text.length : rawLineEnd

  const block = text.slice(startLineOffset, blockEnd)
  const syntax = resolveCommentSyntax(filePath, text, startLineOffset)

  if (syntax.kind === 'block') {
    return toggleBlockCommentLines(block, startLineOffset, blockEnd, selStart, selEnd, syntax.open, syntax.close)
  }
  return togglePrefixCommentLines(block, startLineOffset, blockEnd, selStart, selEnd, syntax.prefix)
}

function togglePrefixCommentLines(
  block: string,
  blockStart: number,
  blockEnd: number,
  selStart: number,
  selEnd: number,
  prefix: string,
): CommentEditPlan {
  const lines = block.split('\n')
  const nonEmpty = lines.filter((l) => l.trim().length > 0)

  if (nonEmpty.length === 0) {
    // 空行：直接补入行注释前缀，光标落在末尾方便继续输入
    const insertion = `${prefix} `
    const first = lines[0] ?? ''
    const nextBlock = lines.length === 1 ? `${first}${insertion}` : lines.map(() => insertion).join('\n')
    const caret = blockStart + nextBlock.length
    return {
      replaceStart: blockStart,
      replaceEnd: blockEnd,
      replacement: nextBlock,
      nextSelectionStart: selStart === selEnd ? caret : blockStart,
      nextSelectionEnd: caret,
    }
  }

  const allCommented = nonEmpty.every((l) => l.trimStart().startsWith(prefix))
  const unCommentRe = new RegExp(`^([\\t ]*)${escapeRegExp(prefix)} ?`)
  let minIndent = Infinity
  if (!allCommented) {
    for (const l of nonEmpty) {
      const indent = l.match(/^[\t ]*/u)?.[0].length ?? 0
      if (indent < minIndent) minIndent = indent
    }
    if (!Number.isFinite(minIndent)) minIndent = 0
  }

  const lineDeltas: number[] = []
  const nextLines = lines.map((line) => {
    if (line.trim().length === 0) {
      lineDeltas.push(0)
      return line
    }
    if (allCommented) {
      const updated = line.replace(unCommentRe, '$1')
      lineDeltas.push(updated.length - line.length)
      return updated
    }
    const updated = `${line.slice(0, minIndent)}${prefix} ${line.slice(minIndent)}`
    lineDeltas.push(updated.length - line.length)
    return updated
  })

  const replacement = nextLines.join('\n')
  const totalDelta = replacement.length - block.length
  const firstDelta = lineDeltas[0] ?? 0
  if (selStart === selEnd) {
    const pos = Math.max(blockStart, selStart + firstDelta)
    return { replaceStart: blockStart, replaceEnd: blockEnd, replacement, nextSelectionStart: pos, nextSelectionEnd: pos }
  }
  const nextSelectionStart = Math.max(blockStart, selStart + firstDelta)
  const nextSelectionEnd = Math.max(nextSelectionStart, selEnd + totalDelta)
  return { replaceStart: blockStart, replaceEnd: blockEnd, replacement, nextSelectionStart, nextSelectionEnd }
}

function toggleBlockCommentLines(
  block: string,
  blockStart: number,
  blockEnd: number,
  selStart: number,
  selEnd: number,
  open: string,
  close: string,
): CommentEditPlan {
  const lead = block.match(/^[\t ]*/u)?.[0] ?? ''
  const trail = block.match(/[\t ]*$/u)?.[0] ?? ''
  const inner = block.slice(lead.length, block.length - trail.length)

  if (inner.length === 0) {
    const replacement = `${lead}${open}  ${close}${trail}`
    const caret = blockStart + lead.length + open.length + 1
    return {
      replaceStart: blockStart,
      replaceEnd: blockEnd,
      replacement,
      nextSelectionStart: selStart === selEnd ? caret : blockStart + lead.length,
      nextSelectionEnd: selStart === selEnd ? caret : blockStart + replacement.length - trail.length,
    }
  }

  let replacement: string
  let openDelta = 0
  if (inner.startsWith(open) && inner.endsWith(close) && inner.length >= open.length + close.length) {
    let body = inner.slice(open.length, inner.length - close.length)
    if (body.startsWith(' ')) {
      body = body.slice(1)
      openDelta = -(open.length + 1)
    } else {
      openDelta = -open.length
    }
    if (body.endsWith(' ')) body = body.slice(0, -1)
    replacement = `${lead}${body}${trail}`
  } else {
    replacement = `${lead}${open} ${inner} ${close}${trail}`
    openDelta = open.length + 1
  }

  const totalDelta = replacement.length - block.length
  if (selStart === selEnd) {
    const pos = Math.max(blockStart, selStart + openDelta)
    return { replaceStart: blockStart, replaceEnd: blockEnd, replacement, nextSelectionStart: pos, nextSelectionEnd: pos }
  }
  const nextSelectionStart = Math.max(blockStart, selStart + openDelta)
  const nextSelectionEnd = Math.max(nextSelectionStart, selEnd + totalDelta)
  return { replaceStart: blockStart, replaceEnd: blockEnd, replacement, nextSelectionStart, nextSelectionEnd }
}
