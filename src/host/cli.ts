/**
 * 独立 Git 工具入口：启动本地 HTTP 服务，并自动用 Edge --app 模式拉起无地址栏桌面窗。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WindowState } from '../core/types.ts'
import { GitService, subprocessRunner } from './git-service.ts'
import { cleanupDialogs, RepoStore } from './repo-store.ts'
import { createApiHandler } from './routes.ts'

interface CliArgs {
  targetPath?: string
  port: number
  openMode: 'app' | 'browser' | 'none'
  writeLock: boolean
}

function getLockFilePath(): string {
  return process.env.GIT_PANEL_LOCK_FILE || join(homedir(), '.git-panel', 'running.json')
}

function parseArgs(argv: string[]): CliArgs {
  let targetPath: string | undefined
  let port = 0
  let openMode: 'app' | 'browser' | 'none' = 'app'
  let writeLock = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === '--no-open') {
      openMode = 'none'
    } else if (arg === '--browser') {
      openMode = 'browser'
    } else if (arg === '--lock') {
      writeLock = true
    } else if (arg === '--port' && i + 1 < argv.length) {
      const parsed = Number(argv[++i])
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) port = parsed
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length))
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) port = parsed
    } else if (!arg.startsWith('-')) {
      targetPath = resolve(arg)
    }
  }
  return { targetPath, port, openMode, writeLock }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function findEdgeOrChrome(): string | null {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ]
    for (const p of candidates) {
      if (existsSync(p)) return p
    }
  }
  return null
}

function seedEdgePlacement(profileDir: string, win: WindowState): void {
  try {
    const defDir = join(profileDir, 'Default')
    mkdirSync(defDir, { recursive: true })
    const prefFile = join(defDir, 'Preferences')
    let prefs: Record<string, unknown> = {}
    if (existsSync(prefFile)) {
      try { prefs = JSON.parse(readFileSync(prefFile, 'utf8')) as Record<string, unknown> } catch { prefs = {} }
    }
    const left = typeof win.x === 'number' ? Math.round(win.x) : 120
    const top = typeof win.y === 'number' ? Math.round(win.y) : 80
    const width = win.width >= 360 && win.width <= 7680 ? Math.round(win.width) : 1360
    const height = win.height >= 260 && win.height <= 4320 ? Math.round(win.height) : 860
    const browserObj = (typeof prefs.browser === 'object' && prefs.browser !== null
      ? { ...(prefs.browser as Record<string, unknown>) }
      : {})
    browserObj.window_placement = {
      left,
      top,
      right: left + width,
      bottom: top + height,
      maximized: win.maximized === true,
    }
    prefs.browser = browserObj
    writeFileSync(prefFile, JSON.stringify(prefs), 'utf8')
  } catch {
    /* 忽略偏好写入异常，回退命令行参数 */
  }
}

function launchUi(url: string, mode: 'app' | 'browser', windowState?: WindowState): void {
  if (mode === 'app') {
    const browser = findEdgeOrChrome()
    if (browser) {
      const profileDir = process.env.GIT_PANEL_EDGE_PROFILE || join(homedir(), '.git-panel', 'edge-profile')
      try { mkdirSync(profileDir, { recursive: true }) } catch {}
      const launchArgs = [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
      ]
      if (windowState?.maximized) {
        // 最大化启动不得附带 --window-size，否则 Chromium 会覆盖 --start-maximized；先写 Preferences 供还原时使用正常尺寸
        seedEdgePlacement(profileDir, windowState)
        launchArgs.push('--start-maximized')
      } else {
        const w = windowState && windowState.width >= 360 && windowState.width <= 7680 ? Math.round(windowState.width) : 1360
        const h = windowState && windowState.height >= 260 && windowState.height <= 4320 ? Math.round(windowState.height) : 860
        launchArgs.push(`--window-size=${w},${h}`)
        if (
          windowState &&
          typeof windowState.x === 'number' &&
          typeof windowState.y === 'number' &&
          windowState.x >= -4096 &&
          windowState.x <= 7680 &&
          windowState.y >= -2160 &&
          windowState.y <= 4320
        ) {
          launchArgs.push(`--window-position=${Math.round(windowState.x)},${Math.round(windowState.y)}`)
        }
      }
      const child = spawn(browser, launchArgs, {
        detached: true,
        stdio: 'ignore',
      })
      child.unref()
      if (process.platform === 'win32' && !process.env.GIT_PANEL_NO_BIND) {
        const here = dirname(fileURLToPath(import.meta.url))
        const launcherExe =
          process.env.GIT_PANEL_LAUNCHER ||
          [join(here, '..', 'bin', 'GitPanel.exe'), join(here, '..', '..', 'bin', 'GitPanel.exe')].find((p) =>
            existsSync(p),
          )
        if (launcherExe && existsSync(launcherExe)) {
          const binder = spawn(launcherExe, ['--bind-window', String(child.pid ?? 0), profileDir], {
            detached: true,
            windowsHide: true,
            stdio: 'ignore',
          })
          binder.unref()
        }
      }
      return
    }
  }
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' })
    child.unref()
  } else {
    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
    const child = spawn(cmd, [url], { detached: true, stdio: 'ignore' })
    child.unref()
  }
}

async function tryReuseRunningInstance(args: CliArgs): Promise<boolean> {
  if (args.port !== 0) return false
  const lockFile = getLockFilePath()
  if (!existsSync(lockFile)) return false
  try {
    const info = JSON.parse(readFileSync(lockFile, 'utf8')) as { port?: number }
    const port = Number(info.port)
    if (!Number.isInteger(port) || port <= 0) return false
    const url = `http://127.0.0.1:${port}`
    const probe = await fetch(`${url}/api/repos/state`, { signal: AbortSignal.timeout(400) })
    if (!probe.ok) return false
    const probeBody = await probe.json().catch(() => null) as { ok?: boolean; value?: { windowState?: WindowState } } | null
    if (args.targetPath) {
      await fetch(`${url}/api/repos/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: args.targetPath }),
        signal: AbortSignal.timeout(1000),
      }).catch(() => {})
    }
    console.log(`[git-panel] reusing running instance at ${url}`)
    if (args.openMode !== 'none') {
      launchUi(url, args.openMode, probeBody?.value?.windowState)
    }
    return true
  } catch {
    return false
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (await tryReuseRunningInstance(args)) {
    return
  }
  const store = new RepoStore()

  if (args.targetPath) {
    const res = await store.openRepo(args.targetPath)
    if (!res.ok) {
      console.warn(`[git-panel] 无法打开指定路径：${res.error}`)
    }
  } else if (!store.getSnapshot().activeRepo) {
    // 未显式传路径（例如桌面图标启动或点击「重启」）：
    // 若本地已记忆了一个仍有效的 activeRepo 则直接保留；
    // 仅在首次运行或原选仓库已失效且无其它可用兜底时，才用当前工作目录 git 仓库兜底。
    const cwd = process.cwd()
    if (existsSync(join(cwd, '.git'))) {
      await store.openRepo(cwd)
    }
  }

  const manageLock = args.port === 0 || args.writeLock
  let actualPort = args.port
  let terminating = false

  const terminate = (mode: 'exit' | 'restart'): void => {
    if (terminating) return
    terminating = true
    cleanupDialogs()
    if (mode === 'exit' && manageLock) {
      const lockFile = getLockFilePath()
      try {
        if (existsSync(lockFile)) {
          const info = JSON.parse(readFileSync(lockFile, 'utf8')) as { pid?: number }
          if (info.pid === process.pid) unlinkSync(lockFile)
        }
      } catch {}
    }
    service.runner?.cancel?.()

    const finish = (): void => {
      if (mode === 'restart') {
        const entryScript = fileURLToPath(import.meta.url)
        const nextArgs = [entryScript, '--port', String(actualPort), '--no-open', ...(manageLock ? ['--lock'] : [])]
        const child = spawn(process.execPath, nextArgs, {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
          cwd: process.cwd(),
          env: process.env,
        })
        child.unref()
      }
      process.exit(0)
    }

    setTimeout(finish, 1500).unref()
    server.closeAllConnections?.()
    server.close(finish)
  }

  const service = new GitService(subprocessRunner(), store.createWorkspaceGate())
  const apiHandler = createApiHandler(service, store, {
    restart: () => terminate('restart'),
    shutdown: () => terminate('exit'),
  })

  const distDir = dirname(fileURLToPath(import.meta.url))
  const publicDir = join(distDir, 'public')
  let fileIconsCache: Record<string, string> | null = null
  const readFileIcon = (name: string): string | null => {
    if (!/^[a-z0-9_.-]+$/i.test(name)) return null
    if (!fileIconsCache) {
      const packPath = join(publicDir, 'file-icons.json')
      if (!existsSync(packPath)) return null
      try {
        fileIconsCache = JSON.parse(readFileSync(packPath, 'utf8')) as Record<string, string>
      } catch {
        fileIconsCache = {}
      }
    }
    return fileIconsCache[name] ?? null
  }

  const server = createServer(async (req, res) => {
    try {
      const handled = await apiHandler(req, res)
      if (handled) return

      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname.startsWith('/file-icons/') && url.pathname.endsWith('.svg')) {
        const iconName = url.pathname.slice('/file-icons/'.length, -'.svg'.length)
        const svg = readFileIcon(iconName)
        if (!svg) {
          res.writeHead(404)
          res.end('Not found')
          return
        }
        res.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'cache-control': 'public, max-age=86400',
        })
        res.end(svg)
        return
      }
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
      if (rel.includes('..')) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }
      const filePath = join(publicDir, rel)
      if (!existsSync(filePath)) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      const ext = filePath.slice(filePath.lastIndexOf('.'))
      res.writeHead(200, { 'content-type': MIME_TYPES[ext] ?? 'application/octet-stream' })
      res.end(readFileSync(filePath))
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      }
      res.end(error instanceof Error ? error.message : String(error))
    }
  })

  server.listen(args.port, '127.0.0.1', () => {
    const addr = server.address()
    actualPort = typeof addr === 'object' && addr ? addr.port : args.port
    const url = `http://127.0.0.1:${actualPort}`
    if (manageLock) {
      const lockFile = getLockFilePath()
      try {
        mkdirSync(dirname(lockFile), { recursive: true })
        writeFileSync(lockFile, JSON.stringify({ port: actualPort, pid: process.pid }), 'utf8')
      } catch {}
    }
    console.log(`[git-panel] running at ${url}`)
    if (args.openMode !== 'none') {
      launchUi(url, args.openMode, store.getSnapshot().windowState)
    }
  })

  process.on('SIGINT', () => terminate('exit'))
  process.on('SIGTERM', () => terminate('exit'))
}

void main()
