/**
 * 只读/编辑一体源码视图词法高亮辅助：按需注册常见语言并做体积与行数安全门控，
 * 输出供底层 <pre><code> 直接渲染的转义 HTML（由底层自然撑开宽高与顶层 <textarea> 像素对齐）。
 */
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import less from 'highlight.js/lib/languages/less'
import lua from 'highlight.js/lib/languages/lua'
import makefile from 'highlight.js/lib/languages/makefile'
import markdown from 'highlight.js/lib/languages/markdown'
import nginx from 'highlight.js/lib/languages/nginx'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import scss from 'highlight.js/lib/languages/scss'
import shell from 'highlight.js/lib/languages/shell'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

const LANGUAGES = [
  ['bash', bash],
  ['c', c],
  ['cpp', cpp],
  ['csharp', csharp],
  ['css', css],
  ['diff', diff],
  ['dockerfile', dockerfile],
  ['go', go],
  ['ini', ini],
  ['java', java],
  ['javascript', javascript],
  ['json', json],
  ['kotlin', kotlin],
  ['less', less],
  ['lua', lua],
  ['makefile', makefile],
  ['markdown', markdown],
  ['nginx', nginx],
  ['php', php],
  ['powershell', powershell],
  ['python', python],
  ['ruby', ruby],
  ['rust', rust],
  ['scss', scss],
  ['shell', shell],
  ['sql', sql],
  ['swift', swift],
  ['typescript', typescript],
  ['xml', xml],
  ['yaml', yaml],
] as const

for (const [name, definition] of LANGUAGES) {
  hljs.registerLanguage(name, definition)
}

export const MAX_HIGHLIGHT_CHARS = 200 * 1024
export const MAX_HIGHLIGHT_LINES = 5000

const EXT_MAP: Record<string, { lang: string; label: string }> = {
  ts: { lang: 'typescript', label: 'ts' },
  mts: { lang: 'typescript', label: 'ts' },
  cts: { lang: 'typescript', label: 'ts' },
  tsx: { lang: 'typescript', label: 'tsx' },
  js: { lang: 'javascript', label: 'js' },
  mjs: { lang: 'javascript', label: 'mjs' },
  cjs: { lang: 'javascript', label: 'cjs' },
  jsx: { lang: 'javascript', label: 'jsx' },
  vue: { lang: 'xml', label: 'vue' },
  svelte: { lang: 'xml', label: 'svelte' },
  html: { lang: 'xml', label: 'html' },
  htm: { lang: 'xml', label: 'html' },
  xml: { lang: 'xml', label: 'xml' },
  svg: { lang: 'xml', label: 'svg' },
  xaml: { lang: 'xml', label: 'xaml' },
  csproj: { lang: 'xml', label: 'csproj' },
  css: { lang: 'css', label: 'css' },
  scss: { lang: 'scss', label: 'scss' },
  sass: { lang: 'scss', label: 'sass' },
  less: { lang: 'less', label: 'less' },
  json: { lang: 'json', label: 'json' },
  jsonc: { lang: 'json', label: 'jsonc' },
  yaml: { lang: 'yaml', label: 'yaml' },
  yml: { lang: 'yaml', label: 'yaml' },
  md: { lang: 'markdown', label: 'markdown' },
  mdx: { lang: 'markdown', label: 'mdx' },
  py: { lang: 'python', label: 'python' },
  pyw: { lang: 'python', label: 'python' },
  rs: { lang: 'rust', label: 'rust' },
  go: { lang: 'go', label: 'go' },
  cs: { lang: 'csharp', label: 'csharp' },
  java: { lang: 'java', label: 'java' },
  kt: { lang: 'kotlin', label: 'kotlin' },
  kts: { lang: 'kotlin', label: 'kotlin' },
  c: { lang: 'c', label: 'c' },
  h: { lang: 'c', label: 'c' },
  cc: { lang: 'cpp', label: 'cpp' },
  cpp: { lang: 'cpp', label: 'cpp' },
  cxx: { lang: 'cpp', label: 'cpp' },
  hpp: { lang: 'cpp', label: 'cpp' },
  sh: { lang: 'bash', label: 'sh' },
  bash: { lang: 'bash', label: 'bash' },
  zsh: { lang: 'bash', label: 'zsh' },
  ps1: { lang: 'powershell', label: 'powershell' },
  psm1: { lang: 'powershell', label: 'powershell' },
  psd1: { lang: 'powershell', label: 'powershell' },
  sql: { lang: 'sql', label: 'sql' },
  diff: { lang: 'diff', label: 'diff' },
  patch: { lang: 'diff', label: 'patch' },
  ini: { lang: 'ini', label: 'ini' },
  toml: { lang: 'ini', label: 'toml' },
  conf: { lang: 'ini', label: 'conf' },
  env: { lang: 'ini', label: 'env' },
  php: { lang: 'php', label: 'php' },
  rb: { lang: 'ruby', label: 'ruby' },
  swift: { lang: 'swift', label: 'swift' },
  lua: { lang: 'lua', label: 'lua' },
  mk: { lang: 'makefile', label: 'makefile' },
}

const FILENAME_MAP: Record<string, { lang: string; label: string }> = {
  dockerfile: { lang: 'dockerfile', label: 'dockerfile' },
  makefile: { lang: 'makefile', label: 'makefile' },
  gnumakefile: { lang: 'makefile', label: 'makefile' },
  'nginx.conf': { lang: 'nginx', label: 'nginx' },
  '.bashrc': { lang: 'bash', label: 'bash' },
  '.zshrc': { lang: 'bash', label: 'zsh' },
  '.env': { lang: 'ini', label: 'env' },
  '.gitignore': { lang: 'ini', label: 'gitignore' },
  '.gitattributes': { lang: 'ini', label: 'gitattributes' },
  '.editorconfig': { lang: 'ini', label: 'editorconfig' },
  '.npmrc': { lang: 'ini', label: 'ini' },
}

export function detectHighlightLanguage(filePath: string): { lang: string; label: string } | null {
  const base = filePath.split(/[/\\]/u).pop()?.toLowerCase() ?? ''
  if (!base) return null
  if (FILENAME_MAP[base]) return FILENAME_MAP[base]!
  if (base.startsWith('.env.')) return { lang: 'ini', label: 'env' }
  if (base.startsWith('dockerfile.')) return { lang: 'dockerfile', label: 'dockerfile' }
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  const ext = base.slice(dot + 1)
  return EXT_MAP[ext] ?? null
}

/** 识别原文主导行尾序列，避免经由 DOM <textarea> 写回时误改全文件 CRLF -> LF。 */
export function detectEol(rawText: string): '\r\n' | '\n' {
  return /\r\n/u.test(rawText) && !/(?<!\r)\n/u.test(rawText) ? '\r\n' : '\n'
}

export interface HighlightPreviewResult {
  languageLabel: string | null
  skippedTooLarge: boolean
  html: string | null
}

/**
 * 生成供底层 <pre> 渲染的安全 HTML；末尾单个换行补零宽空格防止浏览器折叠最后一行与 <textarea> 高度差。
 */
export function highlightPreviewHtml(normalizedText: string, filePath: string): HighlightPreviewResult {
  const detected = detectHighlightLanguage(filePath)
  if (!detected) {
    return { languageLabel: null, skippedTooLarge: false, html: null }
  }
  if (normalizedText.length > MAX_HIGHLIGHT_CHARS) {
    return { languageLabel: detected.label, skippedTooLarge: true, html: null }
  }
  let lines = 1
  for (let i = 0; i < normalizedText.length; i += 1) {
    if (normalizedText.charCodeAt(i) === 10) {
      lines += 1
      if (lines > MAX_HIGHLIGHT_LINES) {
        return { languageLabel: detected.label, skippedTooLarge: true, html: null }
      }
    }
  }
  try {
    const { value } = hljs.highlight(normalizedText, { language: detected.lang, ignoreIllegals: true })
    const tailFix = normalizedText.endsWith('\n') || normalizedText === '' ? '\u200b' : ''
    return {
      languageLabel: detected.label,
      skippedTooLarge: false,
      html: value + tailFix,
    }
  } catch {
    return { languageLabel: detected.label, skippedTooLarge: false, html: null }
  }
}
