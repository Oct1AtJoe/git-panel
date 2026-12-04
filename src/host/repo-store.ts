/**
 * 独立版本地状态管理（无限仓库列表、别名/置顶、父目录扫描批量导入、AI 模型配置）
 * 与 Windows 原生文件夹选择弹窗。状态保存于 `~/.git-panel/state.json`。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { AiModelConfig, AppConfigSnapshot, RepoEntry, RepoSummary, ScannedRepo, WindowState } from '../core/types.ts'
import type { GitRunner, WorkspaceGate } from './git-service.ts'

interface PersistedState {
  repoEntries: RepoEntry[]
  /** 向后兼容旧字段，同步写出 string[]。 */
  repos?: string[]
  activeRepo: string
  aiModels: AiModelConfig[]
  windowState?: WindowState
}

const MIN_WIN_W = 360
const MAX_WIN_W = 7680
const MIN_WIN_H = 260
const MAX_WIN_H = 4320

function finiteInt(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const n = Math.round(v)
  return n >= min && n <= max ? n : undefined
}

function sanitizeWindowState(raw: unknown): WindowState | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const obj = raw as Record<string, unknown>
  const width = finiteInt(obj.width, MIN_WIN_W, MAX_WIN_W)
  const height = finiteInt(obj.height, MIN_WIN_H, MAX_WIN_H)
  const x = finiteInt(obj.x, -4096, MAX_WIN_W)
  const y = finiteInt(obj.y, -2160, MAX_WIN_H)
  const maximized = obj.maximized === true

  if (width !== undefined && height !== undefined) {
    return {
      width,
      height,
      ...(x !== undefined && y !== undefined ? { x, y } : {}),
      ...(maximized ? { maximized: true } : {}),
    }
  }
  return undefined
}

const SKIP_SCAN_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', '.turbo', '__pycache__', '.venv', 'venv'])

function sortEntries(entries: RepoEntry[]): RepoEntry[] {
  const pinned = entries.filter((e) => e.pinned === true)
  const normal = entries.filter((e) => e.pinned !== true)
  return [...pinned, ...normal]
}

/**
 * 校验并收敛当前选中仓库：优先保持仍在列表且磁盘存活的 candidate；
 * 若已删除或已不在列表，则自动回落到有序列表中首个存活目录（均无效则返回空）。
 */
function resolveValidActiveRepo(entries: readonly RepoEntry[], candidate: string): string {
  if (candidate !== '' && entries.some((e) => e.path === candidate) && existsSync(candidate)) {
    return candidate
  }
  return entries.find((e) => existsSync(e.path))?.path ?? ''
}

export class RepoStore {
  private readonly stateFile: string
  private state: PersistedState
  private lastMtimeMs = -1

  constructor(stateFile = process.env.GIT_PANEL_STATE_FILE || join(homedir(), '.git-panel', 'state.json')) {
    this.stateFile = stateFile
    this.state = this.load()
  }

  private resolveStoredPath(input: string): string {
    if (this.state.repoEntries.some((e) => e.path === input)) return input
    try { return realpathSync.native(input) } catch { return input }
  }

  private parseStateFile(file: string): PersistedState | null {
    try {
      if (!existsSync(file)) return null
      const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
      const raw = JSON.parse(text) as Partial<PersistedState>
      const seen = new Set<string>()
      const entries: RepoEntry[] = []

      if (Array.isArray(raw.repoEntries)) {
        for (const item of raw.repoEntries) {
          if (item && typeof item.path === 'string' && item.path.trim() !== '' && !seen.has(item.path)) {
            seen.add(item.path)
            entries.push({
              path: item.path,
              ...(typeof item.alias === 'string' && item.alias.trim() !== '' ? { alias: item.alias.trim() } : {}),
              ...(item.pinned === true ? { pinned: true } : {}),
              ...(typeof item.addedAt === 'number' ? { addedAt: item.addedAt } : {}),
            })
          }
        }
      } else if (Array.isArray(raw.repos)) {
        for (const p of raw.repos) {
          if (typeof p === 'string' && p.trim() !== '' && !seen.has(p)) {
            seen.add(p)
            entries.push({ path: p, addedAt: Date.now() })
          }
        }
      }

      const orderedEntries = sortEntries(entries)
      const rawActiveRepo = typeof raw.activeRepo === 'string' ? raw.activeRepo : ''
      const activeRepo = resolveValidActiveRepo(orderedEntries, rawActiveRepo)
      const aiModels = Array.isArray(raw.aiModels)
        ? raw.aiModels.filter((m): m is AiModelConfig =>
            typeof m === 'object' && m !== null && typeof m.baseUrl === 'string' && typeof m.model === 'string')
        : []
      const windowState = sanitizeWindowState(raw.windowState)
      return {
        repoEntries: orderedEntries,
        activeRepo,
        aiModels,
        ...(windowState ? { windowState } : {}),
      }
    } catch {
      return null
    }
  }

  private load(): PersistedState {
    const primary = this.parseStateFile(this.stateFile)
    if (primary) {
      try { this.lastMtimeMs = statSync(this.stateFile).mtimeMs } catch { this.lastMtimeMs = -1 }
      return primary
    }
    const backup = this.parseStateFile(`${this.stateFile}.bak`)
    if (backup) {
      this.lastMtimeMs = -1
      return backup
    }
    this.lastMtimeMs = -1
    return { repoEntries: [], activeRepo: '', aiModels: [] }
  }

  /** 若磁盘上的 state.json 被外部或其它实例更新过，操作前先热同步，避免旧内存覆盖。 */
  private syncIfNewer(): void {
    try {
      if (!existsSync(this.stateFile)) return
      const mtimeMs = statSync(this.stateFile).mtimeMs
      if (mtimeMs !== this.lastMtimeMs) {
        this.state = this.load()
      }
    } catch {
      /* 忽略 stat 瞬时失败 */
    }
  }

  /** 确保 activeRepo 仍指向存活且在列中的仓库；若已被删除则回落到兜底项并落盘。 */
  private reconcileActiveRepo(persistIfChanged = false): void {
    const ordered = sortEntries(this.state.repoEntries)
    const next = resolveValidActiveRepo(ordered, this.state.activeRepo)
    if (next !== this.state.activeRepo) {
      this.state.activeRepo = next
      if (persistIfChanged) this.save()
    }
  }

  private save(): void {
    this.state.repoEntries = sortEntries(this.state.repoEntries)
    this.state.repos = this.state.repoEntries.map((e) => e.path)
    mkdirSync(dirname(this.stateFile), { recursive: true })
    if (this.lastMtimeMs !== -1 && existsSync(this.stateFile)) {
      try { copyFileSync(this.stateFile, `${this.stateFile}.bak`) } catch { /* 忽略备份失败 */ }
    }
    const tmpFile = `${this.stateFile}.${process.pid}.tmp`
    writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmpFile, this.stateFile)
    try { this.lastMtimeMs = statSync(this.stateFile).mtimeMs } catch { this.lastMtimeMs = Date.now() }
  }

  async openRepo(inputPath: string, activate = true): Promise<{ ok: true; canonical: string } | { ok: false; code: string; error: string }> {
    this.syncIfNewer()
    const trimmed = inputPath.trim().replace(/^["']+|["']+$/g, '')
    if (!trimmed) return { ok: false, code: 'empty-path', error: '路径不能为空' }
    try {
      const canonical = await realpath(trimmed)
      const info = await stat(canonical)
      if (!info.isDirectory()) return { ok: false, code: 'not-directory', error: '目标路径不是目录' }
      const existing = this.state.repoEntries.find((e) => e.path === canonical)
      if (!existing) {
        this.state.repoEntries.push({ path: canonical, addedAt: Date.now() })
      }
      if (activate || !this.state.activeRepo) {
        this.state.activeRepo = canonical
      }
      this.save()
      return { ok: true, canonical }
    } catch {
      return { ok: false, code: 'path-not-accessible', error: `目录不存在或无法访问：${trimmed}` }
    }
  }

  async batchAddRepos(paths: string[]): Promise<{ added: string[]; failed: string[] }> {
    const added: string[] = []
    const failed: string[] = []
    for (const raw of paths) {
      const res = await this.openRepo(raw, false)
      if (res.ok) added.push(res.canonical)
      else failed.push(raw)
    }
    if (!this.state.activeRepo && added.length > 0) {
      this.state.activeRepo = added[0]!
      this.save()
    }
    return { added, failed }
  }

  selectRepo(canonical: string): boolean {
    this.syncIfNewer()
    const key = this.resolveStoredPath(canonical)
    if (!this.state.repoEntries.some((e) => e.path === key)) return false
    this.state.activeRepo = key
    this.save()
    return true
  }

  updateRepo(canonical: string, patch: { alias?: string; pinned?: boolean }): boolean {
    this.syncIfNewer()
    const key = this.resolveStoredPath(canonical)
    const entry = this.state.repoEntries.find((e) => e.path === key)
    if (!entry) return false
    if (patch.alias !== undefined) {
      const clean = patch.alias.trim()
      if (clean === '') delete entry.alias
      else entry.alias = clean
    }
    if (patch.pinned !== undefined) {
      if (patch.pinned) entry.pinned = true
      else delete entry.pinned
    }
    this.save()
    return true
  }

  removeRepo(canonical: string): void {
    this.syncIfNewer()
    const key = this.resolveStoredPath(canonical)
    this.state.repoEntries = this.state.repoEntries.filter((e) => e.path !== key)
    if (this.state.activeRepo === key) {
      this.state.activeRepo = resolveValidActiveRepo(sortEntries(this.state.repoEntries), '')
    }
    this.save()
  }

  pruneMissingRepos(): number {
    this.syncIfNewer()
    const before = this.state.repoEntries.length
    this.state.repoEntries = this.state.repoEntries.filter((e) => existsSync(e.path))
    this.reconcileActiveRepo(false)
    const removed = before - this.state.repoEntries.length
    if (removed > 0) this.save()
    return removed
  }

  async scanGitRepos(rootDir: string, maxDepth = 3): Promise<{ ok: true; root: string; repos: ScannedRepo[] } | { ok: false; code: string; error: string }> {
    const trimmed = rootDir.trim().replace(/^["']+|["']+$/g, '')
    if (!trimmed) return { ok: false, code: 'empty-scan-dir', error: '扫描目录不能为空' }
    let root: string
    try {
      root = await realpath(trimmed)
      const st = await stat(root)
      if (!st.isDirectory()) return { ok: false, code: 'not-directory', error: '所选路径不是目录' }
    } catch {
      return { ok: false, code: 'path-not-accessible', error: `目录不存在或无法访问：${trimmed}` }
    }

    const existingSet = new Set(this.state.repoEntries.map((e) => e.path))
    const found: ScannedRepo[] = []
    const visited = new Set<string>()

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (visited.has(dir)) return
      visited.add(dir)

      if (existsSync(join(dir, '.git'))) {
        found.push({
          path: dir,
          name: basename(dir) || dir,
          alreadyAdded: existingSet.has(dir),
        })
        return
      }
      if (depth >= maxDepth) return

      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (entry.name.startsWith('.') || SKIP_SCAN_DIRS.has(entry.name)) continue
        await walk(join(dir, entry.name), depth + 1)
      }
    }

    await walk(root, 0)
    found.sort((a, b) => a.name.localeCompare(b.name))
    return { ok: true, root, repos: found }
  }

  async summarizeRepos(runner: GitRunner, targetPaths?: string[]): Promise<Record<string, RepoSummary>> {
    const paths = (targetPaths && targetPaths.length > 0 ? targetPaths : this.state.repoEntries.map((e) => e.path))
    const out: Record<string, RepoSummary> = {}

    for (const p of paths) {
      if (!existsSync(p)) {
        out[p] = { path: p, exists: false, isGit: false, branch: '', changedCount: 0 }
        continue
      }
      if (!existsSync(join(p, '.git'))) {
        // 可能是子目录或 worktree，仍尝试快速 rev-parse
        const top = await runner.run(['rev-parse', '--is-inside-work-tree'], p)
        if (top.exitCode !== 0) {
          out[p] = { path: p, exists: true, isGit: false, branch: '', changedCount: 0 }
          continue
        }
      }
      const [brRun, stRun] = await Promise.all([
        runner.run(['symbolic-ref', '--quiet', '--short', 'HEAD'], p),
        runner.run(['status', '--porcelain', '--untracked-files=all'], p),
      ])
      let branch = brRun.exitCode === 0 ? brRun.stdout.trim() : ''
      if (!branch) {
        const headRun = await runner.run(['rev-parse', '--short', 'HEAD'], p)
        branch = headRun.exitCode === 0 ? `@${headRun.stdout.trim()}` : ''
      }
      const changedCount = stRun.exitCode === 0
        ? stRun.stdout.split('\n').filter((l) => l.trim() !== '').length
        : 0
      out[p] = { path: p, exists: true, isGit: true, branch, changedCount }
    }
    return out
  }

  getSnapshot(): AppConfigSnapshot {
    this.syncIfNewer()
    this.reconcileActiveRepo(true)
    const entries = sortEntries(this.state.repoEntries)
    return {
      repos: entries.map((e) => e.path),
      repoEntries: entries,
      activeRepo: this.state.activeRepo,
      aiModels: this.state.aiModels.map((m) => ({
        id: m.id,
        name: m.name,
        baseUrl: m.baseUrl,
        model: m.model,
        reasoningEffort: m.reasoningEffort,
        hasApiKey: m.apiKey.trim() !== '',
      })),
      ...(this.state.windowState ? { windowState: this.state.windowState } : {}),
    }
  }

  /** 持久化窗口位置/尺寸/最大化标记；最大化时不覆写上次正常尺寸，无变化时跳过写盘。 */
  saveWindowState(incoming: unknown): boolean {
    if (typeof incoming !== 'object' || incoming === null) return false
    this.syncIfNewer()
    const body = incoming as Record<string, unknown>
    const prev = this.state.windowState
    const next = body.maximized === true
      ? {
          width: prev?.width ?? 1360,
          height: prev?.height ?? 860,
          ...(prev?.x !== undefined && prev?.y !== undefined ? { x: prev.x, y: prev.y } : {}),
          maximized: true as const,
        }
      : sanitizeWindowState(incoming)
    if (!next) return false

    if (
      prev &&
      prev.width === next.width &&
      prev.height === next.height &&
      prev.x === next.x &&
      prev.y === next.y &&
      Boolean(prev.maximized) === Boolean(next.maximized)
    ) {
      return true
    }

    this.state.windowState = next
    this.save()
    return true
  }

  getAiModels(): AiModelConfig[] {
    this.syncIfNewer()
    return this.state.aiModels
  }

  saveAiModels(incoming: Array<Partial<AiModelConfig> & { keepExistingKey?: boolean }>): void {
    this.syncIfNewer()
    const prevById = new Map(this.state.aiModels.map((m) => [m.id, m]))
    const next: AiModelConfig[] = []
    for (const item of incoming) {
      const baseUrl = typeof item.baseUrl === 'string' ? item.baseUrl.trim() : ''
      const model = typeof item.model === 'string' ? item.model.trim() : ''
      if (!baseUrl || !model) continue
      const id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id.trim() : `${Date.now()}-${next.length}`
      const prev = prevById.get(id)
      const apiKey = typeof item.apiKey === 'string' && item.apiKey.trim() !== ''
        ? item.apiKey.trim()
        : (item.keepExistingKey && prev ? prev.apiKey : '')
      next.push({
        id,
        name: typeof item.name === 'string' && item.name.trim() !== '' ? item.name.trim() : undefined,
        baseUrl,
        apiKey,
        model,
        reasoningEffort: typeof item.reasoningEffort === 'string' && item.reasoningEffort.trim() !== ''
          ? item.reasoningEffort.trim()
          : undefined,
      })
    }
    this.state.aiModels = next
    this.save()
  }

  createWorkspaceGate(): WorkspaceGate {
    return async (path: string) => {
      this.syncIfNewer()
      let canonical: string
      try {
        canonical = await realpath(path)
      } catch {
        return { ok: false, error: { code: 'workspace-unknown', message: 'path does not resolve on disk' } }
      }
      if (this.state.repoEntries.some((e) => e.path === canonical)) {
        return { ok: true, canonical }
      }
      return { ok: false, error: { code: 'workspace-unknown', message: 'path is not an opened repository' } }
    }
  }
}

const WIN_FOLDER_PICKER_CS = `
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;

public static class GitPanelFolderPicker {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  public delegate bool EnumThreadProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint tid, EnumThreadProc p, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);

  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialogRCW {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

  public static string Pick(string title, string initialDir) {
    uint tid = GetCurrentThreadId();
    int attempts = 0;
    Timer timer = null;
    // 无控制台隐藏进程拉起的对话框需显式 SW_SHOW 一次并置前，发现后立即停表避免抢焦点
    timer = new Timer(_ => {
      if (++attempts > 40) return;
      bool shown = false;
      EnumThreadWindows(tid, (h, l) => {
        var sb = new StringBuilder(64);
        GetClassName(h, sb, 64);
        if (sb.ToString() == "#32770") {
          ShowWindow(h, 5);
          BringWindowToTop(h);
          SetForegroundWindow(h);
          shown = true;
        }
        return true;
      }, IntPtr.Zero);
      if (shown) {
        try { timer.Change(Timeout.Infinite, Timeout.Infinite); } catch {}
      }
    }, null, 60, 120);

    try {
      var dlg = (IFileOpenDialog)new FileOpenDialogRCW();
      uint opts;
      dlg.GetOptions(out opts);
      dlg.SetOptions(opts | 0x20 | 0x40 | 0x800);
      if (!string.IsNullOrEmpty(title)) dlg.SetTitle(title);
      if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir)) {
        Guid g = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
        IShellItem item;
        if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref g, out item) == 0 && item != null) {
          dlg.SetFolder(item);
        }
      }
      IntPtr fg = GetForegroundWindow();
      IntPtr owner = (fg != IntPtr.Zero && IsWindowVisible(fg)) ? fg : IntPtr.Zero;
      if (dlg.Show(owner) != 0) return "";
      IShellItem res;
      dlg.GetResult(out res);
      string path;
      res.GetDisplayName(0x80058000, out path);
      return path ?? "";
    } finally {
      timer.Dispose();
    }
  }
}
`

const WIN_FOLDER_PICKER_B64 = Buffer.from(
  `$ProgressPreference = 'SilentlyContinue'\n` +
  `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n` +
  `Add-Type -TypeDefinition @'\n${WIN_FOLDER_PICKER_CS}\n'@ -Language CSharp\n` +
  `$picked = [GitPanelFolderPicker]::Pick($env:GIT_PANEL_PICK_TITLE, $env:GIT_PANEL_PICK_DIR)\n` +
  `if ($picked) { [Console]::Out.Write($picked) }`,
  'utf16le',
).toString('base64')

let activePicker: {
  child: ChildProcess
  promise: Promise<{ cancelled: boolean; path?: string; error?: string }>
} | null = null

export function cleanupDialogs(): void {
  if (!activePicker) return
  try { activePicker.child.kill() } catch {}
  activePicker = null
}

const WIN_RESCUE_CS = `
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class GitPanelWinRescue {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr ins, int x, int y, int cx, int cy, uint flags);

  public static void Move(string titleSub, int x, int y, int matchX, int matchY) {
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256);
      GetWindowText(h, sb, 256);
      if (sb.ToString().Contains(titleSub)) {
        RECT r;
        if (GetWindowRect(h, out r) && Math.Abs(r.Left - matchX) <= 40 && Math.Abs(r.Top - matchY) <= 40) {
          SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, 0x0001 | 0x0004); // SWP_NOSIZE | SWP_NOZORDER
        }
      }
      return true;
    }, IntPtr.Zero);
  }
}
`

const WIN_RESCUE_B64 = Buffer.from(
  `$ProgressPreference = 'SilentlyContinue'\n` +
  `Add-Type -TypeDefinition @'\n${WIN_RESCUE_CS}\n'@ -Language CSharp\n` +
  `[GitPanelWinRescue]::Move($env:GIT_PANEL_RESCUE_TITLE, [int]$env:GIT_PANEL_RESCUE_X, [int]$env:GIT_PANEL_RESCUE_Y, [int]$env:GIT_PANEL_MATCH_X, [int]$env:GIT_PANEL_MATCH_Y)`,
  'utf16le',
).toString('base64')

/** 仅在检测到窗口落在拔掉的副屏外时，把匹配坐标的可见窗挪回当前可用主屏工作区。 */
export function rescueOffscreenWindow(x = 80, y = 60, matchX = 0, matchY = 0, titleSub = 'Git Panel'): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', WIN_RESCUE_B64], {
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        GIT_PANEL_RESCUE_TITLE: titleSub,
        GIT_PANEL_RESCUE_X: String(Math.round(x)),
        GIT_PANEL_RESCUE_Y: String(Math.round(y)),
        GIT_PANEL_MATCH_X: String(Math.round(matchX)),
        GIT_PANEL_MATCH_Y: String(Math.round(matchY)),
      },
    })
    const timer = setTimeout(() => { try { child.kill() } catch {} resolve(false) }, 5000)
    child.on('error', () => { clearTimeout(timer); resolve(false) })
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0) })
  })
}

/** 唤起 Windows 原生现代文件夹选择框（单实例互斥防重入；非 Windows 返回 unsupported）。 */
export function pickDirectoryDialog(initialDir?: string, title = '选择 Git 仓库目录'): Promise<{ cancelled: boolean; path?: string; error?: string; errorCode?: string }> {
  if (process.platform !== 'win32') {
    return Promise.resolve({ cancelled: true, errorCode: 'picker-unsupported', error: '当前系统暂不支持原生弹窗，请直接输入路径' })
  }
  if (activePicker) {
    return activePicker.promise
  }

  let childRef!: ChildProcess
  const promise = new Promise<{ cancelled: boolean; path?: string; error?: string; errorCode?: string }>((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-Sta', '-EncodedCommand', WIN_FOLDER_PICKER_B64], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_PANEL_PICK_TITLE: title,
        GIT_PANEL_PICK_DIR: initialDir ?? '',
      },
    })
    childRef = child

    let out = ''
    let err = ''
    let settled = false
    const finish = (res: { cancelled: boolean; path?: string; error?: string; errorCode?: string }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (activePicker?.child === child) activePicker = null
      resolve(res)
    }

    // 安全兜底（10 分钟），防止异常进程永久挂起
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish({ cancelled: true, errorCode: 'picker-timeout', error: '选择文件夹超时，请重试或直接输入路径' })
    }, 10 * 60_000)

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (c: string) => { out += c })
    child.stderr?.on('data', (c: string) => { err += c })
    child.on('error', (e) => finish({ cancelled: true, error: e.message }))
    child.on('close', () => {
      const selected = out.trim()
      if (selected) finish({ cancelled: false, path: selected })
      else finish({ cancelled: true, ...(err.trim() ? { error: err.trim() } : {}) })
    })
  })

  activePicker = { child: childRef, promise }
  return promise
}
