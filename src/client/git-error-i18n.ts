/**
 * Git CLI 原始英文 stderr 解析与本地化引擎。
 * 负责将常见英文报错转译为通俗中文/英文操作指导，并提取分支/文件上下文生成安全的一键自愈动作。
 * @module dsh-git-panel/client/git-error-i18n
 */

import type { GitError } from '../core/types.ts'

export type ErrorLang = 'zh' | 'en'

export type GitQuickFix =
  | { kind: 'push-upstream'; branch?: string; remotes: string[]; defaultRemote?: string }
  | { kind: 'sync-before-push' }
  | { kind: 'stash-changes' }
  | { kind: 'view-conflicts'; files?: string[] }

export interface AnalyzedGitError {
  /** 面向用户展示的主提示文案。 */
  text: string
  /** 经过清理的原 Git 报错文本（用于可折叠「查看原始报错」）。 */
  raw?: string
  /** 是否需要在报错框内嵌 HTTPS 账号凭据表单。 */
  showAuthForm?: boolean
  /** 安全的一键修复动作建议。 */
  quickFix?: GitQuickFix
  /** 是否命中具体规则；未命中时的纯英文陌生报错可提示/自动展开原始信息。 */
  matchedRule: boolean
}

const OP_LABEL: Record<string, Record<ErrorLang, string>> = {
  'push-failed': { zh: '推送失败', en: 'Push failed' },
  'pull-failed': { zh: '拉取失败', en: 'Pull failed' },
  'fetch-failed': { zh: '抓取远程失败', en: 'Fetch failed' },
  'sync-pull-failed': { zh: '同步（拉取阶段）失败', en: 'Sync (pull) failed' },
  'sync-push-failed': { zh: '同步（推送阶段）失败', en: 'Sync (push) failed' },
  'switch-failed': { zh: '切换分支失败', en: 'Branch switch failed' },
  'merge-failed': { zh: '合并分支失败', en: 'Merge failed' },
  'commit-failed': { zh: '提交失败', en: 'Commit failed' },
  'cherry-pick-failed': { zh: '摘取提交失败', en: 'Cherry-pick failed' },
  'revert-failed': { zh: '撤销提交失败', en: 'Revert failed' },
  'rename-failed': { zh: '重命名分支失败', en: 'Rename branch failed' },
  'delete-failed': { zh: '删除分支失败', en: 'Delete branch failed' },
  'stage-failed': { zh: '暂存文件失败', en: 'Stage failed' },
  'unstage-failed': { zh: '取消暂存失败', en: 'Unstage failed' },
  'discard-failed': { zh: '放弃更改失败', en: 'Discard failed' },
  'stash-failed': { zh: '储藏改动失败', en: 'Stash failed' },
  'stash-pop-failed': { zh: '恢复储藏失败', en: 'Stash pop failed' },
  'stash-list-failed': { zh: '读取储藏列表失败', en: 'Failed to list stash' },
  'diff-failed': { zh: '读取差异失败', en: 'Failed to read diff' },
  'show-failed': { zh: '读取文件内容失败', en: 'Failed to read file from history' },
}

const HAS_CJK_RE = /[\u4e00-\u9fff]/u

/** 从 `would be overwritten by ...:` 后的缩进行中提取被阻断文件列表。 */
function extractOverwrittenFiles(raw: string): string[] {
  const lines = raw.split(/\r?\n/u)
  const files: string[] = []
  let collecting = false
  for (const line of lines) {
    if (/would be overwritten by\b/iu.test(line)) {
      collecting = true
      continue
    }
    if (!collecting) continue
    if (/^Please\s+(commit|move|remove)/iu.test(line.trim()) || /^Aborting/iu.test(line.trim()) || line.trim() === '') {
      if (files.length > 0) break
      continue
    }
    if (/^\s+\S/u.test(line)) {
      const clean = line.trim()
      if (clean) files.push(clean)
    } else if (files.length > 0) {
      break
    }
  }
  return files
}

/** 从 `CONFLICT (...): ... in <file>` 中提取冲突文件路径。 */
function extractConflictFiles(raw: string): string[] {
  const files: string[] = []
  const seen = new Set<string>()
  for (const line of raw.split(/\r?\n/u)) {
    const m = /CONFLICT\s*\([^)]+\):\s*(?:Merge conflict in|Rename\/delete in|Modify\/delete in)\s+(.+)$/iu.exec(line.trim())
    const path = m?.[1]?.trim()
    if (path && !seen.has(path)) {
      seen.add(path)
      files.push(path)
    }
  }
  return files
}

function formatFileSnippet(files: readonly string[], lang: ErrorLang): string {
  if (files.length === 0) return ''
  const head = files.slice(0, 2).join(lang === 'zh' ? '、' : ', ')
  if (files.length <= 2) {
    return lang === 'zh' ? `（涉及：${head}）` : ` (${head})`
  }
  return lang === 'zh'
    ? `（涉及：${head} 等 ${files.length} 个文件）`
    : ` (${head} and ${files.length} files)`
}

/**
 * 解析并本地化 Git 错误信息。
 * 只对可识别的 Git CLI stderr 进行大白话转译，并把原始文本放在 `raw` 中以供按需展开。
 */
export function analyzeGitError(
  error: Partial<GitError> | string | undefined,
  fallbackText: string,
  lang: ErrorLang,
): AnalyzedGitError {
  const errObj: Partial<GitError> = typeof error === 'string'
    ? { code: undefined, message: error }
    : (error ?? {})
  const code = errObj.code
  const raw = (errObj.message ?? fallbackText ?? '').trim()
  const remotes = errObj.remotes

  // 1. 游离 HEAD
  if (
    code === 'detached-head'
    || /You are not currently on a branch|HEAD detached|not currently on any branch/iu.test(raw)
  ) {
    return {
      text: lang === 'zh'
        ? '当前处于游离状态（HEAD 未检出任何分支），请先切换到目标分支再提交或推送。'
        : 'HEAD is detached and not on any branch. Switch to a branch first.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 2. 当前分支无上游分支 / 无跟踪关系 / 无任何远端
  const noUpstreamBranchMatch = /current branch\s+(\S+)\s+has no upstream branch/iu.exec(raw)
  const isNoUpstream =
    code === 'no-remotes'
    || noUpstreamBranchMatch !== null
    || /no configured push destination/iu.test(raw)
    || /There is no tracking information for the current branch/iu.test(raw)
    || /no configured pull destination/iu.test(raw)

  if (isNoUpstream) {
    const branch = errObj.branch ?? noUpstreamBranchMatch?.[1]
    const bText = branch ? (lang === 'zh' ? `「${branch}」` : ` "${branch}"`) : ''
    if (code === 'no-remotes' || (remotes !== undefined && remotes.length === 0)) {
      return {
        text: lang === 'zh'
          ? `当前分支${bText}无法推送或同步：仓库尚未添加任何远程仓库地址，请先关联远程仓库。`
          : `Cannot push or sync${bText}: no remote repository is configured yet.`,
        raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
        matchedRule: true,
      }
    }
    if (code === 'pull-failed') {
      return {
        text: lang === 'zh'
          ? `拉取失败：当前分支${bText}尚未绑定远程分支。如果是本地新分支想首次上传，请直接点「推送」；如果想跟踪已有远程分支，请在下方远程分支列表双击检出。`
          : `Pull failed: branch${bText} is not tracking a remote branch yet. Push to publish it, or double-click a remote branch to track.`,
        raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
        matchedRule: true,
      }
    }
    const multiRemote = remotes !== undefined && remotes.length >= 2
    return {
      text: lang === 'zh'
        ? `当前分支${bText}尚未关联远程上游分支，Git 无法自动确定要推送到哪里。${multiRemote ? '请在下方选择目标远端后点击「推送并绑定上游」：' : '点击下方按钮即可首次推送并绑定上游：'}`
        : `Current branch${bText} has no upstream branch.${multiRemote ? ' Choose a target remote below and click "Push & Set Upstream":' : ' Click below to push and set upstream:'}`,
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      quickFix: {
        kind: 'push-upstream',
        branch,
        remotes: remotes ?? [],
        defaultRemote: errObj.defaultRemote,
      },
      matchedRule: true,
    }
  }

  // 3. 远程超前本地（non-fast-forward / fetch first）
  if (
    /Updates were rejected because the remote contains work|Updates were rejected because the tip of your current branch is behind|\(non-fast-forward\)|\(fetch first\)/iu.test(raw)
  ) {
    return {
      text: lang === 'zh'
        ? '推送被拒绝：远程仓库存在你本地尚未拉取的新提交。请点击下方「先同步再推送」合入远程更新后再重试。'
        : 'Push rejected because the remote has newer commits. Sync (pull --rebase) and push again.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      quickFix: { kind: 'sync-before-push' },
      matchedRule: true,
    }
  }

  // 4. 合并 / 变基 / 摘取冲突
  if (
    /CONFLICT\s*\(|Automatic merge failed|fix conflicts and then commit|Resolve all conflicts manually|unmerged files|needs merge|unresolved conflict|resolve your current index first|could not apply\s+[0-9a-f]+/iu.test(raw)
  ) {
    const files = extractConflictFiles(raw)
    return {
      text: lang === 'zh'
        ? `发生合并冲突${formatFileSnippet(files, 'zh')}：Git 无法自动合并部分差异，请先解决冲突并保存后再提交。`
        : `Conflict detected${formatFileSnippet(files, 'en')}. Resolve conflicts and commit the result.`,
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      quickFix: { kind: 'view-conflicts', files },
      matchedRule: true,
    }
  }

  // 5. 本地未提交/未跟踪改动阻断切换/拉取/合并
  if (
    /local changes to the following files would be overwritten|Untracked working tree files would be overwritten|cannot pull with rebase:\s*You have unstaged changes|Please commit your changes or stash them|cannot (?:switch|checkout).*uncommitted changes/iu.test(raw)
  ) {
    const files = extractOverwrittenFiles(raw)
    const isUntracked = /Untracked working tree files/iu.test(raw)
    return {
      text: lang === 'zh'
        ? `操作被阻止：工作区存在未提交${isUntracked ? '（或同名未跟踪）' : ''}的本地改动${formatFileSnippet(files, 'zh')}，继续执行会被覆盖。请先「提交」或点击下方「先储藏改动」后再重试。`
        : `Blocked by local uncommitted${isUntracked ? ' or untracked' : ''} changes${formatFileSnippet(files, 'en')}. Commit or stash them before retrying.`,
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      quickFix: { kind: 'stash-changes' },
      matchedRule: true,
    }
  }

  // 6. 仓库正处于未完成的 merge / rebase / cherry-pick 流程中
  if (
    /MERGE_HEAD exists|CHERRY_PICK_HEAD exists|REVERT_HEAD exists|You are in the middle of a rebase|already a rebase-(?:apply|merge) directory|You have not concluded your merge/iu.test(raw)
  ) {
    return {
      text: lang === 'zh'
        ? '当前仓库有未完成的合并、变基或摘取流程，请先处理并提交（或中止该流程）后再试。'
        : 'A merge, rebase, or cherry-pick is already in progress. Finish or abort it first.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 7. HTTPS 凭据认证失败 / 缺失（带内嵌凭据输入表单）
  if (
    /OAuth|Authentication failed|Invalid username or password|HTTP Basic:\s*Access denied|could not read Username|terminal prompts disabled|could not read Password|401 Unauthorized/iu.test(raw)
  ) {
    return {
      text: lang === 'zh'
        ? '缺少 Git 访问凭据或认证已失效，请在下方直接输入账号和密码 / Token 并保存：'
        : 'Git authentication failed or credentials are missing. Enter and save them below:',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      showAuthForm: true,
      matchedRule: true,
    }
  }

  // 8. SSH 公钥认证失败
  if (/Permission denied \(publickey|Host key verification failed|No supported authentication methods available/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? 'SSH 公钥认证被拒绝：请检查本机 SSH 密钥是否已添加到 Git 平台且正在运行。'
        : 'SSH authentication failed. Verify your SSH key configuration and agent.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 9. 受保护分支或推送权限不足
  if (/pre-receive hook declined|protected branch|You are not allowed to push|403 Forbidden|insufficient permission|remote:\s*GitLab:\s*You are not allowed/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '推送被远程拒绝：你没有该分支的写入权限，或目标属于受保护分支（建议新建特性分支推送并发起合并请求）。'
        : 'Push declined by remote: insufficient permissions or target branch is protected.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 10. 网络域名解析与连接/超时/SSL 问题
  const resolveHostMatch = /Could not resolve host:\s*([^\s'"]+)/iu.exec(raw)
  if (resolveHostMatch) {
    const host = resolveHostMatch[1]
    return {
      text: lang === 'zh'
        ? `无法访问远程仓库：域名「${host}」解析失败，请检查网络连接、DNS 或代理设置。`
        : `Could not resolve remote host "${host}". Check network, DNS, or proxy settings.`,
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/Failed to connect to|Connection refused|Connection timed out|Recv failure|OpenSSL|SSL certificate problem|schannel:|unable to access .*Recv failure|Empty reply from server/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '连接远程仓库失败（网络超时、代理异常或 SSL 证书错误），请检查网络或代理配置后重试。'
        : 'Failed to connect to remote repository (network timeout, proxy error, or SSL issue).',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 11. 仓库地址无效或不存在
  if (/Repository .+ not found|does not appear to be a git repository|Could not read from remote repository/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '找不到指定远程仓库或无读取权限，请检查远程地址和仓库路径是否正确。'
        : 'Remote repository not found or inaccessible. Check remote URL and permissions.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 12. 锁文件占用
  if (/Another git process seems to be running|Unable to create ['"].*\.lock['"]/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '仓库操作被锁定：有另一个 Git 进程正在运行，或存在残留 .git/index.lock 锁文件（确认无其它 Git 程序后可清理该锁文件）。'
        : 'Repository is locked by another Git process or a stale .lock file.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 13. Git 提交作者未配置
  if (/Author identity unknown|Please tell me who you are/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '尚未配置 Git 提交者姓名与邮箱（user.name / user.email），请先在终端或仓库配置后再提交。'
        : 'Git author identity is not configured (user.name / user.email). Configure it before committing.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 14. 分支重命名 / 删除 / 引用的常见错误
  const existsMatch = /branch named ['"]([^'"]+)['"] already exists/iu.exec(raw)
  if (existsMatch) {
    return {
      text: lang === 'zh'
        ? `分支「${existsMatch[1]}」已存在，请换一个其他名称。`
        : `Branch "${existsMatch[1]}" already exists.`,
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  const notMergedMatch = /The branch ['"]([^'"]+)['"] is not fully merged/iu.exec(raw)
  if (notMergedMatch) {
    return {
      text: lang === 'zh'
        ? `分支「${notMergedMatch[1]}」尚有未合并到当前分支的提交，安全删除已阻止。`
        : `Branch "${notMergedMatch[1]}" is not fully merged.`,
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/checked out at|which you are currently on/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '无法删除当前正检出使用的分支，请先切换到其他分支。'
        : 'Cannot delete the branch you are currently checked out on.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/is not a valid branch name/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '非法分支名称，请勿包含空格或特殊禁止字符。'
        : 'Invalid branch name.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/invalid reference:|pathspec ['"].+['"] did not match|not something we can merge|bad revision|unknown revision/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '找不到目标分支、提交哈希或文件路径，请刷新分支与工作区列表后重试。'
        : 'Target branch, revision, or file path was not found. Refresh and retry.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 15. 其他高频操作报错
  if (/No stash entries found/iu.test(raw)) {
    return {
      text: lang === 'zh' ? '储藏区为空，没有可恢复的储藏记录。' : 'No stash entries found.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/nothing to commit|no changes added to commit/iu.test(raw)) {
    return {
      text: lang === 'zh' ? '暂存区为空，没有要提交的改动。' : 'Nothing is staged to commit.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/The previous cherry-pick is now empty/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '该提交的更改已在当前分支存在，无需重复摘取。'
        : 'The cherry-pick result is empty because changes are already applied.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/refusing to merge unrelated histories/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '两个分支没有共同提交历史，Git 默认拒绝合并。'
        : 'Refusing to merge unrelated histories.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/Filename too long/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '文件路径超出 Windows 默认长度限制，建议开启 Git 长路径支持（git config --global core.longpaths true）。'
        : 'Filename too long for Windows path limit (enable git core.longpaths).',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }
  if (/pre-commit|commit-msg|hook declined|prepare-commit-msg/iu.test(raw)) {
    return {
      text: lang === 'zh'
        ? '操作被 Git 钩子（Hook，如格式/提交规范检查）拦截，请展开下方原始报错查看具体校验失败信息。'
        : 'Blocked by a Git hook. Expand the raw error below for details.',
      raw: raw && !HAS_CJK_RE.test(raw) ? raw : undefined,
      matchedRule: true,
    }
  }

  // 16. 已知 CLI 错误码的兜底中文前缀（遇到未收录的极罕见纯英文报错）
  if (code !== undefined && OP_LABEL[code] !== undefined) {
    const label = OP_LABEL[code][lang]
    if (raw === '') {
      return { text: label, matchedRule: true }
    }
    if (lang === 'zh' && !HAS_CJK_RE.test(raw)) {
      return {
        text: `${label}：遇到未收录的 Git 异常，请查看下方原始报错了解详情。`,
        raw,
        matchedRule: false,
      }
    }
    return {
      text: `${label}：${raw}`,
      matchedRule: true,
    }
  }

  return {
    text: raw || (lang === 'zh' ? '操作失败' : 'Operation failed'),
    matchedRule: false,
  }
}
