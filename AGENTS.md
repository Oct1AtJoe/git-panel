# AGENTS.md（git-panel 项目级）

本文件记录本项目特有的构建、发布与验证流程，优先级高于用户级 `~/.dsh/AGENTS.md` 的通用规则。

## 构建与发布（桌面快捷方式）

桌面快捷方式指向的是 **release** 版可执行文件：

```
E:\vibeCoding\git-panel\src-tauri\target\release\git-panel.exe
```

因此，**改完任何源码（含前端）后，要让用户桌面快捷方式生效，必须重新跑 release 构建**，不能用 `tauri dev` 或 `pnpm build` 代替。

### 各命令的产物边界（务必分清）

| 命令 | 产物 | 用途 | 是否更新快捷方式指向的 exe |
|------|------|------|------------------------------|
| `pnpm run build` | 仅 `dist/tauri-public/`（esbuild 打包前端资源） | 给 tauri dev/build 提供前端产物 | 否 |
| `pnpm tauri:dev` | `src-tauri\target\debug\git-panel.exe` | 本地调试、热加载 | 否（debug 版） |
| `pnpm exec tauri build --no-bundle` | 覆盖 `src-tauri\target\release\git-panel.exe` | 生成 release 版，供桌面快捷方式使用 | **是** |
| `pnpm tauri build` | release exe + MSI/NSIS 安装包 | 需要打安装包时 | 是（但更慢，需 WiX/NSIS） |

要点：Tauri 的 release 构建会把前端 `dist` **内嵌进 exe**。所以只 `pnpm run build` 更新了 dist，旧 exe 仍然是旧前端——这正是「重新编译了但桌面还是旧的」的根因。

### 标准发布流程

1. 先过类型检查：
   ```
   pnpm run typecheck
   ```
2. 关闭正在运行的实例（避免文件占用 / 旧进程残留）：
   ```
   Stop-Process -Name git-panel -Force -ErrorAction SilentlyContinue
   ```
3. release 构建（`--no-bundle` 只产 exe，不打安装包）：
   ```
   pnpm exec tauri build --no-bundle
   ```
   - 项目 `Cargo.toml` 的 release profile 为 `lto = "thin"` + `codegen-units = 1`，链接单线程，**首次/全量约 2～3 分钟**，属正常，不要误判卡死。
   - 看到 `Finished \`release\` profile ...` 和 `Built application at: ...\target\release\git-panel.exe` 即成功。
4. 校验产物时间戳已刷新：
   ```
   Get-Item "E:\vibeCoding\git-panel\src-tauri\target\release\git-panel.exe" | Select-Object Length,LastWriteTime
   ```
5. 双击桌面快捷方式（或直接运行该 exe）验证行为。

## 启动/测试 release exe 的环境注意

从带有残留 `GIT_CONFIG_COUNT`（缺 `GIT_CONFIG_KEY_0`）的 shell 里启动 exe 测试时，git 子进程会报 `missing config key GIT_CONFIG_KEY_0`，表现为左侧仓库卡片**没有分支、没有改动计数**。这是测试环境的污染，不是程序 bug。

- 优先用资源管理器/桌面快捷方式启动；或在启动前清理：
  ```
  Remove-Item env:GIT_CONFIG_COUNT,env:GIT_CONFIG_VALUE_0 -ErrorAction SilentlyContinue
  ```
- 该变量仅存在于个别 agent shell，并非常驻 User/Machine 级环境变量，用户正常双击不受影响。

## 改动验证建议（左侧仓库改动数实时刷新等）

- 静态验证：`pnpm run typecheck` + `pnpm exec tauri build --no-bundle` 均通过。
- 运行时验证：在**非活动**仓库里增删一个临时文件，回到应用后其卡片改动数应在约 15 秒内自动变化（无需点「刷新全部」）；验证完删除临时文件，保持工作区干净。
