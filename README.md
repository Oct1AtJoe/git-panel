# Git Panel

> 独立免 Agent 本地 Git 桌面工作台（Node 本地 HTTP 服务 + Edge `--app` 独立桌面窗 + React 18 三栏界面）  
> Agent-free standalone local Git desktop workbench (Local Node HTTP server + Microsoft Edge `--app` window + 3-column React 18 UI).

[中文文档](#中文文档) · [English](#english)

---

## 界面预览 / Screenshots

### 1. 三栏工作台与虚拟化 Commit DAG 图谱 / 3-Column Workbench & Virtualized Commit Graph

多仓库持久侧边栏、分支与变更工作区、以及虚拟化着色提交泳道图协同操作。  
Multi-repo persistent sidebar, branches/changes panel, and virtualized multi-lane commit DAG working side by side.

![Git Panel 三栏工作台与 Commit DAG 图谱](docs/screenshots/workbench-graph.jpg)

### 2. 父目录批量扫描导入仓库 / Batch Folder Scanning & Multi-Repo Import

指定上级工作区目录（最多扫描 3 层），自动识别 Git 仓库并一键勾选导入本地持久化列表。  
Pick or enter a parent directory (scans up to 3 levels deep) to discover and batch-import local Git repositories.

![父目录批量扫描导入仓库弹窗](docs/screenshots/batch-scan-modal.jpg)

### 3. AI 提交信息多模型优先级配置 / AI Commit Message & Multi-Model Fallback Config

对接标准 OpenAI 兼容接口（DeepSeek / OpenAI / 中转 / 本地 Ollama），支持连通性测试与优先级自动降级；密钥仅保存在本地 `~/.git-panel/state.json`。  
Connect any OpenAI-compatible endpoint (DeepSeek / OpenAI / custom proxy / local Ollama) with connection testing and priority fallback. Keys stay strictly local in `~/.git-panel/state.json`.

![AI 提交信息模型配置弹窗](docs/screenshots/ai-config-modal.jpg)

---

<a id="中文文档"></a>
## 中文文档

### 核心功能

- **多仓库本地持久化侧栏**：支持无限添加本地仓库、Windows 原生现代文件夹选择弹窗、父目录批量扫描导入、内联别名、置顶排序、失效目录检测与一键清理，并自动实时汇总各仓库分支与未提交改动计数。
- **完整分支管理**：本地与远程分支分组展示、领先/落后（`ahead/behind`）计数、搜索过滤、切换分支、Pull、Fetch All、重命名、合并与删除本地/远程分支；顶栏内置快速分支切换胶囊（`BranchChip`）。
- **虚拟化 Commit DAG 提交图**：多分支泳道着色、分支 Tip 标签、按分支筛选与提交关键词搜索、点击查看提交详情与文件树变更、支持 Cherry-pick、Revert 与复制完整 SHA。
- **工作区变更与 VS Code 风格 Diff / 冲突处理**：
  - 已暂存 / 未暂存独立分组、单文件及批量暂存/取消暂存/丢弃改动；
  - 双栏（Split）/ 单栏（Unified）切换、自动换行、字体大小调节、行内直接编辑并写盘保存；
  - 合并冲突块检测与三选一快速解决（保留当前 `ours` / 采用传入 `theirs` / 保留双方 `both`）。
- **全量工作区文件树**：按层级懒加载仓库目录，展示 `M / A / U / D / R / C` 状态字母徽章与目录变动标记；未修改文件支持右侧只读源码预览。
- **AI 提交信息生成与通用排查 Prompt**：根据当前暂存区（或未暂存）Diff 流式生成 Commit Message（带模型降级过程展示与中途取消）；内置一键复制代码审查 / 冲突排查 Prompt 至剪贴板。
- **独立桌面窗与生命周期管理**：
  - 通过独立 `--user-data-dir` 拉起 Microsoft Edge `--app` 无地址栏窗口，互不干扰日常浏览器；
  - 本地持久化记忆窗口位置、大小与最大化状态，并具备拔除扩展屏后离屏自动拉回保护；
  - 单实例锁复用（再次启动传入新仓库路径时直接打开并切换至该仓库）；
  - 顶栏集成中 / 英 / 西三语切换、浅色 / 深色精密工程主题、**「重启」**（同端口接力重启并刷新载入最新构建产物）与 **「退出」**（彻底释放端口并清理锁文件）。

### 环境要求

- **Node.js 20+**
- **Git CLI**（系统 `PATH` 可调用 `git`）
- **浏览器**：Windows 推荐 Microsoft Edge（自动使用 `--app` 无地址栏桌面窗）；若未检测到 Edge/Chrome 或在其它系统上运行，会自动调用系统默认浏览器打开。

### 快速开始

仓库内已附带预编译产物 `dist/`，克隆后无需安装依赖即可直接运行：

```bash
# 直接运行当前工作目录或指定仓库路径
node bin/git-panel.mjs
node bin/git-panel.mjs D:\path\to\your-repo
```

如需从源码开发与重新构建：

```bash
pnpm install
pnpm typecheck
pnpm build
```

#### Windows 无黑框桌面快捷方式

仓库 `bin/` 目录自带无控制台启动脚本与图标：
- [bin/launch-git-panel.vbs](bin/launch-git-panel.vbs)：通过 `wscript.exe` 后台静默启动 `node.exe`（可按本机 Node 安装路径自行核对 `nodeExe` 与 `scriptPath`）
- [bin/git-panel.ico](bin/git-panel.ico)：桌面快捷方式图标

创建桌面快捷方式时目标填写：

```text
wscript.exe //B //NoLogo "E:\vibeCoding\git-panel\bin\launch-git-panel.vbs"
```

### 命令行参数

```bash
node bin/git-panel.mjs [repo-path] [options]
```

| 参数 | 说明 |
| --- | --- |
| `[repo-path]` | 可选，启动时打开并激活该仓库；未指定且当前终端 `cwd` 是 Git 仓库时自动打开当前目录 |
| `--port <n>` / `--port=<n>` | 指定固定监听端口（默认 `0` 由系统分配并复用已运行实例） |
| `--browser` | 强制使用系统默认浏览器标签页打开，而非独立 `--app` 窗口 |
| `--no-open` | 仅启动本地 HTTP 服务，不自动弹出窗口 |
| `--lock` | 即使显式传 `--port` 也写入/维护 `running.json` 实例锁 |

### 本地持久化数据（位于 `~/.git-panel/`）

所有用户隐私数据均保存在用户主目录，不会写入仓库目录：

| 路径 | 作用 |
| --- | --- |
| `~/.git-panel/state.json` | 已存仓库列表（路径/别名/置顶/激活项）、AI 模型配置与密钥、桌面窗口位置尺寸记忆 `windowState`（带原子写入与 `.bak` 损坏恢复） |
| `~/.git-panel/running.json` | 记录默认运行实例的 `port` 与 `pid`，供单实例检测与复用 |
| `~/.git-panel/edge-profile/` | 桌面独立窗专用的 Edge Profile 目录 |

*(可通过环境变量 `GIT_PANEL_STATE_FILE`、`GIT_PANEL_LOCK_FILE`、`GIT_PANEL_EDGE_PROFILE` 覆盖上述路径。)*

---

<a id="english"></a>
## English

### Overview

**Git Panel** is a standalone, agent-free local Git desktop workbench. It runs a local Node HTTP server on `127.0.0.1` paired with a Microsoft Edge `--app` frameless-address-bar window and a 3-column React 18 interface—requiring no IDE extension, host plugin, or external agent runtime.

### Key Features

- **Persistent Multi-Repository Sidebar**: Store unlimited local repositories with native Windows modern folder picker (`IFileOpenDialog`), recursive parent-directory batch scanning (up to 3 levels), inline aliases, pinning, missing-path pruning, and live branch/dirty counts.
- **Branch Management**: Grouped local & remote branches with ahead/behind counts, search, checkout, pull, fetch all, rename, merge, delete local/remote branches, and a quick-switch `BranchChip` in the top bar.
- **Virtualized Commit DAG Graph**: Color-coded branch lanes, ref tips, branch filter & commit search, commit detail inspection with file tree, cherry-pick, revert, and one-click SHA copy.
- **Working Tree & VS Code-Style Diff / Conflict Resolver**:
  - Separate staged and unstaged lists with per-file & batch stage/unstage/discard;
  - Split / Unified diff views, word-wrap toggle, font size stepper, direct inline editing & disk save;
  - Visual 3-way merge conflict resolution (`ours` / `theirs` / `both`).
- **Workspace File Explorer**: Lazy-loaded full repository file tree with `M / A / U / D / R / C` status letters, dirty-directory indicators, and read-only file preview for clean files.
- **AI Commit Message & Agent-Agnostic Prompts**: Streams commit messages from staged/working diffs via any OpenAI-compatible `/chat/completions` endpoint (DeepSeek, OpenAI, custom proxies, local Ollama) with ordered model fallback and cancellation; includes one-click clipboard copy for code review & conflict-resolution prompts.
- **Desktop Window Ergonomics & Lifecycle Controls**:
  - Isolated Edge `--user-data-dir` prevents conflicts with your regular browser profile;
  - Remembers window position, dimensions, and maximized state in `~/.git-panel/state.json`, with automatic off-screen rescue if an external monitor is unplugged;
  - Top-bar controls for **ZH / EN / ES** language switching, Light / Dark themes, **Restart** (same-port handover & auto-reload to pick up fresh builds), and **Quit** (cleanly stops background Node process & lock file).

### Requirements

- **Node.js 20+**
- **Git CLI** available on `PATH`
- **Browser**: Microsoft Edge (or Chrome) on Windows for `--app` desktop window mode; falls back to the OS default browser on other platforms.

### Quick Start

Prebuilt artifacts are included under `dist/`, so you can run directly without installing build tools:

```bash
# Launch directly (auto-opens cwd if it is a Git repo, or pass a repo path)
node bin/git-panel.mjs
node bin/git-panel.mjs /path/to/your-repo
```

To build from source:

```bash
pnpm install
pnpm typecheck
pnpm build
```

### CLI Options

| Flag | Description |
| --- | --- |
| `[repo-path]` | Optional repository path to open and activate on launch |
| `--port <n>` / `--port=<n>` | Bind a fixed port instead of random port `0` |
| `--browser` | Open in default browser tab instead of Edge `--app` window |
| `--no-open` | Start the local HTTP server without launching a UI window |
| `--lock` | Maintain `running.json` instance lock even with an explicit `--port` |

### Local Storage (`~/.git-panel/`)

All user state stays outside the repository under your home directory:

- `~/.git-panel/state.json` (+ `.bak`): saved repositories, AI model settings, and `windowState`
- `~/.git-panel/running.json`: active default instance `port` & `pid`
- `~/.git-panel/edge-profile/`: isolated Chromium user data directory for the desktop window

*(Overridable via `GIT_PANEL_STATE_FILE`, `GIT_PANEL_LOCK_FILE`, and `GIT_PANEL_EDGE_PROFILE`.)*
