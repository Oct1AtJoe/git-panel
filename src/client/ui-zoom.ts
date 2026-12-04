/**
 * 全局等比 UI 缩放管理与缩放坐标反算辅助。
 * 默认 1.25（整体放大 25%，对齐原宿主 zoom 比例），支持 100% / 125% / 150% 记忆切换。
 * @module dsh-git-panel/client/ui-zoom
 */

export const UI_ZOOM_KEY = 'git-panel.uiZoom'
export const DEFAULT_UI_ZOOM = 1.25
export const UI_ZOOM_OPTIONS = [1, 1.25, 1.5] as const

export function normalizeUiZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_UI_ZOOM
  for (const opt of UI_ZOOM_OPTIONS) {
    if (Math.abs(value - opt) < 0.01) return opt
  }
  return DEFAULT_UI_ZOOM
}

export function readUiZoom(): number {
  try {
    const raw = localStorage.getItem(UI_ZOOM_KEY)
    if (raw === null) return DEFAULT_UI_ZOOM
    return normalizeUiZoom(Number(raw))
  } catch {
    return DEFAULT_UI_ZOOM
  }
}

export function applyUiZoom(zoom: number, persist = true): number {
  const next = normalizeUiZoom(zoom)
  if (typeof document !== 'undefined') {
    document.documentElement.style.zoom = String(next)
  }
  if (persist) {
    try {
      localStorage.setItem(UI_ZOOM_KEY, String(next))
    } catch {}
  }
  return next
}

export function getUiZoom(): number {
  if (typeof document === 'undefined') return 1
  const raw = parseFloat(
    document.documentElement.style.zoom || getComputedStyle(document.documentElement).zoom || '1',
  )
  return Number.isFinite(raw) && raw > 0 ? raw : 1
}

/** 将视口鼠标坐标换算为当前 CSS zoom 作用域下的 position:fixed 坐标并夹紧不出界。 */
export function toFixedMenuPos(
  clientX: number,
  clientY: number,
  menuWidth: number,
  menuHeight: number,
): { x: number; y: number } {
  const z = getUiZoom()
  const x = Math.max(6, Math.min(clientX, window.innerWidth - menuWidth * z)) / z
  const y = Math.max(6, Math.min(clientY, window.innerHeight - menuHeight * z)) / z
  return { x: Math.round(x), y: Math.round(y) }
}
