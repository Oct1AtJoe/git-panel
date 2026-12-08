/**
 * VS Code Material Icon Theme 风格文件与文件夹前缀图标组件。
 * 纯本地解析文件名/复合扩展名/目录名，并监听亮暗主题切换。
 */
import { convertFileSrc } from '@tauri-apps/api/core'
import { memo, useSyncExternalStore } from 'react'
import rawManifest from './generated/file-icon-manifest.json'

interface FileIconManifest {
  f: string
  d: string
  do: string
  fe: Record<string, string>
  fn: Record<string, string>
  dn: Record<string, string>
  lfe: Record<string, string>
  lfn: Record<string, string>
  ldn: Record<string, string>
}

const MANIFEST = rawManifest as FileIconManifest

function baseNameLower(nameOrPath: string): string {
  const idx = Math.max(nameOrPath.lastIndexOf('/'), nameOrPath.lastIndexOf('\\'))
  return (idx >= 0 ? nameOrPath.slice(idx + 1) : nameOrPath).toLowerCase()
}

export function resolveFileIconKey(fileName: string, isDark: boolean): string {
  const low = baseNameLower(fileName)
  if (!low) return MANIFEST.f

  if (!isDark && MANIFEST.lfn[low]) return MANIFEST.lfn[low]
  if (MANIFEST.fn[low]) return MANIFEST.fn[low]

  let dot = low.indexOf('.')
  while (dot !== -1) {
    const ext = low.slice(dot + 1)
    if (ext) {
      if (!isDark && MANIFEST.lfe[ext]) return MANIFEST.lfe[ext]
      if (MANIFEST.fe[ext]) return MANIFEST.fe[ext]
    }
    dot = low.indexOf('.', dot + 1)
  }

  if (low.startsWith('.env.')) return 'tune'
  return MANIFEST.f
}

export function resolveFolderIconKey(folderName: string, open: boolean, isDark: boolean): string {
  const low = baseNameLower(folderName)
  const base = (!isDark ? MANIFEST.ldn[low] : undefined) ?? MANIFEST.dn[low] ?? MANIFEST.d
  if (!open) return base
  if (base === MANIFEST.d) return MANIFEST.do
  return base.endsWith('_light') ? `${base.slice(0, -6)}-open_light` : `${base}-open`
}

const themeListeners = new Set<() => void>()
let themeObserver: MutationObserver | null = null

function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener)
  if (!themeObserver && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      for (const cb of themeListeners) cb()
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-ds-dark-theme'],
    })
  }
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect()
      themeObserver = null
    }
  }
}

function getIsDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute('data-ds-dark-theme')
}

export interface FileTypeIconProps {
  name: string
  kind?: 'file' | 'folder'
  open?: boolean
  size?: number
}

export const FileTypeIcon = memo(function FileTypeIcon(props: FileTypeIconProps) {
  const { name, kind = 'file', open = false, size = 15 } = props
  const isDark = useSyncExternalStore(subscribeTheme, getIsDarkTheme, () => false)
  const iconKey =
    kind === 'folder'
      ? resolveFolderIconKey(name, open, isDark)
      : resolveFileIconKey(name, isDark)

  return (
    <img
      src={convertFileSrc(`${iconKey}.svg`, 'fileicons')}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      style={{
        display: 'block',
        flex: 'none',
        objectFit: 'contain',
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    />
  )
})
