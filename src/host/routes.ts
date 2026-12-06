/**
 * 独立版 HTTP 路由层：提供 /api/*（仓库管理、目录弹窗、AI 模型配置）与 /git-panel/* 全套 Git 操作。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AiModelConfig, GitError } from '../core/types.ts'
import type { GitService } from './git-service.ts'
import type { RepoStore } from './repo-store.ts'
import { pickDirectoryDialog, rescueOffscreenWindow } from './repo-store.ts'
import { generateCommitMessage, testAiModel } from './commit-message.ts'

type Envelope<T> = { ok: true; value: T } | { ok: false; error: GitError }

const BODY_CAP_BYTES = 1 << 20

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const part = chunk as Buffer
    total += part.length
    if (total > BODY_CAP_BYTES) {
      req.destroy()
      return null
    }
    chunks.push(part)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text === '') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function json(res: ServerResponse, envelope: Envelope<unknown>, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(envelope))
}

function ndjsonStream(res: ServerResponse): {
  write: (event: unknown) => void
  end: () => void
  isClosed: () => boolean
} {
  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  })
  let closed = false
  return {
    write(event: unknown): void {
      if (closed) return
      try {
        res.write(`${JSON.stringify(event)}\n`)
      } catch {
        closed = true
      }
    },
    end(): void {
      if (closed) return
      closed = true
      try {
        res.end()
      } catch {
        /* 已断开 */
      }
    },
    isClosed: () => closed || res.writableEnded === true || res.destroyed === true,
  }
}

function field(payload: unknown, key: string): string | null {
  if (typeof payload !== 'object' || payload === null) return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' && value !== '' ? value : null
}

const BAD_REQUEST: GitError = { code: 'internal', message: 'malformed request' }

export interface ServerControl {
  restart?: () => void
  shutdown?: () => void
}

export function createApiHandler(service: GitService, store: RepoStore, control?: ServerControl) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname
    if (!path.startsWith('/git-panel/') && !path.startsWith('/api/')) {
      return false
    }

    if (path === '/api/repos/state' && req.method === 'GET') {
      json(res, { ok: true, value: store.getSnapshot() })
      return true
    }

    if (req.method !== 'POST') {
      json(res, { ok: false, error: { code: 'internal', message: 'method not allowed' } }, 405)
      return true
    }

    const payload = await readJsonBody(req)

    if (path.startsWith('/api/')) {
      try {
        switch (path) {
          case '/api/repos/state': {
            json(res, { ok: true, value: store.getSnapshot() })
            return true
          }
          case '/api/repos/open': {
            const inputPath = field(payload, 'path')
            if (inputPath === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
            const opened = await store.openRepo(inputPath)
            if (!opened.ok) {
              json(res, { ok: false, error: { code: opened.code, message: opened.error } })
              return true
            }
            json(res, { ok: true, value: store.getSnapshot() })
            return true
          }
          case '/api/repos/select': {
            const inputPath = field(payload, 'path')
            if (inputPath === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
            if (!store.selectRepo(inputPath)) {
              const opened = await store.openRepo(inputPath)
              if (!opened.ok) {
                json(res, { ok: false, error: { code: opened.code, message: opened.error } })
                return true
              }
            }
            json(res, { ok: true, value: store.getSnapshot() })
            return true
          }
          case '/api/repos/remove': {
            const inputPath = field(payload, 'path')
            if (inputPath === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
            store.removeRepo(inputPath)
            json(res, { ok: true, value: store.getSnapshot() })
            return true
          }
          case '/api/repos/pick': {
            const initialDir = field(payload, 'initialDir') ?? store.getSnapshot().activeRepo
            const title = field(payload, 'title') ?? undefined
            const picked = await pickDirectoryDialog(initialDir, title)
            if (picked.cancelled) {
              json(res, { ok: true, value: { cancelled: true, snapshot: store.getSnapshot(), error: picked.error, ...(picked.errorCode ? { errorCode: picked.errorCode } : {}) } })
              return true
            }
            const opened = await store.openRepo(picked.path!)
            if (!opened.ok) {
              json(res, { ok: false, error: { code: opened.code, message: opened.error } })
              return true
            }
            json(res, { ok: true, value: { cancelled: false, path: opened.canonical, snapshot: store.getSnapshot() } })
            return true
          }
          case '/api/repos/scan': {
            const dirInput = field(payload, 'dir')
            const title = field(payload, 'title') ?? '选择要扫描 Git 仓库的父目录'
            let targetDir = dirInput
            if (targetDir === null) {
              const picked = await pickDirectoryDialog(store.getSnapshot().activeRepo, title)
              if (picked.cancelled) {
                json(res, { ok: true, value: { cancelled: true, root: '', repos: [], error: picked.error, ...(picked.errorCode ? { errorCode: picked.errorCode } : {}) } })
                return true
              }
              targetDir = picked.path!
            }
            const rawDepth = Number((payload as Record<string, unknown> | null)?.maxDepth)
            const maxDepth = Number.isInteger(rawDepth) && rawDepth >= 1 && rawDepth <= 5 ? rawDepth : 3
            const scanned = await store.scanGitRepos(targetDir, maxDepth)
            if (!scanned.ok) {
              json(res, { ok: false, error: { code: scanned.code, message: scanned.error } })
              return true
            }
            json(res, { ok: true, value: { cancelled: false, root: scanned.root, repos: scanned.repos } })
            return true
          }
          case '/api/repos/batch-add': {
            const rawPaths = (payload as { paths?: unknown } | null)?.paths
            if (!Array.isArray(rawPaths)) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
            const cleanPaths = rawPaths.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
            const outcome = await store.batchAddRepos(cleanPaths)
            json(res, { ok: true, value: { ...outcome, snapshot: store.getSnapshot() } })
            return true
          }
          case '/api/repos/update': {
            const inputPath = field(payload, 'path')
            if (inputPath === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
            const body = payload as Record<string, unknown>
            const patch: { alias?: string; pinned?: boolean } = {}
            if (typeof body.alias === 'string') patch.alias = body.alias
            if (typeof body.pinned === 'boolean') patch.pinned = body.pinned
            store.updateRepo(inputPath, patch)
            json(res, { ok: true, value: store.getSnapshot() })
            return true
          }
          case '/api/repos/prune': {
            const removed = store.pruneMissingRepos()
            json(res, { ok: true, value: { removed, snapshot: store.getSnapshot() } })
            return true
          }
          case '/api/repos/summary': {
            const rawPaths = (payload as { paths?: unknown } | null)?.paths
            const paths = Array.isArray(rawPaths)
              ? rawPaths.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
              : undefined
            const summaries = await store.summarizeRepos(service.runner, paths)
            json(res, { ok: true, value: summaries })
            return true
          }
          case '/api/window/state': {
            store.saveWindowState(payload)
            json(res, { ok: true, value: store.getSnapshot().windowState ?? null })
            return true
          }
          case '/api/window/rescue': {
            const body = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>
            const x = typeof body.x === 'number' && Number.isFinite(body.x) ? Math.round(body.x) : 80
            const y = typeof body.y === 'number' && Number.isFinite(body.y) ? Math.round(body.y) : 60
            const matchX = typeof body.curX === 'number' && Number.isFinite(body.curX) ? Math.round(body.curX) : 0
            const matchY = typeof body.curY === 'number' && Number.isFinite(body.curY) ? Math.round(body.curY) : 0
            const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'Git Panel'
            const moved = await rescueOffscreenWindow(x, y, matchX, matchY, title)
            if (moved && typeof body.width === 'number' && typeof body.height === 'number') {
              store.saveWindowState({ x, y, width: body.width, height: body.height, maximized: false })
            }
            json(res, { ok: true, value: { moved, windowState: store.getSnapshot().windowState ?? null } })
            return true
          }
          case '/api/server/restart': {
            if (!control?.restart) {
              json(res, { ok: false, error: { code: 'unsupported', message: 'restart unavailable' } }, 501)
              return true
            }
            res.once('finish', () => { setTimeout(() => control.restart?.(), 20) })
            json(res, { ok: true, value: { restarting: true } })
            return true
          }
          case '/api/server/shutdown': {
            if (!control?.shutdown) {
              json(res, { ok: false, error: { code: 'unsupported', message: 'shutdown unavailable' } }, 501)
              return true
            }
            res.once('finish', () => { setTimeout(() => control.shutdown?.(), 20) })
            json(res, { ok: true, value: { stopping: true } })
            return true
          }
          case '/api/ai/save': {
            const models = (payload as { models?: Array<Partial<AiModelConfig> & { keepExistingKey?: boolean }> } | null)?.models
            if (!Array.isArray(models)) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
            store.saveAiModels(models)
            json(res, { ok: true, value: store.getSnapshot() })
            return true
          }
          case '/api/ai/test': {
            const body = payload as (Partial<AiModelConfig> & { keepExistingKey?: boolean }) | null
            if (!body || typeof body.baseUrl !== 'string' || typeof body.model !== 'string') {
              json(res, { ok: false, error: BAD_REQUEST }, 400)
              return true
            }
            const saved = body.id ? store.getAiModels().find((m) => m.id === body.id) : undefined
            const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() !== ''
              ? body.apiKey.trim()
              : (body.keepExistingKey && saved ? saved.apiKey : '')
            const result = await testAiModel({
              id: body.id ?? 'test',
              name: body.name,
              baseUrl: body.baseUrl,
              apiKey,
              model: body.model,
              reasoningEffort: body.reasoningEffort,
            })
            json(res, result.ok
              ? { ok: true, value: result }
              : { ok: false, error: { code: 'ai-test-failed', message: result.message } })
            return true
          }
          default:
            json(res, { ok: false, error: { code: 'internal', message: `unknown route ${path}` } }, 404)
            return true
        }
      } catch (error) {
        json(res, { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } })
        return true
      }
    }

    const root = field(payload, 'path')
    if (root === null) {
      json(res, { ok: false, error: BAD_REQUEST }, 400)
      return true
    }

    try {
      switch (path) {
        case '/git-panel/current': {
          const value = await service.current(root)
          json(res, { ok: true, value })
          return true
        }
        case '/git-panel/branches': {
          const value = await service.branches(root)
          json(res, { ok: true, value })
          return true
        }
        case '/git-panel/graph': {
          const value = await service.graph(root)
          json(res, { ok: true, value })
          return true
        }
        case '/git-panel/tree': {
          const dir = typeof (payload as Record<string, unknown> | null)?.dir === 'string'
            ? ((payload as Record<string, unknown>).dir as string)
            : ''
          const value = await service.listDir(root, dir)
          json(res, { ok: true, value })
          return true
        }
        case '/git-panel/switch': {
          const branch = field(payload, 'branch')
          if (branch === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.switchBranch(root, branch)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/pull': {
          const value = await service.pull(root)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/fetch': {
          const value = await service.fetchAll(root)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/rename': {
          const branch = field(payload, 'branch')
          const newName = field(payload, 'newName')
          if (branch === null || newName === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.renameBranch(root, branch, newName)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/delete': {
          const branch = field(payload, 'branch')
          if (branch === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.deleteBranch(root, branch)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/delete-remote': {
          const branch = field(payload, 'branch')
          if (branch === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.deleteRemoteBranch(root, branch)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/merge': {
          const branch = field(payload, 'branch')
          if (branch === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.mergeBranch(root, branch)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/status': {
          const value = await service.status(root)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/commit': {
          const message = field(payload, 'message')
          if (message === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.commit(root, message)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/generate-commit-message': {
          const lang = field(payload, 'lang') === 'en' ? 'en' : 'zh'
          const stream = ndjsonStream(res)
          const abort = new AbortController()
          req.on('close', () => abort.abort())
          try {
            const value = await generateCommitMessage(store.getAiModels(), service, root, (event) => {
              if (!stream.isClosed()) stream.write(event)
            }, abort.signal, lang)
            if (!stream.isClosed()) {
              stream.write(value.ok
                ? { type: 'done', value: { message: value.message } }
                : { type: 'done', error: value.error })
            }
          } finally {
            stream.end()
          }
          return true
        }
        case '/git-panel/push': {
          const remote = field(payload, 'remote')
          const setUpstream = (payload as Record<string, unknown> | null)?.setUpstream === true
          const value = await service.push(root, remote ?? undefined, setUpstream)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/sync': {
          const value = await service.sync(root)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/stash-list': {
          const value = await service.stashList(root)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/stash-summary': {
          const value = await service.stashSummary(root)
          json(res, value.ok ? { ok: true, value: { entries: value.entries, files: value.files } } : { ok: false, error: value.error })
          return true
        }
        case '/git-panel/stash-push': {
          const message = field(payload, 'message')
          const value = await service.stashPush(root, message ?? undefined)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/stash-pop': {
          const value = await service.stashPop(root)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/diff': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const rawScope = (payload as Record<string, unknown> | null)?.scope
          const scope = rawScope === 'staged' || rawScope === 'unstaged' ? rawScope : 'worktree'
          const value = await service.diffFile(root, file, scope)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/diff-stat': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const rawScope = (payload as Record<string, unknown> | null)?.scope
          const scope = rawScope === 'staged' || rawScope === 'unstaged' ? rawScope : 'worktree'
          const value = await service.diffStatOf(root, file, scope)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/show-head': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.showHead(root, file)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/show-index': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.showIndex(root, file)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/save-file': {
          const file = field(payload, 'file')
          const content = typeof (payload as Record<string, unknown> | null)?.content === 'string'
            ? ((payload as Record<string, unknown>).content as string)
            : null
          if (file === null || content === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.saveFile(root, file, content)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/read-file': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.readFile(root, file)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/cancel': {
          service.runner?.cancel?.()
          json(res, { ok: true, value: { cancelled: true } })
          return true
        }
        case '/git-panel/set-credential': {
          const host = field(payload, 'host')
          const username = field(payload, 'username')
          const password = field(payload, 'password')
          if (!host || !username || !password) {
            json(res, { ok: false, error: BAD_REQUEST }, 400)
            return true
          }
          try {
            const { homedir } = await import('node:os')
            const { join } = await import('node:path')
            const { readFileSync, writeFileSync, existsSync } = await import('node:fs')
            const credPath = join(homedir(), '.git-credentials')
            const encodedUser = encodeURIComponent(username)
            const encodedPass = encodeURIComponent(password)

            const currentContent = existsSync(credPath) ? readFileSync(credPath, 'utf8') : ''
            const lines = currentContent.split('\n').filter((l) => l.includes(`@${host}`) === false)
            lines.push(`https://${encodedUser}:${encodedPass}@${host}`)
            writeFileSync(credPath, lines.join('\n').trim() + '\n', { encoding: 'utf8', mode: 0o600 })

            await service.runner.run(['config', '--global', `credential.https://${host}.provider`, 'generic'], root)
            await service.runner.run(['config', '--global', `credential.https://${host}.modalPrompt`, 'false'], root)
            await service.runner.run(['config', '--global', '--replace-all', `credential.https://${host}.helper`, 'store'], root)

            json(res, { ok: true, value: '凭据已安全绑定至当前仓库！' })
          } catch (e: unknown) {
            json(res, { ok: false, error: { code: 'credential-failed', message: e instanceof Error ? e.message : '保存凭据失败' } })
          }
          return true
        }
        case '/git-panel/file-status': {
          const value = await service.fileStatus(root)
          json(res, value.ok ? { ok: true, value: value.value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/stage': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.stageFile(root, file)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/unstage': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.unstageFile(root, file)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/discard': {
          const file = field(payload, 'file')
          const untracked = (payload as Record<string, unknown>).untracked === true
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.discardFile(root, file, untracked)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/open-path': {
          const file = field(payload, 'file')
          if (file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const reveal = (payload as Record<string, unknown>).reveal === true
          const value = await service.openPath(root, file, reveal)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/cherry-pick': {
          const sha = field(payload, 'sha')
          if (sha === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.cherryPick(root, sha)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/revert': {
          const sha = field(payload, 'sha')
          if (sha === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.revertCommit(root, sha)
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST })
          return true
        }
        case '/git-panel/commit-detail': {
          const sha = field(payload, 'sha')
          if (sha === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.commitDetail(root, sha)
          json(res, { ok: true, value })
          return true
        }
        case '/git-panel/commit-file-diff': {
          const sha = field(payload, 'sha')
          const file = field(payload, 'file')
          const oldPath = typeof (payload as Record<string, unknown>).oldPath === 'string'
            ? ((payload as Record<string, unknown>).oldPath as string)
            : undefined
          if (sha === null || file === null) { json(res, { ok: false, error: BAD_REQUEST }, 400); return true }
          const value = await service.commitFileDiff(root, sha, file, oldPath)
          json(res, { ok: true, value })
          return true
        }
        default:
          json(res, { ok: false, error: { code: 'internal', message: `unknown route ${path}` } }, 404)
          return true
      }
    } catch (error) {
      const gitError: GitError = (error as { gitError?: GitError }).gitError
        ?? { code: 'internal', message: String(error instanceof Error ? error.message : error) }
      if (res.headersSent) {
        try {
          res.end()
        } catch {
          /* 已断开 */
        }
        return true
      }
      json(res, { ok: false, error: gitError })
      return true
    }
  }
}
