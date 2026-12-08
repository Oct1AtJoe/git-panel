# Git Panel

> 独立免 Agent 本地 Git 桌面工作台（Tauri 2 · Rust 原生后端 + WebView2 轻量桌面窗 + React 18 三栏界面）  
> Agent-free standalone local Git desktop workbench (Tauri 2: pure Rust backend + native WebView2 window + 3-column React 18 UI, zero Node runtime required).

[中文文档](#中文文档) · [English](#english)

---

## 界面预览 / Screenshots

### 1. 三栏工作台、Commit DAG 图谱与设置面板 / 3-Column Workbench, Commit DAG & Settings

多仓库持久侧边栏、分支与变更工作区、虚拟化着色提交泳道图，以及主题 / 语言 / 界面缩放控制。  
Multi-repo persistent sidebar, branches/changes panel, virtualized multi-lane commit DAG, and workbench settings popover.

![Git Panel 三栏工作台与 Commit DAG 图谱](docs/screenshots/workbench-graph.png)

### 2. 父目录批量扫描导入仓库 / Batch Folder Scanning & Multi-Repo Import

指定上级工作区目录（最多扫描 3 层），自动识别 Git 仓库并一键勾选导入本地持久化列表。  
Pick or enter a parent directory (scans up to 3 levels deep) to discover and batch-import local Git repositories.

![父目录批量扫描导入仓库弹窗](docs/screenshots/batch-scan-modal.png)

### 3. AI 提交信息多模型优先级配置 / AI Commit Message & Multi-Model Fallback Config

对接标准 OpenAI 兼容接口（DeepSeek / OpenAI / 中转 / 本地 Ollama），支持连通性测试与优先级自动降级；密钥仅保存在本地 `~/.git-panel/state.json`。  
Connect any OpenAI-compatible endpoint (DeepSeek / OpenAI / custom proxy / local Ollama) with connection testing and priority fallback. Keys stay strictly local in `~/.git-panel/state.json`.

![AI 提交信息模型配置弹窗](docs/screenshots/ai-config-modal.png)

---

<a id="中文文档"></a>
## 中文文档

### 核心功能

- **多仓库本地持久化侧栏**：支持无限添加本地仓库、原生目录选择弹窗（`tauri-plugin-dialog`）、父目录批量扫描导入、内联别名、置顶排序、失效目录检测与一键清理，并实时汇总各仓库分支与未提交改动计数。
- **完整分支管理**：本地与远程分支分组展示、领先/落后（`ahead/behind`）计数、搜索过滤、切换分支、Pull、Fetch All、重命名、合并与删除本地/远程分支；顶栏内置快速分支切换胶囊（`BranchChip`）。
- **虚拟化 Commit DAG 提交图**：多分支泳道着色、分支 Tip 标签、按分支筛选与提交关键词搜索、切回前台即刷与可见时 15 秒低频自动轮询；点击查看提交详情与文件树变更，支持 Cherry-pick、Revert 与复制完整 SHA。
- **工作区变更与 VS Code 风格 Diff / 冲突处理**：
  - 已暂存 / 未暂存独立分组、单文件及批量暂存/取消暂存/丢弃改动；点击变更项自动刷新右侧工作区清单并精准跳转；
  - 双栏（Split）/ 单栏（Unified）切换、自动换行、字体大小调节、行内直接编辑并写盘保存；
  - 合并冲突块检测与三选一快速解决（保留当前 `ours` / 采用传入 `theirs` / 保留双方 `both`）。
- **全量工作区文件树**：按层级懒加载仓库目录，内置离线 VS Code Material Icon Theme 彩色矢量文件/目录图标，展示 `M / A / U / D / R / C` 状态徽章与目录变动标记；未修改文件支持右侧只读源码预览。
- **AI 提交信息生成与通用排查**：根据当前暂存区 Diff 通过 Tauri IPC 流式推送 Commit Message 生成过程（多模型降级/重试展示与中途取消）；对常见 Git 报错提供中文解释与一键自愈（如自动设置上游远端或一键储藏）。
- **原生轻量桌面体验**：
  - 单体可执行程序（Tauri 2 + WebView2，无常驻 Node 进程），支持单实例聚焦（传入新仓库路径时直接唤醒主窗并打开该仓库）；
  - 自动记忆窗口位置、大小与最大化状态，启动及运行时支持多屏拔除后的离屏自动拉回保护；
  - 顶栏集成命令面板（`Ctrl+K`）与工作台设置（中文 / EN 切换、浅色 / 深色 / 跟随系统三态主题、界面缩放、原生「重启」与「退出」）。

### 运行与构建要求

- **直接运行**：已构建的 Release 单文件 `src-tauri/target/release/git-panel.exe` 仅需系统安装 **Git CLI** 与 **Microsoft Edge WebView2 Runtime**（Windows 10/11 通常已预装），无需 Node.js。
- **从源码构建**：
  - **Node.js 20+** & **pnpm**（前端构建）
  - **Rust（`stable-x86_64-pc-windows-msvc`）** + Visual Studio C++ 构建工具
  - **Git CLI**（系统 `PATH` 可调用 `git`）

```bash
# 安装前端依赖
pnpm install

# 前端类型检查与开发运行
pnpm run typecheck
pnpm run tauri:dev

# 构建 Release 单 exe（或完整安装包）
pnpm exec tauri build --no-bundle
pnpm run tauri:build
```

可直接为 `src-tauri\target\release\git-panel.exe` 创建桌面快捷方式，并配合仓库自带图标 [bin/git-panel.ico](bin/git-panel.ico) 使用；也支持通过命令行传入指定仓库路径启动：

```bash
git-panel.exe D:\path\to\your-repo
```

### 本地持久化数据（位于 `~/.git-panel/`）

所有用户隐私数据均保存在用户主目录，不会写入仓库目录：

| 路径 | 作用 |
| --- | --- |
| `~/.git-panel/state.json` | 已存仓库列表（路径/别名/置顶/激活项）、AI 模型配置与密钥、桌面窗口位置尺寸记忆 `windowState`（带原子写入与 `.bak` 损坏恢复） |

*(可通过环境变量 `GIT_PANEL_STATE_FILE` 覆盖配置文件路径。)*

---

<a id="english"></a>
## English

### Overview

**Git Panel** is a standalone, agent-free local Git desktop workbench built on **Tauri 2** (pure Rust backend + native WebView2 desktop window + 3-column React 18 UI), requiring no IDE extension, host plugin, or Node.js runtime to run the release executable.

### Key Features

- **Persistent Multi-Repository Sidebar**: Store unlimited local repositories with native folder picker (`tauri-plugin-dialog`), recursive parent-directory batch scanning (up to 3 levels), inline aliases, pinning, missing-path pruning, and live branch/dirty counts.
- **Branch Management**: Grouped local & remote branches with ahead/behind counts, search, checkout, pull, fetch all, rename, merge, delete local/remote branches, and a quick-switch `BranchChip` in the top bar.
- **Virtualized Commit DAG Graph**: Color-coded branch lanes, ref tips, branch filter & commit search, auto-refresh on window focus & 15s polling while visible, commit detail inspection with file tree, cherry-pick, revert, and one-click SHA copy.
- **Working Tree & VS Code-Style Diff / Conflict Resolver**:
  - Separate staged and unstaged lists with per-file & batch stage/unstage/discard, and synced jump-to-diff refresh on click;
  - Split / Unified diff views, word-wrap toggle, font size stepper, direct inline editing & disk save;
  - Visual 3-way merge conflict resolution (`ours` / `theirs` / `both`).
- **Workspace File Explorer**: Lazy-loaded full repository file tree with offline Material Icon Theme file/folder vector icons, `M / A / U / D / R / C` status letters, dirty-directory indicators, and read-only file preview for clean files.
- **AI Commit Message & Guided Recovery**: Streams commit message generation from staged diffs via any OpenAI-compatible `/chat/completions` endpoint (DeepSeek, OpenAI, custom proxies, local Ollama) with ordered model fallback and cancellation; includes Chinese error localization and one-click fixes for common Git failures.
- **Native Desktop Ergonomics**:
  - Single-instance Tauri 2 desktop app with automatic restoration of window bounds/maximized state and off-screen rescue;
  - Top-bar Command Palette (`Ctrl+K`) and Workbench Settings (**中文 / EN** switch, Light / Dark / System theme, UI Zoom, native **Restart** & **Quit**).

### Requirements & Build

- **Running Release Binary**: `Git CLI` on `PATH` and **WebView2 Runtime** (pre-installed on modern Windows 10/11). No Node.js runtime required.
- **Building from Source**: Node.js 20+, pnpm, Rust (`stable-x86_64-pc-windows-msvc` + MSVC build tools), and Git CLI.

```bash
pnpm install
pnpm run typecheck
pnpm run tauri:dev

# Build release executable or full installer
pnpm exec tauri build --no-bundle
pnpm run tauri:build
```

Launch optionally with a target repository path:

```bash
git-panel.exe /path/to/your-repo
```

### Local Storage (`~/.git-panel/`)

All user state stays outside repositories under your home directory:

- `~/.git-panel/state.json` (+ `.bak`): saved repositories, AI model settings, and `windowState` *(overridable via `GIT_PANEL_STATE_FILE`)*.
