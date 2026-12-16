/**
 * 中英双语文案与错误本地化：活动语言优先读取持久化存储，其次跟随平台服务与浏览器语言（默认中文）。
 * @module dsh-git-panel/client/i18n
 */

import { useSyncExternalStore } from 'react'
import type { GitError } from '../core/types.ts'
import { analyzeGitError, type AnalyzedGitError, type GitQuickFix } from './git-error-i18n.ts'

export type { AnalyzedGitError, GitQuickFix }

export type Lang = 'zh' | 'en'

type Dict = Record<string, string>

const DICTS: Record<Lang, Dict> = {
  zh: {
    // 顶部工作台与全局外壳
    // 设置面板 / 主题三态 / 确认框 / 命令面板
    'app.settings': '设置',
    'app.settingsTitle': '工作台设置',
    'app.theme': '主题',
    'theme.light': '浅色',
    'theme.dark': '深色',
    'theme.system': '跟随系统',
    'app.retry': '重试',
    'confirm.ok': '确认',
    'confirm.cancel': '取消',
    'confirm.shutdownTitle': '退出 Git Panel？',
    'confirm.shutdownDesc': '将结束后台 Node 服务并清理锁文件，窗口随后关闭。',
    'confirm.removeRepoTitle': '移除仓库？',
    'confirm.removeRepoDesc': '仅从列表移除，不会删除磁盘上的仓库文件。',
    'confirm.removeRepoWithChildrenDesc': '将从此列表移除该仓库及其全部嵌套子仓库（不会删除磁盘上的仓库文件）。',
    'confirm.deleteBranchTitle': '删除分支？',
    'confirm.deleteBranchDesc': '该操作不可撤销。',
    'cmd.title': '命令面板',
    'cmd.placeholder': '输入命令、仓库、分支或提交…',
    'cmd.empty': '没有匹配项',
    'cmd.group.repo': '仓库',
    'cmd.group.branch': '分支',
    'cmd.group.commit': '提交',
    'cmd.group.app': '外观与系统',
    'cmd.switchTo': '切换',
    'cmd.addRepo': '添加仓库…',
    'cmd.scanRepo': '批量扫描导入…',
    'cmd.pinRepo': '置顶 / 取消置顶',
    'cmd.removeRepo': '移除仓库',
    'cmd.checkout': '切换分支',
    'cmd.pull': '拉取（Pull）',
    'cmd.push': '推送（Push）',
    'cmd.fetch': '抓取全部（Fetch All）',
    'cmd.deleteBranch': '删除分支',
    'cmd.viewCommit': '查看提交',
    'cmd.themeLight': '主题：浅色',
    'cmd.themeDark': '主题：深色',
    'cmd.themeSystem': '主题：跟随系统',
    'cmd.langZh': '语言：中文',
    'cmd.langEn': '语言：English',
    'cmd.aiConfig': 'AI 模型配置',
    'cmd.restart': '重启服务',
    'cmd.shutdown': '退出',
    'cmd.copied': '已复制',
    'cmd.hint': '↑↓ 选择 · Enter 执行 · Esc 关闭',
    'app.repos': '仓库',
    'app.reposExpand': '展开左侧仓库列表',
    'app.reposCollapse': '收起左侧仓库列表',
    'app.aiModels': 'AI 模型',
    'app.aiModelsTitle': '配置 AI 提交信息生成模型',
    'app.toolbarLabel': '工作台系统控制',
    'app.zoomTitle': '界面缩放比例（默认 125%）',
    'app.zoomLabel': '界面缩放比例',
    'app.langTitle': '界面语言',
    'app.langLabel': '界面语言',
    'app.themeLight': '切换到浅色主题',
    'app.themeDark': '切换到深色主题',
    'app.restart': '重启',
    'app.restarting': '重启中…',
    'app.restartTitle': '同端口重启后台服务并刷新页面以加载最新编译产物',
    'app.restartTimeout': '重启服务等待超时，请重试或双击桌面快捷方式重新拉起',
    'app.shutdown': '退出',
    'app.shutdownTitle': '彻底结束后台 Node 服务进程并清理状态锁',
    'app.stoppedTitle': 'Git Panel 后台服务已彻底退出',
    'app.stoppedDesc': '已释放本地端口与后台进程。可直接关闭此窗口，下次双击桌面「Git Panel」快捷方式即可重新启动。',
    'app.pathPlaceholder': '输入本地 Git 仓库完整路径，例如 E:\\vibeCoding\\my-project',
    'app.addAndOpen': '添加并打开',
    'app.splitterReposTitle': '拖拽调整仓库列表宽度',
    'app.splitterPanelTitle': '拖拽调整面板与审查区宽度',
    'app.emptyTitle': '从左侧选择，或添加多个本地 Git 仓库',
    'app.emptyDescPrefix': '所有已添加仓库将永久保存在 ',
    'app.emptyDescSuffix': '，支持批量扫描导入、置顶、改别名与随时切换。',
    'app.batchScanDir': '批量扫描目录',
    'app.addSingleRepo': '添加单个仓库',
    'app.pickingDir': '正在打开选择窗口…',
    'app.enterPath': '输入路径',
    'app.pickRepoTitle': '选择 Git 仓库目录',

    // 左侧多仓库栏
    'repos.title': '仓库列表 ({count})',
    'repos.refreshAll': '刷新全部仓库分支与变更计数',
    'repos.manualAdd': '手动输入路径添加仓库',
    'repos.pickSingle': '选择文件夹添加单个仓库',
    'repos.pickingWait': '请在弹出的系统窗口中选择目录…',
    'repos.filterPlaceholder': '筛选已存仓库…',
    'repos.batchScan': '批量扫描',
    'repos.batchScanTitle': '选择一个父目录批量扫描并添加多个 Git 仓库',
    'repos.missingCount': '{count} 个目录已不存在',
    'repos.prune': '一键清理',
    'repos.emptyTitle': '暂无已存仓库',
    'repos.emptyAddPre': '点右上角 ',
    'repos.emptyAddMid': ' 添加单个，或点 ',
    'repos.emptyAddPost': ' 一次导入整个工作区。',
    'repos.noMatch': '没有匹配的仓库',
    'repos.pinned': '已置顶',
    'repos.unpin': '取消置顶',
    'repos.pin': '置顶此仓库',
    'repos.renameAlias': '修改显示别名',
    'repos.removeHint': '从列表移除（不会删除本地文件）',
    'repos.missingPath': '路径失效',
    'repos.notGit': '非 Git',
    'repos.dirGroup': '目录 / 非 Git',
    'repos.dirtyCount': '{count} 个未提交改动',
    'repos.subtreeDirty': '子仓库共有 {count} 个未提交改动',
    'repos.subRepoCount': '包含 {count} 个子仓库',
    'repos.expandChildren': '展开子仓库',
    'repos.collapseChildren': '折叠子仓库',

    // AI 模型配置弹窗
    'ai.title': 'AI 提交信息模型配置（支持多模型优先级 fallback）',
    'ai.descPrefix': '按从上到下顺序依次尝试。兼容 OpenAI 格式（DeepSeek / OpenAI / 中转 / 本地 Ollama），Key 仅保存于本机 ',
    'ai.descSuffix': '。',
    'ai.empty': '暂无模型配置。点击下方预设或「添加模型」即可启用一键生成 Commit Message。',
    'ai.candidate': '#{index} 候选模型',
    'ai.moveUp': '上移',
    'ai.moveDown': '下移',
    'ai.testing': '测试中…',
    'ai.testConn': '测试连接',
    'ai.testOk': '连接成功（{model}）：{message}',
    'ai.testFail': '连接失败（{model}）：{reason}',
    'ai.fieldName': '显示名（可选）',
    'ai.fieldNamePh': '例如 DeepSeek',
    'ai.fieldModel': '模型 ID *',
    'ai.fieldBaseUrl': '接口地址 (Base URL) *',
    'ai.fieldBaseUrlPh': 'https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1',
    'ai.fieldKey': 'API Key（本地 Ollama 可留空）',
    'ai.fieldKeySaved': '已保存（留空则保持不变）',
    'ai.fieldEffort': '推理深度（可选）',
    'ai.fieldEffortPh': '留空或 low / medium / high',
    'ai.addModel': '添加模型',
    'ai.presetDeepSeek': 'DeepSeek 预设',
    'ai.presetOllama': 'Ollama 本地预设',
    'ai.ollamaDefaultName': 'Ollama 本地',
    'ai.saving': '保存中…',
    'ai.saveConfig': '保存配置',

    // 批量扫描仓库弹窗
    'scan.title': '批量扫描并添加 Git 仓库',
    'scan.dirPlaceholder': '输入父目录路径，例如 E:\\vibeCoding',
    'scan.scanning': '扫描中…',
    'scan.scanBtn': '扫描',
    'scan.picking': '等待选择…',
    'scan.pickBtn': '选择文件夹…',
    'scan.pickTitle': '选择要扫描 Git 仓库的父目录',
    'scan.foundPre': '在 ',
    'scan.foundPost': ' 找到 {total} 个仓库（已选 {selected} 个）',
    'scan.selectAll': '全选',
    'scan.clear': '清空',
    'scan.filterPh': '过滤扫描出的仓库…',
    'scan.emptyPre': '未扫描到包含 ',
    'scan.emptyPost': ' 的目录',
    'scan.alreadyAdded': '已在列表',
    'scan.hint': '输入或选择一个上级目录（最多向下扫描 3 层），即可批量发现并勾选多个本地 Git 仓库加入永久列表。',
    'scan.importing': '导入中…',
    'scan.importBtn': '添加选中的 {count} 个仓库',

    // 文件树 Tab
    'tab.files': '文件',
    'files.filterPh': '筛选已加载文件…',
    'files.refreshTitle': '刷新目录',

    // Diff 与代码编辑/预览视图
    'panel.cancelOp': '取消当前操作',
    'diff.tagNew': '新增',
    'diff.scope.staged': '已暂存',
    'diff.scope.unstaged': '未暂存',
    'diff.scope.stagedHint': '当前对比：HEAD ↔ 暂存区（git diff --cached）',
    'diff.scope.unstagedHint': '当前对比：暂存区 ↔ 工作区（git diff）',
    'diff.notInIndex': '暂存区中不存在',
    'diff.notInIndexHint': '暂存区中没有这个文件（未跟踪，或已暂存删除）',
    'diff.emptyScope': '当前作用域内没有差异',
    'diff.fontSizeGroup': '字号',
    'diff.stage': '暂存',
    'diff.unstage': '取消暂存',
    'diff.unstageFile': '把该文件从暂存区撤出（git restore --staged）',
    'diff.unstaged': '已取消暂存',
    'diff.unstageFailed': '取消暂存失败',
    'diff.processing': '处理中',
    'diff.save': '保存',
    'diff.synced': '已同步',
    'diff.empty': '（空）',
    'diff.loadFailed': '读取失败',
    'diff.saved': '已保存到工作区',
    'diff.saveFailed': '保存失败',
    'diff.staged': '已暂存（git add）',
    'diff.stageFailed': '暂存失败',
    'diff.gitStatus': 'git 状态：{status}',
    'diff.notInHead': 'HEAD 中不存在这个文件',
    'diff.linesAdded': '{count} 行新增',
    'diff.linesRemoved': '{count} 行删除',
    'diff.viewSwitch': '视图切换',
    'diff.split': '双栏对比',
    'diff.unified': '单栏对比',
    'diff.edit': '编辑文件内容',
    'diff.resolveConflicts': '处理合并冲突（{count} 块）',
    'diff.displayOptions': '显示选项',
    'diff.wrap': '自动换行',
    'diff.wrapShort': '折行',
    'diff.unwrap': '取消折行',
    'diff.fold': '折叠未改动区域',
    'diff.fontSmaller': '缩小字号',
    'diff.fontCurrent': '当前字号 {size}px',
    'diff.fontLarger': '放大字号',
    'diff.systemOpen': '系统打开',
    'diff.openOfficial': '用这台机器的系统默认程序打开这个文件',
    'diff.openInFolder': '在文件夹中打开',
    'diff.openInFolderTitle': '在系统文件管理器中打开所在文件夹并选中该文件',
    'diff.highlightSkipped': '纯文本（已超 {limit} 高亮上限）',
    'diff.revertUnsaved': '还原',
    'diff.truncatedReadonly': '文件超 2MB 已截断（仅只读）',
    'diff.stageFile': '暂存该文件（git add）',
    'diff.saveToWorkspace': '保存改动到工作区',
    'diff.inSync': '工作区内容与视图一致',
    'diff.binary': '二进制文件，无法显示文本差异',
    'diff.missing': '工作区中已不存在该文件（可能已删除）',
    'diff.newFile': '这是新增文件：左栏为空，全部内容为新增',
    'diff.loading': '正在读取 git 数据…',
    'diff.expandLines': '⋯ 展开 {count} 行未改动',
    'diff.allResolved': '本文件所有冲突已全部解决！请点击右上角「保存」写回文件。',
    'diff.conflictHint': '提示：冲突核心与紧邻代码已直接置于首屏！逐块点击按钮合并冲突，处理完点击右上角「保存」写回磁盘。',
    'diff.viewHistory': '点击查看完整历史代码',
    'diff.foldedAbove': '已折叠上方第 {from}–{to} 行未冲突代码 ({count} 行)',
    'diff.conflictHeader': '冲突 {index} / {total} · 行 {from}–{to}',
    'diff.tookOurs': '已采用当前更改 (行 {line})',
    'diff.takeOurs': '采用当前更改 (HEAD)',
    'diff.tookTheirs': '已采用传入更改 ({label})',
    'diff.takeTheirs': '采用传入更改 ({label})',
    'diff.tookBoth': '已保留双方更改',
    'diff.takeBoth': '两者都保留',
    'diff.oursLabel': 'HEAD / 当前分支:',
    'diff.theirsLabel': '传入 / {label}:',
    'diff.expandRest': '点击展开剩余代码',
    'diff.foldedBelow': '已折叠下方第 {from}–{to} 行未冲突代码 ({count} 行)',

    // 凭据认证与面板状态
    'auth.title': '在此原位配置 Git 访问凭据（免终端配置，自动保存）：',
    'auth.saveAndRetry': '记住凭据并立即重试',
    'panel.pullingNow': '正在拉取更新中...',
    'panel.behindHint': '落后上游 {count} 个提交，点击立即拉取更新 (git pull)',
    'panel.needCredential': '缺少 GitLab 访问凭据或认证失败，请在下方直接输入账号密码即可一键保存：',
    'panel.running': '正在执行 {label}...',
    'panel.opFailed': '操作失败',
    'panel.cancelled': '已取消当前操作等待',
    'auth.usernamePlaceholder': '用户名（或邮箱前缀，如 jaden.tang）',
    'auth.passwordPlaceholder': '密码或 GitLab Personal Access Token',
    'auth.fillBoth': '请填写用户名和密码/Token',
    'auth.saving': '正在保存凭据并自动配置...',
    'auth.saved': '凭据已成功保存！正在自动为您重试拉取/同步...',
    'auth.saveFailed': '保存失败: {reason}',
    'menu.busySyncing': '正在同步中...',
    'menu.pull': '拉取更新 (Pull)',
    'menu.fetchAll': '抓取全部 (Fetch all)',
    'panel.title': 'Git 面板',
    'panel.empty': '打开项目会话后显示 Git 面板',
    'panel.notRepo': '当前工作区不是 Git 仓库',
    'panel.notRepoHint': '在项目根目录执行 git init 后即可使用图谱与审查。',
    'tab.branches': '分支',
    'tab.graph': '图谱',
    'loading': '加载中…',
    'section.local': '本地分支',
    'section.remote': '远程分支',
    'empty.local': '无本地分支',
    'empty.remote': '无远程分支',
    'branches.search': '搜索分支或提交…',
    'badge.current': '当前',
    'fetch.all': '全部抓取',
    'op.pull': '拉取',
    'op.switch': '切换',
    'op.checkout': '检出',
    'op.rename': '重命名',
    'op.delete': '删除',
    'op.deleteRemote': '删除远程分支',
    'op.merge': '合并 {branch}',
    'op.done': '{label}完成',

    // 写入与提交信息生成
    'write.commit': '提交',
    'write.commit.placeholder': '提交信息…',
    'write.commit.generate': '自动生成提交信息',
    'write.commit.generating': '正在根据暂存区变更生成提交信息…',
    'write.commit.generated': '已生成提交信息，请确认后提交',
    'write.commit.cancel': '取消生成',
    'write.commit.cancelled': '已取消生成提交信息',
    'write.commit.fallback': '⚠️ 第 {index}/{total} 个模型 {model} 报错：{reason}　正改用下一个 → {next}',
    'write.commit.fallbackLast': '⚠️ 第 {index}/{total} 个模型 {model} 报错：{reason}　已无后备模型',
    'write.commit.allFailed': '模型均未能生成提交信息，失败原因见下方逐条记录',
    'write.commit.effortRetry': 'ℹ️ {model} 不支持思考档位「{effort}」，已改为跟随模型默认后重试',
    'write.commit.emptyStage': '暂存区为空：请先暂存要提交的改动，再自动生成提交信息。',
    'write.commit.emptyStageNotice': '暂存区为空，无法提交：请先暂存要提交的文件。',
    'write.commit.failed': '生成提交信息失败：{reason}',
    'write.commit.noModel': '没有可用的默认模型，无法生成提交信息。请在设置中选择默认模型。',
    'write.push': '推送',
    'write.sync': '同步',
    'write.stash': '储藏改动',
    'write.stashPop': '恢复储藏',
    'write.stash.tip': '把当前所有未提交的改动（含新建的未跟踪文件）一并收进储藏区（git stash push -u），工作区回到干净状态。这与「暂存」（git add）不是一回事。',
    'write.stashPop.tip': '把储藏区里最近一份改动倒回工作区（git stash pop）。恢复后该份储藏即被移除。',
    'write.stash.drawer': '已储藏 {count} 个文件',
    'write.status': '状态',
    'write.status.tip': '重新读取 git status 与储藏区并刷新显示（不影响工作区内容）',
    'op.ok': '操作成功',
    'op.refresh': '刷新',
    'op.cherryPick': '摘取到此分支',
    'op.revert': '撤销此提交',

    // 工作区变更分组
    'changes.title': '变更文件',
    'changes.staged': '已暂存的更改',
    'changes.unstaged': '更改',
    'changes.stage': '暂存更改',
    'changes.unstage': '取消暂存',
    'changes.stageAll': '全部暂存',
    'changes.unstageAll': '取消全部暂存',
    'changes.stageAllDone': '已暂存 {count} 个文件',
    'changes.unstageAllDone': '已取消暂存 {count} 个文件',
    'changes.batchFailed': '已完成 {count} 个文件后失败：{reason}',
    'changes.mark.untracked': '未跟踪（新文件，尚未纳入 git，不暂存就不会进提交）',
    'changes.mark.modified': '已修改',
    'changes.mark.added': '新增（已暂存）',
    'changes.mark.deleted': '已删除',
    'changes.mark.renamed': '已重命名',
    'changes.mark.conflict': '冲突',
    'changes.discard': '放弃更改',
    'changes.discardConfirm': '确认放弃对 {file} 的所有未暂存更改？此操作不可逆！',
    'changes.discardAll': '全部放弃',
    'changes.discardAllConfirm': '确认放弃所有 {count} 个文件的未暂存更改？此操作不可逆！',
    'changes.discardAllDone': '已放弃 {count} 个文件的更改',
    'changes.conflicts': '存在 {count} 个冲突文件，请先解决冲突',
    'changes.conflictsGroup': '冲突文件 (需解决)',
    'changes.diff': '差异',
    'changes.empty': '（无差异）',
    'changes.copyPath': '复制文件相对路径',
    'changes.copyPathDone': '已复制文件路径',
    'changes.openInEditor': '在编辑文件中打开',
    'op.pulling': '正在拉取更新…',
    'op.fetching': '正在抓取远程…',
    'op.pushing': '正在推送…',
    'op.syncing': '正在同步…',
    'op.failed': '操作失败',

    // 分支右键菜单
    'menu.switch': '切换到此分支',
    'menu.checkout': '检出并切换到此分支',
    'menu.copyName': '复制分支名',
    'menu.copyName.done': '已复制分支名',
    'menu.rename': '重命名…',
    'menu.delete': '删除',
    'menu.deleteRemote': '删除远程分支',
    'menu.merge': '合并至当前分支',
    'menu.confirm': '确认',
    'menu.cancel': '取消',
    'menu.title.rename': '重命名分支 {name}',
    'menu.title.delete': '确认删除分支 {name}？',
    'menu.title.deleteRemote': '确认删除远程分支 {name}？',
    'error.invalidName': '非法分支名：{name}',

    // 图谱与筛选
    'graph.col.lanes': '线图',
    'graph.col.commit': '提交',
    'graph.col.branch': '分支',
    'graph.col.author': '提交人',
    'graph.col.date': '日期',
    'graph.col.dragTip': '拖拽调整列顺序或边线调宽 · 双击边线恢复默认',
    'graph.filter.label': '当前分支：',
    'graph.filter.clear': '显示全部',
    'graph.filter.empty': '该分支暂无可展示提交',
    'graph.menu.copyHash': '复制提交哈希',
    'graph.menu.copyHash.done': '已复制提交哈希',
    'graph.search.placeholder': '搜索提交（消息/哈希）…',
    'graph.filter.allBranches': '全部分支',
    'graph.filter.localBranches': '本地分支',
    'graph.filter.remoteBranches': '远程分支',
    'graph.loadFailed': '加载图谱失败',
    'row.clickToGraph': '单击查看图谱提交 · 右键切换分支',
    'chip.title': '切换分支',
    'chip.head': '本地分支',
    'aria.loading': '加载中',

    // 审查视图
    'review.workspace': '工作区变更',
    'review.loadingChanges': '正在读取变更…',
    'review.workspaceClean': '工作区没有未提交的改动',
    'review.workspaceCleanHint': '本次会话改动文件后，这里会列出它们',
    'review.pickFile': '从左侧选择一个文件查看差异',
    'review.refresh': '刷新',
    'review.treeWidth': '拖拽调节宽度',
    'review.backToGraph': '返回图谱',
    'review.unsavedLeaveTitle': '放弃未保存修改？',
    'review.unsavedLeaveDesc': '当前文件 {file} 存在未保存修改，返回图谱将放弃这些更改。',
    'review.discardAndBack': '放弃并返回',
    'review.filesCount': '{count} 个文件更改',
    'review.filterFiles': '筛选文件…',
    'review.description': '描述',
    'review.expandDetails': '展开详情',
    'review.collapseDetails': '收起详情',
    'review.splitDiff': '双列',
    'review.unifiedDiff': '单列',
    'review.ignoreWhitespace': '忽略空白',
    'review.expandAll': '展开全部上下文',
    'review.collapseAll': '折叠未改动区域',
    'review.loading': '正在读取提交详情…',
    'review.loadDetailFailed': '获取提交详情失败',
    'review.diffLoading': '正在加载文件差异…',
    'review.binary': '二进制文件，无文本差异',
    'review.author': '作者',
    'review.date': '日期',
    'review.commit': '提交',
    'review.parents': '父提交',

    // 报错展示与一键自愈
    'err.showRaw': '查看原始报错',
    'err.hideRaw': '收起原始报错',
    'err.copyRaw': '复制',
    'err.copiedRaw': '已复制',
    'err.dismiss': '关闭提示',
    'err.targetRemote': '目标远端',
    'err.fixPushUpstream': '推送并绑定上游',
    'err.fixPushUpstreamTo': '推送并绑定到 {remote}',
    'err.fixSyncBeforePush': '先同步再推送',
    'err.fixStashChanges': '先储藏改动',
    'err.fixStashedDone': '已将本地改动安全收进储藏区，请重新执行刚才的操作（完成后点「恢复储藏」即可取回）',
    'err.fixViewConflicts': '前往解决冲突',
    'err.pushUpstreamDone': '已成功推送并关联上游 {target}',
  },
  en: {
    // Top workbench shell
    // Settings / theme tri-state / confirm / command palette
    'app.settings': 'Settings',
    'app.settingsTitle': 'Workbench settings',
    'app.theme': 'Theme',
    'theme.light': 'Light',
    'theme.dark': 'Dark',
    'theme.system': 'System',
    'app.retry': 'Retry',
    'confirm.ok': 'Confirm',
    'confirm.cancel': 'Cancel',
    'confirm.shutdownTitle': 'Quit Git Panel?',
    'confirm.shutdownDesc': 'This stops the background Node service and clears the lock file, then closes the window.',
    'confirm.removeRepoTitle': 'Remove repository?',
    'confirm.removeRepoDesc': 'Removes it from the list only; files on disk are untouched.',
    'confirm.removeRepoWithChildrenDesc': 'Removes this repository and all nested child repositories from the list; files on disk are untouched.',
    'confirm.deleteBranchTitle': 'Delete branch?',
    'confirm.deleteBranchDesc': 'This action cannot be undone.',
    'cmd.title': 'Command palette',
    'cmd.placeholder': 'Type a command, repo, branch or commit…',
    'cmd.empty': 'No matches',
    'cmd.group.repo': 'Repositories',
    'cmd.group.branch': 'Branches',
    'cmd.group.commit': 'Commits',
    'cmd.group.app': 'Appearance & system',
    'cmd.switchTo': 'Switch',
    'cmd.addRepo': 'Add repository…',
    'cmd.scanRepo': 'Batch scan & import…',
    'cmd.pinRepo': 'Pin / unpin',
    'cmd.removeRepo': 'Remove repository',
    'cmd.checkout': 'Checkout branch',
    'cmd.pull': 'Pull',
    'cmd.push': 'Push',
    'cmd.fetch': 'Fetch all',
    'cmd.deleteBranch': 'Delete branch',
    'cmd.viewCommit': 'View commit',
    'cmd.themeLight': 'Theme: light',
    'cmd.themeDark': 'Theme: dark',
    'cmd.themeSystem': 'Theme: system',
    'cmd.langZh': 'Language: Chinese',
    'cmd.langEn': 'Language: English',
    'cmd.aiConfig': 'AI model settings',
    'cmd.restart': 'Restart service',
    'cmd.shutdown': 'Quit',
    'cmd.copied': 'Copied',
    'cmd.hint': '↑↓ select · Enter run · Esc close',
    'app.repos': 'Repos',
    'app.reposExpand': 'Expand repository sidebar',
    'app.reposCollapse': 'Collapse repository sidebar',
    'app.aiModels': 'AI Models',
    'app.aiModelsTitle': 'Configure AI commit message models',
    'app.toolbarLabel': 'Workbench controls',
    'app.zoomTitle': 'UI scale (default 125%)',
    'app.zoomLabel': 'UI scale',
    'app.langTitle': 'Interface language',
    'app.langLabel': 'Interface language',
    'app.themeLight': 'Switch to light theme',
    'app.themeDark': 'Switch to dark theme',
    'app.restart': 'Restart',
    'app.restarting': 'Restarting…',
    'app.restartTitle': 'Restart background server on the same port and reload UI',
    'app.restartTimeout': 'Server restart timed out; retry or relaunch from the desktop shortcut',
    'app.shutdown': 'Quit',
    'app.shutdownTitle': 'Stop background Node server process and clean up lock file',
    'app.stoppedTitle': 'Git Panel background server has stopped',
    'app.stoppedDesc': 'Local port and background process have been released. You may close this window and relaunch anytime from the "Git Panel" desktop shortcut.',
    'app.pathPlaceholder': 'Enter full path to a local Git repository, e.g. E:\\vibeCoding\\my-project',
    'app.addAndOpen': 'Add & Open',
    'app.splitterReposTitle': 'Drag to resize repository sidebar',
    'app.splitterPanelTitle': 'Drag to resize panel and review pane',
    'app.emptyTitle': 'Select a repository on the left, or add local Git repositories',
    'app.emptyDescPrefix': 'All added repositories are stored permanently in ',
    'app.emptyDescSuffix': ' — supporting batch folder scan, pinning, aliases, and instant switching.',
    'app.batchScanDir': 'Scan Folder',
    'app.addSingleRepo': 'Add Repository',
    'app.pickingDir': 'Opening folder picker…',
    'app.enterPath': 'Enter Path',
    'app.pickRepoTitle': 'Select Git Repository Folder',

    // Repository sidebar
    'repos.title': 'Repositories ({count})',
    'repos.refreshAll': 'Refresh branch and change counts for all repositories',
    'repos.manualAdd': 'Add repository by entering path manually',
    'repos.pickSingle': 'Browse folder to add a single repository',
    'repos.pickingWait': 'Select a folder in the system dialog…',
    'repos.filterPlaceholder': 'Filter repositories…',
    'repos.batchScan': 'Scan',
    'repos.batchScanTitle': 'Pick a parent directory to batch scan and add Git repositories',
    'repos.missingCount': '{count} missing folder(s)',
    'repos.prune': 'Clean up',
    'repos.emptyTitle': 'No saved repositories',
    'repos.emptyAddPre': 'Click ',
    'repos.emptyAddMid': ' above to add one, or click ',
    'repos.emptyAddPost': ' to import an entire workspace.',
    'repos.noMatch': 'No matching repositories',
    'repos.pinned': 'Pinned',
    'repos.unpin': 'Unpin',
    'repos.pin': 'Pin repository',
    'repos.renameAlias': 'Rename display alias',
    'repos.removeHint': 'Remove from list (keeps local files on disk)',
    'repos.missingPath': 'Missing',
    'repos.notGit': 'Not Git',
    'repos.dirGroup': 'Folder / Not Git',
    'repos.dirtyCount': '{count} uncommitted change(s)',
    'repos.subtreeDirty': '{count} uncommitted change(s) in child repositories',
    'repos.subRepoCount': '{count} nested repos',
    'repos.expandChildren': 'Expand child repositories',
    'repos.collapseChildren': 'Collapse child repositories',

    // AI model modal
    'ai.title': 'AI Commit Message Models (priority fallback supported)',
    'ai.descPrefix': 'Tried from top to bottom in order. OpenAI-compatible (DeepSeek / OpenAI / proxy / local Ollama). API keys are saved only locally in ',
    'ai.descSuffix': '.',
    'ai.empty': 'No models configured yet. Click a preset below or "Add Model" to enable one-click Commit Message generation.',
    'ai.candidate': '#{index} Candidate Model',
    'ai.moveUp': 'Move up',
    'ai.moveDown': 'Move down',
    'ai.testing': 'Testing…',
    'ai.testConn': 'Test',
    'ai.testOk': 'Connected ({model}): {message}',
    'ai.testFail': 'Connection failed ({model}): {reason}',
    'ai.fieldName': 'Display Name (optional)',
    'ai.fieldNamePh': 'e.g. DeepSeek',
    'ai.fieldModel': 'Model ID *',
    'ai.fieldBaseUrl': 'Base URL *',
    'ai.fieldBaseUrlPh': 'https://api.deepseek.com/v1 or http://127.0.0.1:11434/v1',
    'ai.fieldKey': 'API Key (optional for local Ollama)',
    'ai.fieldKeySaved': 'Saved (leave empty to keep unchanged)',
    'ai.fieldEffort': 'Reasoning Effort (optional)',
    'ai.fieldEffortPh': 'Empty or low / medium / high',
    'ai.addModel': 'Add Model',
    'ai.presetDeepSeek': 'DeepSeek Preset',
    'ai.presetOllama': 'Local Ollama Preset',
    'ai.ollamaDefaultName': 'Local Ollama',
    'ai.saving': 'Saving…',
    'ai.saveConfig': 'Save Config',

    // Batch repository scan modal
    'scan.title': 'Batch Scan & Add Git Repositories',
    'scan.dirPlaceholder': 'Enter parent folder path, e.g. E:\\vibeCoding',
    'scan.scanning': 'Scanning…',
    'scan.scanBtn': 'Scan',
    'scan.picking': 'Choosing…',
    'scan.pickBtn': 'Browse…',
    'scan.pickTitle': 'Select Parent Folder to Scan Git Repositories',
    'scan.foundPre': 'In ',
    'scan.foundPost': ': found {total} repo(s) ({selected} selected)',
    'scan.selectAll': 'Select All',
    'scan.clear': 'Clear',
    'scan.filterPh': 'Filter scanned repositories…',
    'scan.emptyPre': 'No folders containing ',
    'scan.emptyPost': ' were found',
    'scan.alreadyAdded': 'Added',
    'scan.hint': 'Enter or browse a parent directory (scans up to 3 levels deep) to discover and batch-import local Git repositories.',
    'scan.importing': 'Importing…',
    'scan.importBtn': 'Add {count} Selected',

    // File tree tab
    'tab.files': 'Files',
    'files.filterPh': 'Filter loaded files…',
    'files.refreshTitle': 'Refresh folder',

    // Diff & preview editor
    'panel.cancelOp': 'Cancel the current operation',
    'diff.tagNew': 'New',
    'diff.scope.staged': 'Staged',
    'diff.scope.unstaged': 'Unstaged',
    'diff.scope.stagedHint': 'Comparing HEAD ↔ index (git diff --cached)',
    'diff.scope.unstagedHint': 'Comparing index ↔ working tree (git diff)',
    'diff.notInIndex': 'Not in index',
    'diff.notInIndexHint': 'This file is not in the index (untracked, or staged for deletion)',
    'diff.emptyScope': 'No differences in this scope',
    'diff.fontSizeGroup': 'Font size',
    'diff.stage': 'Stage',
    'diff.unstage': 'Unstage',
    'diff.unstageFile': 'Remove this file from the index (git restore --staged)',
    'diff.unstaged': 'Unstaged',
    'diff.unstageFailed': 'Unstage failed',
    'diff.processing': 'Processing',
    'diff.save': 'Save',
    'diff.synced': 'In sync',
    'diff.empty': '(empty)',
    'diff.loadFailed': 'Failed to load',
    'diff.saved': 'Saved to workspace',
    'diff.saveFailed': 'Save failed',
    'diff.staged': 'Staged (git add)',
    'diff.stageFailed': 'Staging failed',
    'diff.gitStatus': 'git status: {status}',
    'diff.notInHead': 'This file does not exist in HEAD',
    'diff.linesAdded': '{count} line(s) added',
    'diff.linesRemoved': '{count} line(s) removed',
    'diff.viewSwitch': 'Switch view',
    'diff.split': 'Side-by-side diff',
    'diff.unified': 'Unified diff',
    'diff.edit': 'Edit file content',
    'diff.resolveConflicts': 'Resolve merge conflicts ({count} block(s))',
    'diff.displayOptions': 'Display options',
    'diff.wrap': 'Word wrap',
    'diff.wrapShort': 'Wrap',
    'diff.unwrap': 'Unwrap',
    'diff.fold': 'Collapse unchanged regions',
    'diff.fontSmaller': 'Decrease font size',
    'diff.fontCurrent': 'Current font size {size}px',
    'diff.fontLarger': 'Increase font size',
    'diff.systemOpen': 'System Open',
    'diff.openOfficial': 'Open this file with the system default app on this machine',
    'diff.openInFolder': 'Open in Folder',
    'diff.openInFolderTitle': 'Reveal and select this file in the system file manager',
    'diff.highlightSkipped': 'Plain text (highlight skipped above {limit})',
    'diff.revertUnsaved': 'Revert',
    'diff.truncatedReadonly': 'Truncated over 2MB (read-only)',
    'diff.stageFile': 'Stage this file (git add)',
    'diff.saveToWorkspace': 'Save changes to the workspace',
    'diff.inSync': 'Workspace matches the view',
    'diff.binary': 'Binary file — text diff is not available',
    'diff.missing': 'This file no longer exists in the workspace (possibly deleted)',
    'diff.newFile': 'New file: the left pane is empty and everything is an addition',
    'diff.loading': 'Reading git data…',
    'diff.expandLines': '⋯ Expand {count} unchanged line(s)',
    'diff.allResolved': 'All conflicts in this file are resolved! Click "Save" in the top-right to write them back.',
    'diff.conflictHint': 'Tip: conflict cores and their adjacent code are shown first. Resolve each block with the buttons, then click "Save" in the top-right to write back.',
    'diff.viewHistory': 'Click to view the full historical code',
    'diff.foldedAbove': '{count} unchanged line(s) above are collapsed (lines {from}–{to})',
    'diff.conflictHeader': 'Conflict {index} / {total} · lines {from}–{to}',
    'diff.tookOurs': 'Accepted current change (line {line})',
    'diff.takeOurs': 'Accept current change (HEAD)',
    'diff.tookTheirs': 'Accepted incoming change ({label})',
    'diff.takeTheirs': 'Accept incoming change ({label})',
    'diff.tookBoth': 'Kept both changes',
    'diff.takeBoth': 'Keep both',
    'diff.oursLabel': 'HEAD / current branch:',
    'diff.theirsLabel': 'Incoming / {label}:',
    'diff.expandRest': 'Click to expand the remaining code',
    'diff.foldedBelow': '{count} unchanged line(s) below are collapsed (lines {from}–{to})',

    // Credentials & panel status
    'auth.title': 'Configure Git credentials in place (no terminal needed, saved automatically):',
    'auth.saveAndRetry': 'Remember and retry now',
    'panel.pullingNow': 'Pulling updates...',
    'panel.behindHint': '{count} commit(s) behind upstream — click to pull now (git pull)',
    'panel.needCredential': 'Missing GitLab credentials or authentication failed. Enter your account and password below to save them in one click:',
    'panel.running': 'Running {label}...',
    'panel.opFailed': 'Operation failed',
    'panel.cancelled': 'Cancelled waiting for the current operation',
    'auth.usernamePlaceholder': 'Username (or email prefix, e.g. jaden.tang)',
    'auth.passwordPlaceholder': 'Password or GitLab Personal Access Token',
    'auth.fillBoth': 'Please fill in both username and password/token',
    'auth.saving': 'Saving credentials and configuring...',
    'auth.saved': 'Credentials saved! Retrying pull/sync automatically...',
    'auth.saveFailed': 'Save failed: {reason}',
    'menu.busySyncing': 'Syncing...',
    'menu.pull': 'Pull updates',
    'menu.fetchAll': 'Fetch all',
    'panel.title': 'Git Panel',
    'panel.empty': 'Open a project session to see the Git panel',
    'panel.notRepo': 'This workspace is not a Git repository',
    'panel.notRepoHint': 'Run git init in the project root to enable the graph and review.',
    'tab.branches': 'Branches',
    'tab.graph': 'Graph',
    'loading': 'Loading…',
    'section.local': 'Local branches',
    'section.remote': 'Remote branches',
    'empty.local': 'No local branches',
    'empty.remote': 'No remote branches',
    'branches.search': 'Search branches or commits…',
    'badge.current': 'current',
    'fetch.all': 'Fetch all',
    'op.pull': 'Pull',
    'op.switch': 'Switch',
    'op.checkout': 'Checkout',
    'op.rename': 'Rename',
    'op.delete': 'Delete',
    'op.deleteRemote': 'Delete remote branch',
    'op.merge': 'Merge {branch}',
    'op.done': '{label} done',

    // Write & commit message generation
    'write.commit': 'Commit',
    'write.commit.placeholder': 'Commit message…',
    'write.commit.generate': 'Generate commit message',
    'write.commit.generating': 'Generating a commit message from the staged changes…',
    'write.commit.generated': 'Commit message generated — review it before committing',
    'write.commit.cancel': 'Cancel generation',
    'write.commit.cancelled': 'Commit message generation cancelled',
    'write.commit.fallback': '⚠️ Model {index}/{total} ({model}) failed: {reason} — falling back → {next}',
    'write.commit.fallbackLast': '⚠️ Model {index}/{total} ({model}) failed: {reason} — no fallback model left',
    'write.commit.allFailed': 'No model could generate a commit message; see the per-model reasons below',
    'write.commit.effortRetry': 'ℹ️ {model} does not support thinking level "{effort}"; retrying with the model default',
    'write.commit.emptyStage': 'Nothing is staged: stage the changes you want to commit, then generate.',
    'write.commit.emptyStageNotice': 'Nothing is staged to commit: please stage the files you want to commit first.',
    'write.commit.failed': 'Failed to generate a commit message: {reason}',
    'write.commit.noModel': 'No default model is available, so a commit message cannot be generated. Pick one in settings.',
    'write.push': 'Push',
    'write.sync': 'Sync',
    'write.stash': 'Stash changes',
    'write.stashPop': 'Restore stash',
    'write.stash.tip': 'Park every uncommitted change, including new untracked files, in the stash (git stash push -u), leaving a clean working tree. This is NOT the same as staging (git add).',
    'write.stashPop.tip': 'Bring the most recent stash back into the working tree (git stash pop). That stash entry is removed once restored.',
    'write.stash.drawer': '{count} file(s) in the stash',
    'write.status': 'Status',
    'write.status.tip': 'Re-read git status and the stash, then refresh the display (does not touch the working tree)',
    'op.ok': 'Done',
    'op.refresh': 'Refresh',
    'op.cherryPick': 'Cherry-pick here',
    'op.revert': 'Revert',

    // Working tree changes groups
    'changes.title': 'Changes',
    'changes.staged': 'Staged Changes',
    'changes.unstaged': 'Changes',
    'changes.stage': 'Stage Changes',
    'changes.unstage': 'Unstage Changes',
    'changes.stageAll': 'Stage all changes',
    'changes.unstageAll': 'Unstage all changes',
    'changes.stageAllDone': 'Staged {count} file(s)',
    'changes.unstageAllDone': 'Unstaged {count} file(s)',
    'changes.batchFailed': 'Failed after {count} file(s): {reason}',
    'changes.mark.untracked': 'Untracked (new file, not yet in git — will not be committed unless staged)',
    'changes.mark.modified': 'Modified',
    'changes.mark.added': 'Added (staged)',
    'changes.mark.deleted': 'Deleted',
    'changes.mark.renamed': 'Renamed',
    'changes.mark.conflict': 'Conflict',
    'changes.discard': 'Discard Changes',
    'changes.discardConfirm': 'Are you sure you want to discard changes in {file}? This cannot be undone!',
    'changes.discardAll': 'Discard all changes',
    'changes.discardAllConfirm': 'Are you sure you want to discard unstaged changes in {count} file(s)? This cannot be undone!',
    'changes.discardAllDone': 'Discarded changes in {count} file(s)',
    'changes.conflicts': '{count} conflicting file(s) detected, please resolve conflicts',
    'changes.conflictsGroup': 'Conflicting Files',
    'changes.diff': 'Diff',
    'changes.empty': '(no diff)',
    'changes.copyPath': 'Copy relative path',
    'changes.copyPathDone': 'Path copied',
    'changes.openInEditor': 'Open in File Editor',
    'op.pulling': 'Pulling updates…',
    'op.fetching': 'Fetching remotes…',
    'op.pushing': 'Pushing…',
    'op.syncing': 'Syncing…',
    'op.failed': 'Failed',

    // Branch context menu
    'menu.switch': 'Switch to this branch',
    'menu.checkout': 'Checkout this branch',
    'menu.copyName': 'Copy branch name',
    'menu.copyName.done': 'Branch name copied',
    'menu.rename': 'Rename…',
    'menu.delete': 'Delete',
    'menu.deleteRemote': 'Delete remote branch',
    'menu.merge': 'Merge into current branch',
    'menu.confirm': 'Confirm',
    'menu.cancel': 'Cancel',
    'menu.title.rename': 'Rename branch {name}',
    'menu.title.delete': 'Delete branch {name}?',
    'menu.title.deleteRemote': 'Delete remote branch {name}?',
    'error.invalidName': 'Invalid branch name: {name}',

    // Graph & filtering
    'graph.col.lanes': 'Lanes',
    'graph.col.commit': 'Commit',
    'graph.col.branch': 'Branch',
    'graph.col.author': 'Author',
    'graph.col.date': 'Date',
    'graph.col.dragTip': 'Drag header to reorder or edge to resize · double-click edge to reset',
    'graph.filter.label': 'Branch:',
    'graph.filter.clear': 'Show all',
    'graph.filter.empty': 'No commits found for this branch',
    'graph.menu.copyHash': 'Copy commit hash',
    'graph.menu.copyHash.done': 'Commit hash copied',
    'graph.search.placeholder': 'Search commits (message/hash)…',
    'graph.filter.allBranches': 'All branches',
    'graph.filter.localBranches': 'Local branches',
    'graph.filter.remoteBranches': 'Remote branches',
    'graph.loadFailed': 'Failed to load commit graph',
    'row.clickToGraph': 'Click to filter in Graph · Right-click to switch branch',
    'chip.title': 'Switch branch',
    'chip.head': 'Local branches',
    'aria.loading': 'Loading',

    // Commit review view
    'review.workspace': 'Working changes',
    'review.loadingChanges': 'Loading changes…',
    'review.workspaceClean': 'No uncommitted changes',
    'review.workspaceCleanHint': 'Files changed in this session will show up here',
    'review.pickFile': 'Pick a file on the left to see its diff',
    'review.refresh': 'Refresh',
    'review.treeWidth': 'Drag to resize',
    'review.backToGraph': 'Back to Graph',
    'review.unsavedLeaveTitle': 'Discard unsaved changes?',
    'review.unsavedLeaveDesc': '"{file}" has unsaved changes. Returning to Graph will discard them.',
    'review.discardAndBack': 'Discard & Back',
    'review.filesCount': '{count} changed file(s)',
    'review.filterFiles': 'Filter files…',
    'review.description': 'Description',
    'review.expandDetails': 'Expand details',
    'review.collapseDetails': 'Collapse details',
    'review.splitDiff': 'Side-by-side',
    'review.unifiedDiff': 'Unified',
    'review.ignoreWhitespace': 'Ignore whitespace',
    'review.expandAll': 'Expand all context',
    'review.collapseAll': 'Collapse unchanged',
    'review.loading': 'Loading commit details…',
    'review.loadDetailFailed': 'Failed to load commit details',
    'review.diffLoading': 'Loading file diff…',
    'review.binary': 'Binary file — no text diff',
    'review.author': 'Author',
    'review.date': 'Date',
    'review.commit': 'Commit',
    'review.parents': 'Parents',

    // Error details & quick fixes
    'err.showRaw': 'Show raw error',
    'err.hideRaw': 'Hide raw error',
    'err.copyRaw': 'Copy',
    'err.copiedRaw': 'Copied',
    'err.dismiss': 'Dismiss',
    'err.targetRemote': 'Remote',
    'err.fixPushUpstream': 'Push & set upstream',
    'err.fixPushUpstreamTo': 'Push & bind to {remote}',
    'err.fixSyncBeforePush': 'Sync & push',
    'err.fixStashChanges': 'Stash changes',
    'err.fixStashedDone': 'Local changes stashed safely. Retry your action now (use "Restore stash" later).',
    'err.fixViewConflicts': 'Resolve conflicts',
    'err.pushUpstreamDone': 'Pushed and set upstream to {target}',
  },
}

/** 平台 locale 服务的结构（参见 client/index.ts）。 */
interface LocaleService {
  getLocale(): { active: string }
  subscribe(fn: () => void): () => void
}

let locale: LocaleService | null = null
const LANG_STORAGE_KEY = 'git-panel.lang'

function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY)
    if (saved === 'zh' || saved === 'en') return saved
  } catch {}
  const active = locale?.getLocale().active
  if (active === 'zh' || active === 'en') return active
  if (typeof navigator !== 'undefined') {
    const nav = (navigator.language || '').toLowerCase()
    if (nav.startsWith('en')) return 'en'
  }
  return 'zh'
}

let lang: Lang = detectLang()
let revision = 0
const listeners = new Set<() => void>()

function notify(): void {
  revision += 1
  for (const fn of listeners) fn()
}

export function getLang(): Lang {
  return lang
}

export function setLang(next: Lang): void {
  if (next !== 'zh' && next !== 'en') return
  lang = next
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next)
  } catch {}
  notify()
}

/** 接入平台 locale 服务；由客户端入口调用一次。 */
export function initI18n(service: LocaleService): void {
  if (locale === service) return
  locale = service
  lang = detectLang()
  service.subscribe(() => {
    const next = detectLang()
    if (next !== lang) {
      lang = next
      notify()
    }
  })
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

const getSnapshot = (): number => revision

/**
 * 宿主错误码 → 本地化文案。
 * 只翻译稳定校验/状态错误；透传带有底层 stderr/文件路径的细节，或提取已知模板参数保留上下文。
 */
const HOST_ERRORS: Record<string, Record<Lang, string>> = {
  'invalid-file': { zh: '非法文件路径', en: 'Invalid file path' },
  'outside-workspace': { zh: '文件位于工作区外', en: 'File is outside the workspace' },
  'not-a-file': { zh: '这是一个目录', en: 'This is a directory' },
  'read-failed': { zh: '读取文件失败', en: 'Failed to read the file' },
  'write-failed': { zh: '写入文件失败', en: 'Failed to write the file' },
  'empty-sha': { zh: 'sha 不能为空', en: 'sha must not be empty' },
  'empty-message': { zh: 'commit message 不能为空', en: 'commit message must not be empty' },
  'empty-stage': { zh: '暂存区为空，没有要提交的改动', en: 'Nothing is staged to commit' },
  'credential-failed': { zh: '保存凭据失败', en: 'Failed to save credentials' },
  'not-a-repo': { zh: '当前目录不是 Git 仓库', en: 'The current directory is not a Git repository' },
  'bad-branch': { zh: '非法分支名', en: 'Invalid branch name' },
  'status-failed': { zh: '读取工作区状态失败', en: 'Failed to read the working tree status' },
  'empty-path': { zh: '路径不能为空', en: 'Path must not be empty' },
  'empty-scan-dir': { zh: '扫描目录不能为空', en: 'Scan directory must not be empty' },
  'not-directory': { zh: '目标路径不是目录', en: 'Target path is not a directory' },
  'picker-unsupported': { zh: '当前系统暂不支持原生弹窗，请直接输入路径', en: 'Native folder picker is unsupported on this OS; enter the path directly' },
  'picker-timeout': { zh: '选择文件夹超时，请重试或直接输入路径', en: 'Folder picker timed out; retry or enter the path directly' },
  'invalid-sha': { zh: '非法提交哈希', en: 'Invalid commit SHA' },
  'invalid-params': { zh: '参数非法', en: 'Invalid parameters' },
  'workspace-unknown': { zh: '仓库路径未打开或无法访问', en: 'Repository path is not opened or inaccessible' },
  'no-model': { zh: '尚未配置 AI 模型，请先点击顶部「AI 模型」完成配置。', en: 'No AI model configured yet. Click "AI Models" at the top to configure one.' },
  'generate-failed': { zh: '生成提交信息失败', en: 'Failed to generate commit message' },
  'unsupported': { zh: '当前启动模式下不支持该操作', en: 'This action is unavailable in the current launch mode' },
  'timeout': { zh: '操作超时（超过 90 秒）：网络缓慢或远程服务器无响应，请稍后重试或检查代理。', en: 'Operation timed out (over 90s): slow network or unresponsive remote. Retry later or check your proxy.' },
}

const TIMEOUT_TOKEN = 'E_TIMEOUT'

function translateParameterizedHostError(code: string, fallback: string, activeLang: Lang): string | null {
  if (code === 'path-not-accessible') {
    const m = fallback.match(/^目录不存在或无法访问：(.+)$/)
    if (m) return activeLang === 'zh' ? fallback : `Directory does not exist or is inaccessible: ${m[1]}`
    return activeLang === 'zh' ? '目录不存在或无法访问' : 'Directory does not exist or is inaccessible'
  }
  if (code === 'bad-path') {
    const m1 = fallback.match(/^非法(?:目录)?路径：(.+)$/)
    if (m1) return activeLang === 'zh' ? fallback : `Invalid path: ${m1[1]}`
    const m2 = fallback.match(/^目录越界：(.+)$/)
    if (m2) return activeLang === 'zh' ? fallback : `Path is outside workspace: ${m2[1]}`
    return activeLang === 'zh' ? '非法路径' : 'Invalid path'
  }
  if (code === 'not-found') {
    const m = fallback.match(/^文件不存在：(.+)$/)
    if (m) return activeLang === 'zh' ? fallback : `File does not exist: ${m[1]}`
    if (fallback === '未找到指定提交') return activeLang === 'zh' ? fallback : 'Commit not found'
    return activeLang === 'zh' ? '未找到目标' : 'Not found'
  }
  if (code === 'open-failed' && fallback === '打开失败') {
    return activeLang === 'zh' ? fallback : 'Failed to open'
  }
  if (code === 'internal') {
    if (fallback === 'git route unavailable') {
      return activeLang === 'zh' ? '后台 Git 路由不可用，请检查服务状态' : 'Git route unavailable; check the background server'
    }
    if (fallback === 'malformed request' || fallback === 'method not allowed' || fallback === '' || fallback === '内部错误') {
      return activeLang === 'zh' ? '内部错误' : 'Internal error'
    }
    return fallback
  }
  return null
}

/**
 * 把宿主或 Git CLI 的错误对象解析为结构化本地化结果：
 * 先匹配宿主稳定错误码，再走 Git CLI 英文 stderr 规则解析与一键修复识别。
 */
export function analyzeError(
  error: Partial<GitError> | string | undefined,
  fallback: string,
): AnalyzedGitError {
  const errObj: Partial<GitError> = typeof error === 'string'
    ? { message: error }
    : (error ?? {})
  const raw = (errObj.message ?? fallback ?? '').trim()
  const code = errObj.code

  if (code === 'timeout' || raw.includes(TIMEOUT_TOKEN) || raw.includes('超时')) {
    return {
      text: HOST_ERRORS.timeout![lang],
      ...(raw && !raw.includes('超时') ? { raw } : {}),
      matchedRule: true,
    }
  }
  if (code !== undefined) {
    const paramText = translateParameterizedHostError(code, raw || fallback, lang)
    if (paramText !== null) return { text: paramText, matchedRule: true }
    if (HOST_ERRORS[code] !== undefined) return { text: HOST_ERRORS[code][lang], matchedRule: true }
  }
  const analyzed = analyzeGitError(errObj, raw || fallback, lang)
  if (!analyzed.matchedRule && (raw.includes('timed out') || fallback.includes('timed out'))) {
    return {
      text: HOST_ERRORS.timeout![lang],
      ...(raw ? { raw } : {}),
      matchedRule: true,
    }
  }
  return analyzed
}

/**
 * 把宿主的错误对象翻译成当前语言；收录不到的 code 回退到 Git CLI 规则译文或宿主原文。
 */
export function tError(code: string | undefined, fallback: string): string {
  return analyzeError(code !== undefined ? { code, message: fallback } : fallback, fallback).text
}

export function t(key: string, params?: Record<string, string>): string {
  const text = DICTS[lang][key] ?? DICTS.zh[key] ?? key
  if (params === undefined) return text
  return text.replace(/\{(\w+)\}/g, (match, name: string) => params[name] ?? match)
}

/**
 * React hook：当活动语言变化时重新渲染组件。返回的 t() 是模块级稳定引用，
 * 因此被 memo 化的回调可以安全地依赖它。
 */
export function useT(): (key: string, params?: Record<string, string>) => string {
  useSyncExternalStore(subscribe, getSnapshot)
  return t
}
