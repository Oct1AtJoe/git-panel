// src/host/cli.ts
import { spawn as spawn3 } from "node:child_process";
import { existsSync as existsSync3, mkdirSync as mkdirSync2, readFileSync as readFileSync3, unlinkSync, writeFileSync as writeFileSync2 } from "node:fs";
import { createServer } from "node:http";
import { homedir as homedir3 } from "node:os";
import { dirname as dirname3, join as join3, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// src/host/git-service.ts
import { spawn } from "node:child_process";
import { readFile as readBytes, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative as relativePath, resolve as resolvePath, sep } from "node:path";
import { existsSync, readFileSync } from "node:fs";
var OUTPUT_CAP_BYTES = 1 << 20;
var DIFF_TEXT_CAP_BYTES = 1 << 21;
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var COMMIT_CACHE_LIMIT = 400;
function combineGitFailure(run, fallback) {
  const err = run.stderr.trim();
  const out = run.stdout.trim();
  if (err === "") return out || fallback;
  if (out !== "" && /CONFLICT|Automatic merge failed|fix conflicts|unmerged|Patch failed/iu.test(out) && !/CONFLICT|Automatic merge failed/iu.test(err)) {
    return `${err}
${out}`;
  }
  return err;
}
function safeRelative(name) {
  if (name === "" || name.startsWith("/") || name.startsWith("\\")) return false;
  if (/^[a-zA-Z]:/u.test(name)) return false;
  if (name === ".." || name.startsWith("../") || name.includes("/../") || name.endsWith("/..")) return false;
  return true;
}
function inside(root, absolute) {
  if (absolute === root) return true;
  return absolute.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}
function resolveNumstatRename(path) {
  if (path.includes("{") && path.includes("}")) {
    return path.replace(/\{[^{}]*=>\s*([^{}]*)\}/g, "$1").replace(/\/\//g, "/").trim();
  }
  const parts = path.split("=>");
  if (parts.length === 2) {
    return parts[1].trim();
  }
  return path;
}
function parseNumstat(output) {
  const result = /* @__PURE__ */ Object.create(null);
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = line.split("	");
    if (parts.length < 3) continue;
    const insStr = parts[0].trim();
    const delStr = parts[1].trim();
    const rawPath = parts.slice(2).join("	").trim();
    if (!rawPath) continue;
    const insertions = insStr === "-" ? 0 : parseInt(insStr, 10) || 0;
    const deletions = delStr === "-" ? 0 : parseInt(delStr, 10) || 0;
    const stat3 = { insertions, deletions };
    result[rawPath] = stat3;
    if (rawPath.includes("=>")) {
      const newPath = resolveNumstatRename(rawPath);
      if (newPath && newPath !== rawPath) {
        result[newPath] = stat3;
      }
      const porcelainArrow = rawPath.replace("=>", "->");
      result[porcelainArrow] = stat3;
    }
  }
  return result;
}
async function countFileLines(fullPath) {
  try {
    const s = await stat(fullPath);
    if (!s.isFile() || s.size > 2 * 1024 * 1024) return void 0;
    const buf = await readBytes(fullPath);
    if (buf.includes(0)) return void 0;
    let lines = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 10) lines++;
    }
    if (buf.length > 0 && buf[buf.length - 1] !== 10) lines++;
    return lines;
  } catch {
    return void 0;
  }
}
function subprocessRunner() {
  let current = null;
  const MAX_CONCURRENT = 3;
  let active = 0;
  const waiters = [];
  const acquire = async () => {
    while (active >= MAX_CONCURRENT) await new Promise((resolve2) => {
      waiters.push(resolve2);
    });
    active += 1;
  };
  const release = () => {
    active -= 1;
    waiters.shift()?.();
  };
  return {
    cancel() {
      if (current !== null) {
        current.kill("SIGTERM");
        current = null;
      }
    },
    async run(argv, cwd) {
      const networkOp = argv.includes("pull") || argv.includes("fetch") || argv.includes("push") || argv.includes("clone");
      if (!networkOp) await acquire();
      let released = false;
      const once = () => {
        if (released) return;
        released = true;
        if (!networkOp) release();
      };
      try {
        return await new Promise((resolve2) => {
          const isWindows = process.platform === "win32";
          const homeDir = homedir();
          const env = {
            ...process.env,
            ...isWindows ? {
              USERPROFILE: process.env.USERPROFILE || homeDir,
              HOME: process.env.HOME || process.env.USERPROFILE || homeDir,
              APPDATA: process.env.APPDATA || `${homeDir}\\AppData\\Roaming`,
              LOCALAPPDATA: process.env.LOCALAPPDATA || `${homeDir}\\AppData\\Local`
            } : {},
            // 后台进程绝不进入交互式提示：没有 TTY，一旦发问就会挂到超时。
            GIT_TERMINAL_PROMPT: "0",
            // GCM 的 GUI 对话框需要有桌面会话；本进程由 launchd 后台拉起，
            // 弹窗可能无人应答而卡死，因此明确禁掉 GUI，让它直接报错。
            GCM_INTERACTIVE: "never",
            GCM_MODAL_PROMPT: "false",
            // VS Code 同款：强制英文输出 + 不分页。
            LANGUAGE: "en",
            LC_ALL: "en_US.UTF-8",
            LANG: "en_US.UTF-8",
            GIT_PAGER: "cat",
            // 企业内网 GitLab 不走代理，直连更快。
            NO_PROXY: "*sjfood.us,localhost,127.0.0.1",
            no_proxy: "*sjfood.us,localhost,127.0.0.1"
          };
          const isNetworkOp = argv.includes("pull") || argv.includes("fetch") || argv.includes("push") || argv.includes("clone");
          const timeout = isNetworkOp ? 9e4 : 2e4;
          const credPath = join(homeDir, ".git-credentials");
          const credArgPath = credPath.replace(/\\/g, "/");
          const credArgs = existsSync(credPath) ? [
            "-c",
            `credential.helper=store --file=${credArgPath}`,
            // 我们的凭据按主机存（https://user:pass@host）；若开了 useHttpPath，
            // git 会要求按仓库路径精确匹配从而永远取不到，这里显式关闭。
            "-c",
            "credential.useHttpPath=false"
          ] : [];
          const fullArgv = [...credArgs, ...argv];
          let timedOut = false;
          const child = spawn("git", fullArgv, {
            cwd,
            windowsHide: true,
            env,
            stdio: ["ignore", "pipe", "pipe"]
          });
          current = child;
          const MAX = OUTPUT_CAP_BYTES;
          let stdout = "";
          let stderr = "";
          let settled = false;
          child.stdout?.setEncoding("utf8");
          child.stderr?.setEncoding("utf8");
          child.stdout?.on("data", (chunk) => {
            if (stdout.length < MAX) stdout += chunk;
          });
          child.stderr?.on("data", (chunk) => {
            if (stderr.length < MAX) stderr += chunk;
          });
          const timer = setTimeout(() => {
            timedOut = true;
            try {
              child.kill("SIGTERM");
            } catch {
            }
          }, timeout);
          const finish = (exitCode) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            current = null;
            once();
            if (exitCode !== 0) {
              let errMsg = stderr.trim() !== "" ? stderr.trim() : `git exited with code ${exitCode}`;
              if (timedOut) {
                errMsg = "E_TIMEOUT: operation timed out";
              }
              resolve2({ exitCode, stdout, stderr: errMsg });
            } else {
              resolve2({ exitCode: 0, stdout, stderr });
            }
          };
          child.on("error", (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            current = null;
            once();
            resolve2({ exitCode: 1, stdout, stderr: err.message || String(err) });
          });
          child.on("close", (code) => finish(code ?? 1));
        });
      } catch (error) {
        once();
        throw error;
      }
    }
  };
}
var REC = "";
var FIELD = "";
function sanitize(text) {
  return text.replace(/[\u0000-\u001d\u007f]/g, " ");
}
function splitRecords(text) {
  return text.split(REC).map((record) => record.startsWith("\n") ? record.slice(1) : record).filter((record) => record !== "");
}
var GitService = class {
  constructor(runner, gate) {
    this.runner = runner;
    this.gate = gate;
  }
  /**
   * 提交级缓存：提交内容（含父提交 id 与文件内容）一经产生永不改变，
   * 因此可以安全地按 commit sha 长期缓存，避免重复 fork git 进程。
   */
  commitParentCache = /* @__PURE__ */ new Map();
  commitFileDiffCache = /* @__PURE__ */ new Map();
  /**
   * 工作区根与 git 目录：同一工作区的 rev-parse 结果不会变，但每次
   * status/fileStatus 都会重新 fork 一次 git（Windows 约 60ms）。按 canonical
   * 缓存 Promise，顺带合并并发首算。
   */
  roots = /* @__PURE__ */ new Map();
  /** 当前分支短名：一次面板刷新里 branches/graph/current 会各问一遍。 */
  branchCache = /* @__PURE__ */ new Map();
  /** 文件树徽章轮询的短缓存。2 秒内重复询问直接返回，不再 fork git。 */
  fileStatusCache = /* @__PURE__ */ new Map();
  /** 缓存写入：超限时整体清空（提交级缓存无失效语义，粗暴清空即可）。 */
  cacheSet(map, key, value) {
    if (map.size >= COMMIT_CACHE_LIMIT) map.clear();
    map.set(key, value);
  }
  async requireWorkspace(path) {
    const verdict = await this.gate(path);
    if (!verdict.ok) throw Object.assign(new Error(verdict.error.message), { gitError: verdict.error });
    return verdict.canonical;
  }
  /** 解析仓库显示名（顶层目录的基名）。 */
  async repoName(canonical) {
    const { toplevel } = await this.rootsOf(canonical);
    return toplevel.split(/[\\/]/).pop() ?? canonical;
  }
  /** 当前分支短名（HEAD 游离时为空）。1 秒内重复询问复用上一次结果。 */
  async currentBranch(canonical) {
    const cached = this.branchCache.get(canonical);
    const now = Date.now();
    if (cached !== void 0 && now - cached.at < 1e3) return cached.value;
    const run = await this.runner.run(["symbolic-ref", "--quiet", "--short", "HEAD"], canonical);
    const value = run.exitCode === 0 ? run.stdout.trim() : "";
    this.branchCache.set(canonical, { at: now, value });
    return value;
  }
  /** 轻量级当前分支探测（一次或两次 git 调用），用于 chip 标签。 */
  async current(path) {
    const canonical = await this.requireWorkspace(path);
    const [repo, current] = await Promise.all([
      this.repoName(canonical),
      this.currentBranch(canonical)
    ]);
    return { repo, current };
  }
  /** 带 ahead/behind 相对上游的分支列表。 */
  async branches(path) {
    const canonical = await this.requireWorkspace(path);
    const [repo, current] = await Promise.all([
      this.repoName(canonical),
      this.currentBranch(canonical)
    ]);
    const run = await this.runner.run(
      ["for-each-ref", "--sort=-committerdate", `--format=%(refname)${FIELD}%(objectname:short)${FIELD}%(committerdate:iso8601)${FIELD}%(subject)${FIELD}%(authorname)${FIELD}%(upstream:short)${FIELD}%(upstream:track)${REC}`, "refs/heads", "refs/remotes"],
      canonical
    );
    if (run.exitCode !== 0) {
      throw Object.assign(
        new Error(run.stderr.trim() || "not a git repository"),
        { gitError: { code: "not-a-repo", message: run.stderr.trim() || "not a git repository" } }
      );
    }
    const local = [];
    const remote = [];
    for (const record of splitRecords(run.stdout)) {
      const [ref, sha, date, subject, author, upstream, track] = record.split(FIELD);
      if (!ref || !sha) continue;
      const isRemote = ref.startsWith("refs/remotes/");
      const name = isRemote ? ref.slice("refs/remotes/".length) : ref.slice("refs/heads/".length);
      const row = {
        name: sanitize(name),
        sha: sanitize(sha),
        date: sanitize(date),
        subject: sanitize(subject ?? "").slice(0, 80),
        author: sanitize(author ?? "").slice(0, 60),
        current: !isRemote && name === current
      };
      if (!isRemote && upstream) {
        row.ahead = Number(/ahead (\d+)/.exec(track ?? "")?.[1] ?? 0);
        row.behind = Number(/behind (\d+)/.exec(track ?? "")?.[1] ?? 0);
      }
      if (isRemote) {
        remote.push(row);
      } else {
        local.push(row);
      }
    }
    const sortRows = (rows) => {
      rows.sort((x, y) => {
        if (x.name === current) return -1;
        if (y.name === current) return 1;
        const tx = Date.parse(x.date) || 0;
        const ty = Date.parse(y.date) || 0;
        if (ty !== tx) return ty - tx;
        return x.name.localeCompare(y.name);
      });
      return rows;
    };
    return { repo, current, local: sortRows(local), remote: sortRows(remote) };
  }
  /** 切换到已存在的分支（或为远程分支创建本地跟踪分支）。 */
  async switchBranch(path, branch) {
    const canonical = await this.requireWorkspace(path);
    const argv = branch.startsWith("origin/") ? ["switch", "-c", branch.slice("origin/".length), "--track", branch] : ["switch", branch];
    const run = await this.runner.run(argv, canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "switch-failed", message: combineGitFailure(run, `git switch ${branch} failed`) } };
    }
    this.branchCache.delete(canonical);
    return { ok: true, output: run.stdout.trim() };
  }
  /** 拉取当前分支（使用其上游）。 */
  async pull(path) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["pull"], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "pull-failed", message: combineGitFailure(run, "git pull failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 拉取所有远程，并执行 prune。 */
  async fetchAll(path) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["fetch", "--all", "--prune"], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "fetch-failed", message: combineGitFailure(run, "git fetch failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 重命名本地分支（git branch -m）。 */
  async renameBranch(path, from, to) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["branch", "-m", from, to], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "rename-failed", message: combineGitFailure(run, "git branch -m failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 强制删除本地分支（git branch -D）。 */
  async deleteBranch(path, branch) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["branch", "-D", branch], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "delete-failed", message: combineGitFailure(run, "git branch -D failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 删除远程分支（git push <remote> --delete <name>）。 */
  async deleteRemoteBranch(path, branch) {
    const canonical = await this.requireWorkspace(path);
    const slash = branch.indexOf("/");
    if (slash <= 0 || slash === branch.length - 1) {
      return { ok: false, output: "", error: { code: "bad-branch", message: `invalid remote branch: ${branch}` } };
    }
    const remote = branch.slice(0, slash);
    const name = branch.slice(slash + 1);
    const run = await this.runner.run(["push", remote, "--delete", name], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "delete-failed", message: combineGitFailure(run, "git push --delete failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 将某分支合入当前分支（git merge --no-edit）。 */
  async mergeBranch(path, branch) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["merge", "--no-edit", branch], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "merge-failed", message: combineGitFailure(run, "git merge failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 工作区状态摘要：变更文件列表（git status --porcelain）、增减行统计，并自动读取 MERGE_MSG。 */
  async status(path) {
    const canonical = await this.requireWorkspace(path);
    const [run, diffRun, cachedDiffRun] = await Promise.all([
      this.runner.run(["status", "--porcelain", "--untracked-files=all"], canonical),
      this.runner.run(["-c", "core.quotepath=false", "diff", "--numstat"], canonical),
      this.runner.run(["-c", "core.quotepath=false", "diff", "--cached", "--numstat"], canonical)
    ]);
    if (run.exitCode !== 0) {
      return { ok: false, output: "", error: { code: "status-failed", message: run.stderr.trim() || "git status failed" } };
    }
    const lines = run.stdout.split("\n").filter((l) => l.trim() !== "");
    const output = lines.join("\n");
    const unstagedStats = diffRun.exitCode === 0 ? parseNumstat(diffRun.stdout) : {};
    const stagedStats = cachedDiffRun.exitCode === 0 ? parseNumstat(cachedDiffRun.stdout) : {};
    const untrackedFiles = [];
    for (const line of lines) {
      if (line.startsWith("?? ")) {
        const file = line.slice(3).trim();
        if (file && safeRelative(file)) untrackedFiles.push(file);
      }
    }
    if (untrackedFiles.length > 0) {
      const batch = untrackedFiles.slice(0, 50);
      await Promise.all(batch.map(async (file) => {
        const full = resolvePath(canonical, file);
        if (!inside(canonical, full)) return;
        const linesCount = await countFileLines(full);
        if (typeof linesCount === "number") {
          unstagedStats[file] = { insertions: linesCount, deletions: 0 };
        }
      }));
    }
    let mergeMsg = "";
    try {
      const { gitDir } = await this.rootsOf(canonical);
      const mergeMsgPath = join(gitDir, "MERGE_MSG");
      if (existsSync(mergeMsgPath)) {
        mergeMsg = readFileSync(mergeMsgPath, "utf8").split("\n")[0].trim();
      }
    } catch {
    }
    return { ok: true, output, mergeMsg, stagedStats, unstagedStats };
  }
  /** 单个文件暂存（git add -- <file>）。 */
  async stageFile(path, file) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (name === "" || name.startsWith("/") || name === ".." || name.includes("/../")) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const run = await this.runner.run(["add", "--", name], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "stage-failed", message: combineGitFailure(run, "git add failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 取消单个文件暂存（git reset HEAD -- <file> 或 git restore --staged -- <file>）。 */
  async unstageFile(path, file) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (name === "" || name.startsWith("/") || name === ".." || name.includes("/../")) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const run = await this.runner.run(["reset", "HEAD", "--", name], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "unstage-failed", message: combineGitFailure(run, "git reset failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 放弃工作区未暂存修改（git checkout -- <file> 或 git clean for untracked）。 */
  async discardFile(path, file, untracked) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (name === "" || name.startsWith("/") || name === ".." || name.includes("/../")) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const argv = untracked ? ["clean", "-fd", "--", name] : ["checkout", "--", name];
    const run = await this.runner.run(argv, canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "discard-failed", message: combineGitFailure(run, "discard failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /**
   * 单个文件的变更 diff。
   *
   * @param scope - `worktree`：HEAD ↔ 工作区（默认，历史行为）；`staged`：HEAD ↔
   *   暂存区（`--cached`）；`unstaged`：暂存区 ↔ 工作区（`git diff`）。
   */
  async diffFile(path, file, scope = "worktree") {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (name === "" || name.startsWith("/") || name === ".." || name.includes("/../")) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const args = scope === "staged" ? ["diff", "--cached", "--", name] : scope === "unstaged" ? ["diff", "--", name] : ["diff", "HEAD", "--", name];
    const run = await this.runner.run(args, canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: "", error: { code: "diff-failed", message: run.stderr.trim() || "git diff failed" } };
    }
    return { ok: true, output: run.stdout };
  }
  /**
   * 单个文件在指定作用域下的增删行数（`git diff --numstat`）。
   *
   * 中间区用 LCS 对齐渲染行，但头部统计统一采用 git 的 numstat：git 的 xdiff 在
   * 重排较多的 hunk 上会比最优 LCS 多计几行「移动」，而右侧面板显示的也是 numstat。
   * 两边同源，才不会出现「头部 +679 / 面板 +691」这种错位。
   */
  async diffStatOf(path, file, scope = "worktree") {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (name === "" || name.startsWith("/") || name === ".." || name.includes("/../")) {
      return { ok: false, error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const args = scope === "staged" ? ["diff", "--cached", "--numstat", "--", name] : scope === "unstaged" ? ["diff", "--numstat", "--", name] : ["diff", "HEAD", "--numstat", "--", name];
    const run = await this.runner.run(args, canonical);
    if (run.exitCode !== 0) {
      return { ok: false, error: { code: "diff-failed", message: run.stderr.trim() || "git diff --numstat failed" } };
    }
    const line = run.stdout.split("\n").find((entry) => entry.trim() !== "") ?? "";
    const [rawAdded, rawRemoved] = line.split("	");
    const toNumber = (raw) => raw !== void 0 && /^\d+$/u.test(raw) ? Number(raw) : null;
    return { ok: true, added: toNumber(rawAdded), removed: toNumber(rawRemoved) };
  }
  /**
   * 暂存区（staged）的变更内容，外加仓库最近的提交主题。
   *
   * 自动生成提交信息只需这两样：`git diff --cached` 说明「改了什么」，
   * 最近的主题说明「这个仓库怎么写提交信息」（语言 / 前缀 / 语气）。
   * 暂存区为空时 diff 为空串，由调用方据此给出提示且不触发生成。
   */
  async stagedContext(path) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["diff", "--cached"], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, error: { code: "diff-failed", message: run.stderr.trim() || "git diff --cached failed" } };
    }
    const log = await this.runner.run(["log", "-5", "--format=%s"], canonical);
    const subjects = log.exitCode === 0 ? log.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "") : [];
    return { ok: true, diff: run.stdout, subjects };
  }
  /** 获取文件 HEAD 版本的内容（git show HEAD:<仓库相对路径>）。 */
  async showHead(path, file) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (!safeRelative(name)) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const { toplevel } = await this.rootsOf(canonical);
    const absolute = resolvePath(canonical, name);
    if (!inside(canonical, absolute)) {
      return { ok: false, output: "", error: { code: "outside-workspace", message: "\u6587\u4EF6\u4F4D\u4E8E\u5DE5\u4F5C\u533A\u5916" } };
    }
    const tracked = relativePath(toplevel, absolute).split(sep).join("/");
    const run = await this.runner.run(["show", `HEAD:${tracked}`], toplevel);
    if (run.exitCode !== 0) {
      return { ok: false, output: "", error: { code: "show-failed", message: run.stderr.trim() || "git show HEAD failed" } };
    }
    return { ok: true, output: run.stdout };
  }
  /**
   * 获取文件在暂存区（index）中的内容（`git show :<仓库相对路径>`）。
   *
   * HEAD 是最后一次提交的快照，index 是「已暂存但还没提交」的快照；面板的
   * 「已暂存的更改」分组要看 HEAD ↔ index，就必须能单独取到 index 内容。
   *
   * index 中没有这个文件（未跟踪、或已暂存删除）**不是错误**：返回 `not-in-index`，
   * 由调用方按空内容处理，才能正确显示「全新增 / 全删除」，而不是弹一条红字。
   */
  async showIndex(path, file) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (!safeRelative(name)) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const { toplevel } = await this.rootsOf(canonical);
    const absolute = resolvePath(canonical, name);
    if (!inside(canonical, absolute)) {
      return { ok: false, output: "", error: { code: "outside-workspace", message: "\u6587\u4EF6\u4F4D\u4E8E\u5DE5\u4F5C\u533A\u5916" } };
    }
    const tracked = relativePath(toplevel, absolute).split(sep).join("/");
    const run = await this.runner.run(["show", `:${tracked}`], toplevel);
    if (run.exitCode !== 0) {
      const stderr = run.stderr.trim();
      if (/does not exist|not in the index|exists on disk, but not in/iu.test(stderr)) {
        return { ok: false, output: "", error: { code: "not-in-index", message: stderr || "not in index" } };
      }
      return { ok: false, output: "", error: { code: "show-failed", message: stderr || "git show :file failed" } };
    }
    return { ok: true, output: run.stdout };
  }
  /** 读取工作区文件的当前内容（UTF-8）；二进制与超限文件只回报元数据。 */
  async readFile(path, file) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (!safeRelative(name)) {
      return { ok: false, text: "", bytes: 0, binary: false, truncated: false, error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const absolute = resolvePath(canonical, name);
    if (!inside(canonical, absolute)) {
      return { ok: false, text: "", bytes: 0, binary: false, truncated: false, error: { code: "outside-workspace", message: "\u6587\u4EF6\u4F4D\u4E8E\u5DE5\u4F5C\u533A\u5916" } };
    }
    try {
      const info = await stat(absolute);
      if (info.isDirectory()) {
        return { ok: false, text: "", bytes: 0, binary: false, truncated: false, error: { code: "not-a-file", message: "\u8FD9\u662F\u4E00\u4E2A\u76EE\u5F55" } };
      }
      const buffer = await readBytes(absolute);
      const binary = buffer.includes(0);
      const truncated = buffer.byteLength > DIFF_TEXT_CAP_BYTES;
      const slice = truncated ? buffer.subarray(0, DIFF_TEXT_CAP_BYTES) : buffer;
      return {
        ok: true,
        text: binary ? "" : slice.toString("utf8"),
        bytes: buffer.byteLength,
        binary,
        truncated
      };
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { ok: true, text: "", bytes: 0, binary: false, truncated: false, missing: true };
      }
      return {
        ok: false,
        text: "",
        bytes: 0,
        binary: false,
        truncated: false,
        error: { code: "read-failed", message: error instanceof Error ? error.message : "\u8BFB\u53D6\u5931\u8D25" }
      };
    }
  }
  /** 保存文件内容（冲突解决或编辑回写）。 */
  async saveFile(path, file, content) {
    const canonical = await this.requireWorkspace(path);
    const name = file.trim();
    if (!safeRelative(name)) {
      return { ok: false, output: "", error: { code: "invalid-file", message: "\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84" } };
    }
    const absolute = resolvePath(canonical, name);
    if (!inside(canonical, absolute)) {
      return { ok: false, output: "", error: { code: "outside-workspace", message: "\u6587\u4EF6\u4F4D\u4E8E\u5DE5\u4F5C\u533A\u5916" } };
    }
    try {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(absolute, content, "utf8");
      return { ok: true, output: "saved" };
    } catch (error) {
      return { ok: false, output: "", error: { code: "write-failed", message: error instanceof Error ? error.message : "\u5199\u5165\u5931\u8D25" } };
    }
  }
  /**
   * 变更文件清单：以工作区根为基准的相对路径（含未跟踪），供客户端做同步的
   * 「这个文件有没有 git 改动」门禁；同时回报仓库根，便于客户端展示。
   */
  async fileStatus(path) {
    const canonical = await this.requireWorkspace(path);
    const held = this.fileStatusCache.get(canonical);
    if (held !== void 0 && Date.now() - held.at < 2e3) return { ok: true, value: held.value };
    const { toplevel } = await this.rootsOf(canonical);
    const run = await this.runner.run(["status", "--porcelain", "-z", "--untracked-files=normal"], toplevel);
    if (run.exitCode !== 0) {
      return { ok: false, error: { code: "status-failed", message: run.stderr.trim() || "git status failed" } };
    }
    const entries = [];
    const chunks = run.stdout.split("\0");
    for (let index = 0; index < chunks.length; index += 1) {
      const entry = chunks[index];
      if (entry === void 0 || entry.length < 4) continue;
      const code = entry.slice(0, 2);
      const target = entry.slice(3);
      if (code.startsWith("R") || code.startsWith("C")) index += 1;
      const absolute = resolvePath(toplevel, target);
      const local = relativePath(canonical, absolute).split(sep).join("/");
      if (local === "" || local.startsWith("../") || local === "..") continue;
      entries.push({ path: local, code });
    }
    entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
    const value = { workspace: canonical, toplevel, entries };
    this.fileStatusCache.set(canonical, { at: Date.now(), value });
    return { ok: true, value };
  }
  /**
   * 仓库根与 git 目录：非 git 目录回退到工作区根与 `.git`。
   * 结果按 canonical 缓存，避免每轮轮询重复 fork rev-parse。
   */
  rootsOf(canonical) {
    const cached = this.roots.get(canonical);
    if (cached !== void 0) return cached;
    const task = (async () => {
      const [top, dir] = await Promise.all([
        this.runner.run(["rev-parse", "--show-toplevel"], canonical),
        this.runner.run(["rev-parse", "--git-dir"], canonical)
      ]);
      const root = top.exitCode === 0 ? top.stdout.trim() : "";
      const rawDir = dir.exitCode === 0 ? dir.stdout.trim() : ".git";
      return {
        toplevel: root === "" ? canonical : root,
        gitDir: rawDir.startsWith("/") || /^[a-zA-Z]:/.test(rawDir) ? rawDir : join(canonical, rawDir)
      };
    })();
    this.roots.set(canonical, task);
    return task;
  }
  /** 摘取一个提交到当前分支（git cherry-pick）。 */
  /**
   * 用操作系统的默认程序打开工作区里的一个文件，或在文件管理器中定位该文件。
   *
   * 只在浏览器里做不到这件事：调用方在 Node 侧。路径同样受工作区门禁约束——
   * 只能访问工作区根之下的**已存在**文件，杜绝用它去开任意系统路径。
   * @param path - 工作区根。
   * @param file - 工作区相对路径。
   * @param reveal - 为 true 时在系统文件管理器中打开所在文件夹并选中文件。
   * @returns 打开的成败。
   */
  async openPath(path, file, reveal = false) {
    const root = await this.requireWorkspace(path);
    if (!safeRelative(file)) {
      return { ok: false, output: "", error: { code: "bad-path", message: `\u975E\u6CD5\u8DEF\u5F84\uFF1A${file}` } };
    }
    const absolute = resolvePath(root, file);
    if (!inside(root, absolute) || !existsSync(absolute)) {
      return { ok: false, output: "", error: { code: "not-found", message: `\u6587\u4EF6\u4E0D\u5B58\u5728\uFF1A${file}` } };
    }
    try {
      const [command, args] = reveal ? process.platform === "win32" ? ["explorer.exe", ["/select,", absolute]] : process.platform === "darwin" ? ["open", ["-R", absolute]] : ["xdg-open", [dirname(absolute)]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", absolute]] : [process.platform === "darwin" ? "open" : "xdg-open", [absolute]];
      const child = spawn(command, args, { cwd: root, detached: true, stdio: "ignore" });
      child.unref();
      return {
        ok: true,
        output: reveal ? `\u5DF2\u5728\u6587\u4EF6\u5939\u4E2D\u6253\u5F00\uFF1A${file}` : `\u5DF2\u7528\u7CFB\u7EDF\u9ED8\u8BA4\u7A0B\u5E8F\u6253\u5F00\uFF1A${file}`
      };
    } catch (error) {
      return { ok: false, output: "", error: { code: "open-failed", message: error.message || "\u6253\u5F00\u5931\u8D25" } };
    }
  }
  async cherryPick(path, sha) {
    const canonical = await this.requireWorkspace(path);
    const clean = sha.trim();
    if (clean === "") return { ok: false, output: "", error: { code: "empty-sha", message: "sha \u4E0D\u80FD\u4E3A\u7A7A" } };
    const run = await this.runner.run(["cherry-pick", clean], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "cherry-pick-failed", message: combineGitFailure(run, "git cherry-pick failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 撤销一个提交（git revert --no-edit）。 */
  async revertCommit(path, sha) {
    const canonical = await this.requireWorkspace(path);
    const clean = sha.trim();
    if (clean === "") return { ok: false, output: "", error: { code: "empty-sha", message: "sha \u4E0D\u80FD\u4E3A\u7A7A" } };
    const run = await this.runner.run(["revert", "--no-edit", clean], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "revert-failed", message: combineGitFailure(run, "git revert failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /**
   * 探测可用于推送绑定的全部真实远端列表与推荐默认远端（仅在无上游分支等场景按需调用，
   * 正常路径零额外 git 进程）。
   */
  async inspectPushTargets(canonical, branchHint) {
    const [remoteRun, pushDefaultRun, upstreamRun, detectedBranch] = await Promise.all([
      this.runner.run(["remote"], canonical),
      this.runner.run(["config", "--get", "remote.pushDefault"], canonical),
      this.runner.run(["for-each-ref", "--format=%(upstream:remotename)", "refs/heads"], canonical),
      branchHint && branchHint.trim() !== "" ? Promise.resolve(branchHint.trim()) : this.currentBranch(canonical)
    ]);
    const seen = /* @__PURE__ */ new Set();
    const remotes = [];
    if (remoteRun.exitCode === 0) {
      for (const line of remoteRun.stdout.split("\n")) {
        const name = line.trim();
        if (name && !seen.has(name)) {
          seen.add(name);
          remotes.push(name);
        }
      }
    }
    const pushDefault = pushDefaultRun.exitCode === 0 ? pushDefaultRun.stdout.trim() : "";
    let defaultRemote;
    if (pushDefault && seen.has(pushDefault)) {
      defaultRemote = pushDefault;
    } else if (remotes.length > 0) {
      const counts = /* @__PURE__ */ new Map();
      if (upstreamRun.exitCode === 0) {
        for (const line of upstreamRun.stdout.split("\n")) {
          const r = line.trim();
          if (r && seen.has(r)) counts.set(r, (counts.get(r) ?? 0) + 1);
        }
      }
      let best = "";
      let bestCount = 0;
      for (const [r, c] of counts) {
        if (c > bestCount) {
          best = r;
          bestCount = c;
        }
      }
      if (best) defaultRemote = best;
      else if (seen.has("origin")) defaultRemote = "origin";
      else defaultRemote = remotes[0];
    }
    return { remotes, defaultRemote, branch: detectedBranch };
  }
  /** 为 push / sync 构造结构化失败结果；遇到无上游/无跟踪信息时附带真实远端列表。 */
  async buildPushOrSyncError(canonical, code, stdout, stderr, fallback) {
    const rawMsg = stderr.trim() || fallback;
    const noUpstreamMatch = /current branch\s+(\S+)\s+has no upstream branch/iu.exec(rawMsg);
    const isNoTracking = noUpstreamMatch !== null || /no configured push destination/iu.test(rawMsg) || /There is no tracking information for the current branch/iu.test(rawMsg) || /no configured pull destination/iu.test(rawMsg);
    if (isNoTracking) {
      const targets = await this.inspectPushTargets(canonical, noUpstreamMatch?.[1]);
      return {
        ok: false,
        output: stdout,
        error: {
          code,
          message: rawMsg,
          remotes: targets.remotes,
          ...targets.defaultRemote !== void 0 ? { defaultRemote: targets.defaultRemote } : {},
          ...targets.branch !== "" ? { branch: targets.branch } : {}
        }
      };
    }
    return { ok: false, output: stdout, error: { code, message: rawMsg } };
  }
  /** 一键同步（git pull --rebase + 有超前则 git push）。 */
  async sync(path) {
    const canonical = await this.requireWorkspace(path);
    const pullRun = await this.runner.run(["pull", "--rebase"], canonical);
    if (pullRun.exitCode !== 0) {
      return this.buildPushOrSyncError(canonical, "sync-pull-failed", pullRun.stdout, combineGitFailure(pullRun, "git pull --rebase failed"), "git pull --rebase failed");
    }
    const pushRun = await this.runner.run(["push"], canonical);
    if (pushRun.exitCode !== 0) {
      return this.buildPushOrSyncError(canonical, "sync-push-failed", pushRun.stdout, combineGitFailure(pushRun, "git push failed"), "git push failed");
    }
    const out = [pullRun.stdout.trim(), pushRun.stdout.trim()].filter(Boolean).join("\n");
    return { ok: true, output: out || "Sync successful" };
  }
  /**
   * 提交已暂存的变更（git commit -m）。
   * 严格遵循暂存区隔离原则：只提交已暂存（staged）文件，不自动 add -A，
   * 未暂存（unstaged）文件一律保留在工作区。
   * 暂存区为空时返回 empty-stage 错误。
   */
  async commit(path, message) {
    const canonical = await this.requireWorkspace(path);
    const clean = message.trim();
    if (clean === "") {
      return { ok: false, output: "", error: { code: "empty-message", message: "commit message \u4E0D\u80FD\u4E3A\u7A7A" } };
    }
    const commitRun = await this.runner.run(["commit", "-m", clean], canonical);
    if (commitRun.exitCode !== 0) {
      const msg = combineGitFailure(commitRun, "git commit failed");
      const isNothingStaged = msg.includes("nothing to commit") || msg.includes("no changes added to commit");
      return {
        ok: false,
        output: commitRun.stdout,
        error: {
          code: isNothingStaged ? "empty-stage" : "commit-failed",
          message: isNothingStaged ? "\u6682\u5B58\u533A\u4E3A\u7A7A\uFF0C\u6CA1\u6709\u8981\u63D0\u4EA4\u7684\u6539\u52A8" : msg
        }
      };
    }
    return { ok: true, output: commitRun.stdout.trim() };
  }
  /**
   * 推送当前分支到上游；可选指定目标远端并建立上游跟踪关系（git push --set-upstream）。
   */
  async push(path, remote, setUpstream = false) {
    const canonical = await this.requireWorkspace(path);
    if (!setUpstream) {
      const run2 = await this.runner.run(["push"], canonical);
      if (run2.exitCode !== 0) {
        return this.buildPushOrSyncError(canonical, "push-failed", run2.stdout, run2.stderr, "git push failed");
      }
      return { ok: true, output: run2.stdout.trim() };
    }
    const targets = await this.inspectPushTargets(canonical);
    if (targets.branch === "") {
      return { ok: false, output: "", error: { code: "detached-head", message: "You are not currently on a branch (detached HEAD)" } };
    }
    if (targets.remotes.length === 0) {
      return { ok: false, output: "", error: { code: "no-remotes", message: "no configured push destination", remotes: [] } };
    }
    const cleanRemote = remote?.trim();
    let targetRemote;
    if (cleanRemote !== void 0 && cleanRemote !== "") {
      if (cleanRemote.startsWith("-") || /\s/u.test(cleanRemote) || !targets.remotes.includes(cleanRemote)) {
        return { ok: false, output: "", error: { code: "invalid-params", message: `\u672A\u77E5\u6216\u975E\u6CD5\u7684\u8FDC\u7A0B\u4ED3\u5E93\uFF1A${cleanRemote}` } };
      }
      targetRemote = cleanRemote;
    } else if (targets.remotes.length === 1) {
      targetRemote = targets.remotes[0];
    } else {
      return {
        ok: false,
        output: "",
        error: {
          code: "push-failed",
          message: `The current branch ${targets.branch} has no upstream branch.`,
          remotes: targets.remotes,
          ...targets.defaultRemote !== void 0 ? { defaultRemote: targets.defaultRemote } : {},
          branch: targets.branch
        }
      };
    }
    const run = await this.runner.run(["push", "--set-upstream", targetRemote, targets.branch], canonical);
    if (run.exitCode !== 0) {
      return this.buildPushOrSyncError(canonical, "push-failed", run.stdout, combineGitFailure(run, "git push failed"), "git push failed");
    }
    this.branchCache.delete(canonical);
    return {
      ok: true,
      output: `${targetRemote}/${targets.branch}`
    };
  }
  /** 暂存列表（git stash list）。 */
  async stashList(path) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["stash", "list"], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: "", error: { code: "stash-list-failed", message: run.stderr.trim() || "git stash list failed" } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /**
   * 抽屉（stash 栈）内容概览：条目数与其中涉及的文件总数。
   *
   * 两个必须注意的点，都是实测确认的：
   *
   * 1. `git stash list` 只给条目，不给文件。要知道「抽屉里有没有东西、多少个
   *    文件」必须对每条 `stash show --name-only`。
   * 2. `stash show --name-only` **默认不列出未跟踪文件**（因为 -u 产生的储藏把
   *    未跟踪部分放在第三个 parent 上），必须显式加 `-u`/`--include-untracked`，
   *    否则「储藏了 5 个文件」会被算成 2 个——数字直接骗人。
   */
  async stashSummary(path) {
    const canonical = await this.requireWorkspace(path);
    const list = await this.runner.run(["stash", "list", "--format=%gd"], canonical);
    if (list.exitCode !== 0) {
      return { ok: false, error: { code: "stash-list-failed", message: list.stderr.trim() || "git stash list failed" } };
    }
    const refs = list.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    let files = 0;
    for (const ref of refs) {
      const show = await this.runner.run(["stash", "show", "--include-untracked", "--name-only", ref], canonical);
      if (show.exitCode !== 0) continue;
      files += show.stdout.split("\n").filter((line) => line.trim() !== "").length;
    }
    return { ok: true, entries: refs.length, files };
  }
  /**
   * 把当前变更收进抽屉（git stash push -u -m）。
   *
   * `-u`（--include-untracked）是必需的：裸 `git stash push` 会收走已暂存的改动
   * 与已跟踪文件的未暂存改动，**但绝不碰未跟踪文件**——于是新建的文件会留在工作区，
   * 用户看到「储藏」之后变更列表里还挂着一堆文件，以为没生效。实测：带 -u 之后
   * 已暂存 / 未暂存已跟踪 / 未跟踪三类一并收走，工作区回到干净状态。
   */
  async stashPush(path, message) {
    const canonical = await this.requireWorkspace(path);
    const argv = ["stash", "push", "-u"];
    if (message !== void 0 && message.trim() !== "") argv.push("-m", message.trim());
    const run = await this.runner.run(argv, canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "stash-failed", message: combineGitFailure(run, "git stash push failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 恢复最新暂存（git stash pop）。 */
  async stashPop(path) {
    const canonical = await this.requireWorkspace(path);
    const run = await this.runner.run(["stash", "pop"], canonical);
    if (run.exitCode !== 0) {
      return { ok: false, output: run.stdout, error: { code: "stash-pop-failed", message: combineGitFailure(run, "git stash pop failed") } };
    }
    return { ok: true, output: run.stdout.trim() };
  }
  /** 用于图视图的提交 DAG（全部引用，按日期排序，有上限）。 */
  async graph(path) {
    const canonical = await this.requireWorkspace(path);
    const [repo, current, logRun, tipRun] = await Promise.all([
      this.repoName(canonical),
      this.currentBranch(canonical),
      this.runner.run(
        [
          "log",
          "--all",
          "--date-order",
          "--max-count=300",
          `--pretty=format:%H${FIELD}%P${FIELD}%an${FIELD}%ai${FIELD}%s${REC}`
        ],
        canonical
      ),
      this.runner.run(
        ["for-each-ref", `--format=%(refname:short)${FIELD}%(objectname)${REC}`, "refs/heads", "refs/remotes"],
        canonical
      )
    ]);
    const commits = [];
    const seen = /* @__PURE__ */ new Set();
    if (logRun.exitCode !== 0) {
      throw Object.assign(
        new Error(logRun.stderr.trim() || "not a git repository"),
        { gitError: { code: "not-a-repo", message: logRun.stderr.trim() || "not a git repository" } }
      );
    }
    for (const record of splitRecords(logRun.stdout)) {
      const [sha, parents, author, date, subject] = record.split(FIELD);
      if (!sha || seen.has(sha)) continue;
      seen.add(sha);
      commits.push({
        sha,
        parents: parents ? parents.split(" ") : [],
        author: sanitize(author ?? ""),
        date: sanitize(date ?? ""),
        subject: sanitize(subject ?? "").slice(0, 100)
      });
    }
    const tips = {};
    for (const record of splitRecords(tipRun.stdout)) {
      const [name, sha] = record.split(FIELD);
      if (name && sha) tips[name] = sha;
    }
    return { repo, current, commits, tips };
  }
  /** 获取提交详情与变动文件统计。 */
  async commitDetail(path, sha) {
    const canonical = await this.requireWorkspace(path);
    const commitSha = sha.trim();
    if (!/^[0-9a-fA-F]{4,40}$/.test(commitSha)) {
      throw Object.assign(new Error("invalid commit sha"), { gitError: { code: "invalid-sha", message: "\u975E\u6CD5\u63D0\u4EA4\u54C8\u5E0C" } });
    }
    const logRun = await this.runner.run(
      ["log", "-1", "--format=%H%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%P", commitSha],
      canonical
    );
    if (logRun.exitCode !== 0 || !logRun.stdout.trim()) {
      throw Object.assign(new Error("commit not found"), { gitError: { code: "not-found", message: "\u672A\u627E\u5230\u6307\u5B9A\u63D0\u4EA4" } });
    }
    const [fullSha, subject, body, authorName, authorEmail, date, parentsRaw] = logRun.stdout.trim().split("");
    const parents = (parentsRaw ?? "").split(" ").filter(Boolean);
    const parentRef = parents.length > 0 ? parents[0] : EMPTY_TREE_SHA;
    this.cacheSet(this.commitParentCache, `${canonical}\0${fullSha}`, parentRef);
    const [nameRun, numRun] = await Promise.all([
      this.runner.run(
        ["-c", "core.quotepath=false", "diff", "--name-status", "-M", parentRef, fullSha],
        canonical
      ),
      this.runner.run(
        ["-c", "core.quotepath=false", "diff", "--numstat", "-M", parentRef, fullSha],
        canonical
      )
    ]);
    const numstatMap = parseNumstat(numRun.stdout);
    const files = [];
    let totalAdded = 0;
    let totalDeleted = 0;
    for (const line of nameRun.stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split("	");
      if (parts.length < 2) continue;
      const statusRaw = parts[0] ?? "M";
      const status = statusRaw.slice(0, 1);
      let oldPath;
      let filePath;
      if (parts.length >= 3) {
        oldPath = parts[1];
        filePath = parts[2];
      } else {
        filePath = parts[1];
      }
      const num = numstatMap[filePath];
      const added = num?.insertions ?? 0;
      const deleted = num?.deletions ?? 0;
      totalAdded += added;
      totalDeleted += deleted;
      files.push({
        path: filePath,
        status,
        oldPath,
        added,
        deleted
      });
    }
    return {
      sha: fullSha,
      subject: subject ?? "",
      body: body ?? "",
      authorName: authorName ?? "",
      authorEmail: authorEmail ?? "",
      date: date ?? "",
      parents,
      files,
      totals: {
        added: totalAdded,
        deleted: totalDeleted,
        fileCount: files.length
      }
    };
  }
  /** 获取提交中单个文件的新旧完整内容（前端本地算 LCS，服务端不预生成 diff）。 */
  async commitFileDiff(path, sha, file, oldPath) {
    const canonical = await this.requireWorkspace(path);
    const commitSha = sha.trim();
    const filePath = file.trim();
    if (!/^[0-9a-fA-F]{4,40}$/.test(commitSha) || !filePath) {
      throw Object.assign(new Error("invalid params"), { gitError: { code: "invalid-params", message: "\u53C2\u6570\u975E\u6CD5" } });
    }
    const cacheKey = `${canonical}\0${commitSha}\0${filePath}\0${oldPath ?? ""}`;
    const cached = this.commitFileDiffCache.get(cacheKey);
    if (cached !== void 0) return cached;
    let parentRef = this.commitParentCache.get(`${canonical}\0${commitSha}`);
    if (parentRef === void 0) {
      const parentRun = await this.runner.run(["rev-list", "--parents", "-n", "1", commitSha], canonical);
      const parts = parentRun.stdout.trim().split(" ");
      parentRef = parts.length > 1 && parts[1] !== "" ? parts[1] : EMPTY_TREE_SHA;
      this.cacheSet(this.commitParentCache, `${canonical}\0${commitSha}`, parentRef);
    }
    const oldTarget = oldPath?.trim() || filePath;
    const [oldContentRun, newContentRun] = await Promise.all([
      this.runner.run(["show", `${parentRef}:${oldTarget}`], canonical),
      this.runner.run(["show", `${commitSha}:${filePath}`], canonical)
    ]);
    const oldText = oldContentRun.exitCode === 0 ? oldContentRun.stdout : "";
    const newText = newContentRun.exitCode === 0 ? newContentRun.stdout : "";
    const binary = oldText.includes("\0") || newText.includes("\0");
    const result = {
      path: filePath,
      oldPath: oldPath?.trim(),
      oldContent: binary ? "" : oldText,
      newContent: binary ? "" : newText,
      binary
    };
    this.cacheSet(this.commitFileDiffCache, cacheKey, result);
    return result;
  }
  /** 按层懒加载工作区目录条目（供左侧全量文件树使用，跳过 .git 目录）。 */
  async listDir(path, relDir = "") {
    const canonical = await this.requireWorkspace(path);
    const clean = relDir.trim().replace(/\\/gu, "/").replace(/^\/+|\/+$/gu, "");
    if (clean !== "" && !safeRelative(clean)) {
      throw Object.assign(new Error("invalid dir"), { gitError: { code: "bad-path", message: `\u975E\u6CD5\u76EE\u5F55\u8DEF\u5F84\uFF1A${relDir}` } });
    }
    const target = clean === "" ? canonical : resolvePath(canonical, clean);
    if (!inside(canonical, target)) {
      throw Object.assign(new Error("outside workspace"), { gitError: { code: "bad-path", message: `\u76EE\u5F55\u8D8A\u754C\uFF1A${relDir}` } });
    }
    let resolvedTarget;
    try {
      resolvedTarget = await realpath(target);
    } catch {
      return [];
    }
    if (!inside(canonical, resolvedTarget)) return [];
    const entries = await readdir(resolvedTarget, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const isDir = entry.isDirectory();
      const relPath = clean === "" ? entry.name : `${clean}/${entry.name}`;
      items.push({
        name: entry.name,
        path: relPath,
        kind: isDir ? "directory" : "file"
      });
    }
    items.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return items;
  }
};

// src/host/repo-store.ts
import { spawn as spawn2 } from "node:child_process";
import { copyFileSync, existsSync as existsSync2, mkdirSync, readFileSync as readFileSync2, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { readdir as readdir2, realpath as realpath2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { basename, dirname as dirname2, join as join2 } from "node:path";
var MIN_WIN_W = 360;
var MAX_WIN_W = 7680;
var MIN_WIN_H = 260;
var MAX_WIN_H = 4320;
function finiteInt(v, min, max) {
  if (typeof v !== "number" || !Number.isFinite(v)) return void 0;
  const n = Math.round(v);
  return n >= min && n <= max ? n : void 0;
}
function sanitizeWindowState(raw) {
  if (typeof raw !== "object" || raw === null) return void 0;
  const obj = raw;
  const width = finiteInt(obj.width, MIN_WIN_W, MAX_WIN_W);
  const height = finiteInt(obj.height, MIN_WIN_H, MAX_WIN_H);
  const x = finiteInt(obj.x, -4096, MAX_WIN_W);
  const y = finiteInt(obj.y, -2160, MAX_WIN_H);
  const maximized = obj.maximized === true;
  if (width !== void 0 && height !== void 0) {
    return {
      width,
      height,
      ...x !== void 0 && y !== void 0 ? { x, y } : {},
      ...maximized ? { maximized: true } : {}
    };
  }
  return void 0;
}
var SKIP_SCAN_DIRS = /* @__PURE__ */ new Set(["node_modules", ".git", "dist", "build", "target", ".next", ".turbo", "__pycache__", ".venv", "venv"]);
function sortEntries(entries) {
  const pinned = entries.filter((e) => e.pinned === true);
  const normal = entries.filter((e) => e.pinned !== true);
  return [...pinned, ...normal];
}
function resolveValidActiveRepo(entries, candidate) {
  if (candidate !== "" && entries.some((e) => e.path === candidate) && existsSync2(candidate)) {
    return candidate;
  }
  return entries.find((e) => existsSync2(e.path))?.path ?? "";
}
var RepoStore = class {
  stateFile;
  state;
  lastMtimeMs = -1;
  constructor(stateFile = process.env.GIT_PANEL_STATE_FILE || join2(homedir2(), ".git-panel", "state.json")) {
    this.stateFile = stateFile;
    this.state = this.load();
  }
  resolveStoredPath(input) {
    if (this.state.repoEntries.some((e) => e.path === input)) return input;
    try {
      return realpathSync.native(input);
    } catch {
      return input;
    }
  }
  parseStateFile(file) {
    try {
      if (!existsSync2(file)) return null;
      const text = readFileSync2(file, "utf8").replace(/^\uFEFF/, "");
      const raw = JSON.parse(text);
      const seen = /* @__PURE__ */ new Set();
      const entries = [];
      if (Array.isArray(raw.repoEntries)) {
        for (const item of raw.repoEntries) {
          if (item && typeof item.path === "string" && item.path.trim() !== "" && !seen.has(item.path)) {
            seen.add(item.path);
            entries.push({
              path: item.path,
              ...typeof item.alias === "string" && item.alias.trim() !== "" ? { alias: item.alias.trim() } : {},
              ...item.pinned === true ? { pinned: true } : {},
              ...typeof item.addedAt === "number" ? { addedAt: item.addedAt } : {}
            });
          }
        }
      } else if (Array.isArray(raw.repos)) {
        for (const p of raw.repos) {
          if (typeof p === "string" && p.trim() !== "" && !seen.has(p)) {
            seen.add(p);
            entries.push({ path: p, addedAt: Date.now() });
          }
        }
      }
      const orderedEntries = sortEntries(entries);
      const rawActiveRepo = typeof raw.activeRepo === "string" ? raw.activeRepo : "";
      const activeRepo = resolveValidActiveRepo(orderedEntries, rawActiveRepo);
      const aiModels = Array.isArray(raw.aiModels) ? raw.aiModels.filter((m) => typeof m === "object" && m !== null && typeof m.baseUrl === "string" && typeof m.model === "string") : [];
      const windowState = sanitizeWindowState(raw.windowState);
      return {
        repoEntries: orderedEntries,
        activeRepo,
        aiModels,
        ...windowState ? { windowState } : {}
      };
    } catch {
      return null;
    }
  }
  load() {
    const primary = this.parseStateFile(this.stateFile);
    if (primary) {
      try {
        this.lastMtimeMs = statSync(this.stateFile).mtimeMs;
      } catch {
        this.lastMtimeMs = -1;
      }
      return primary;
    }
    const backup = this.parseStateFile(`${this.stateFile}.bak`);
    if (backup) {
      this.lastMtimeMs = -1;
      return backup;
    }
    this.lastMtimeMs = -1;
    return { repoEntries: [], activeRepo: "", aiModels: [] };
  }
  /** 若磁盘上的 state.json 被外部或其它实例更新过，操作前先热同步，避免旧内存覆盖。 */
  syncIfNewer() {
    try {
      if (!existsSync2(this.stateFile)) return;
      const mtimeMs = statSync(this.stateFile).mtimeMs;
      if (mtimeMs !== this.lastMtimeMs) {
        this.state = this.load();
      }
    } catch {
    }
  }
  /** 确保 activeRepo 仍指向存活且在列中的仓库；若已被删除则回落到兜底项并落盘。 */
  reconcileActiveRepo(persistIfChanged = false) {
    const ordered = sortEntries(this.state.repoEntries);
    const next = resolveValidActiveRepo(ordered, this.state.activeRepo);
    if (next !== this.state.activeRepo) {
      this.state.activeRepo = next;
      if (persistIfChanged) this.save();
    }
  }
  save() {
    this.state.repoEntries = sortEntries(this.state.repoEntries);
    this.state.repos = this.state.repoEntries.map((e) => e.path);
    mkdirSync(dirname2(this.stateFile), { recursive: true });
    if (this.lastMtimeMs !== -1 && existsSync2(this.stateFile)) {
      try {
        copyFileSync(this.stateFile, `${this.stateFile}.bak`);
      } catch {
      }
    }
    const tmpFile = `${this.stateFile}.${process.pid}.tmp`;
    writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), { encoding: "utf8", mode: 384 });
    renameSync(tmpFile, this.stateFile);
    try {
      this.lastMtimeMs = statSync(this.stateFile).mtimeMs;
    } catch {
      this.lastMtimeMs = Date.now();
    }
  }
  async openRepo(inputPath, activate = true) {
    this.syncIfNewer();
    const trimmed = inputPath.trim().replace(/^["']+|["']+$/g, "");
    if (!trimmed) return { ok: false, code: "empty-path", error: "\u8DEF\u5F84\u4E0D\u80FD\u4E3A\u7A7A" };
    try {
      const canonical = await realpath2(trimmed);
      const info = await stat2(canonical);
      if (!info.isDirectory()) return { ok: false, code: "not-directory", error: "\u76EE\u6807\u8DEF\u5F84\u4E0D\u662F\u76EE\u5F55" };
      const existing = this.state.repoEntries.find((e) => e.path === canonical);
      if (!existing) {
        this.state.repoEntries.push({ path: canonical, addedAt: Date.now() });
      }
      if (activate || !this.state.activeRepo) {
        this.state.activeRepo = canonical;
      }
      this.save();
      return { ok: true, canonical };
    } catch {
      return { ok: false, code: "path-not-accessible", error: `\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u65E0\u6CD5\u8BBF\u95EE\uFF1A${trimmed}` };
    }
  }
  async batchAddRepos(paths) {
    const added = [];
    const failed = [];
    for (const raw of paths) {
      const res = await this.openRepo(raw, false);
      if (res.ok) added.push(res.canonical);
      else failed.push(raw);
    }
    if (!this.state.activeRepo && added.length > 0) {
      this.state.activeRepo = added[0];
      this.save();
    }
    return { added, failed };
  }
  selectRepo(canonical) {
    this.syncIfNewer();
    const key = this.resolveStoredPath(canonical);
    if (!this.state.repoEntries.some((e) => e.path === key)) return false;
    this.state.activeRepo = key;
    this.save();
    return true;
  }
  updateRepo(canonical, patch) {
    this.syncIfNewer();
    const key = this.resolveStoredPath(canonical);
    const entry = this.state.repoEntries.find((e) => e.path === key);
    if (!entry) return false;
    if (patch.alias !== void 0) {
      const clean = patch.alias.trim();
      if (clean === "") delete entry.alias;
      else entry.alias = clean;
    }
    if (patch.pinned !== void 0) {
      if (patch.pinned) entry.pinned = true;
      else delete entry.pinned;
    }
    this.save();
    return true;
  }
  removeRepo(canonical) {
    this.syncIfNewer();
    const key = this.resolveStoredPath(canonical);
    this.state.repoEntries = this.state.repoEntries.filter((e) => e.path !== key);
    if (this.state.activeRepo === key) {
      this.state.activeRepo = resolveValidActiveRepo(sortEntries(this.state.repoEntries), "");
    }
    this.save();
  }
  pruneMissingRepos() {
    this.syncIfNewer();
    const before = this.state.repoEntries.length;
    this.state.repoEntries = this.state.repoEntries.filter((e) => existsSync2(e.path));
    this.reconcileActiveRepo(false);
    const removed = before - this.state.repoEntries.length;
    if (removed > 0) this.save();
    return removed;
  }
  async scanGitRepos(rootDir, maxDepth = 3) {
    const trimmed = rootDir.trim().replace(/^["']+|["']+$/g, "");
    if (!trimmed) return { ok: false, code: "empty-scan-dir", error: "\u626B\u63CF\u76EE\u5F55\u4E0D\u80FD\u4E3A\u7A7A" };
    let root;
    try {
      root = await realpath2(trimmed);
      const st = await stat2(root);
      if (!st.isDirectory()) return { ok: false, code: "not-directory", error: "\u6240\u9009\u8DEF\u5F84\u4E0D\u662F\u76EE\u5F55" };
    } catch {
      return { ok: false, code: "path-not-accessible", error: `\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u65E0\u6CD5\u8BBF\u95EE\uFF1A${trimmed}` };
    }
    const existingSet = new Set(this.state.repoEntries.map((e) => e.path));
    const found = [];
    const visited = /* @__PURE__ */ new Set();
    const walk = async (dir, depth) => {
      if (visited.has(dir)) return;
      visited.add(dir);
      if (existsSync2(join2(dir, ".git"))) {
        found.push({
          path: dir,
          name: basename(dir) || dir,
          alreadyAdded: existingSet.has(dir)
        });
        return;
      }
      if (depth >= maxDepth) return;
      let entries;
      try {
        entries = await readdir2(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith(".") || SKIP_SCAN_DIRS.has(entry.name)) continue;
        await walk(join2(dir, entry.name), depth + 1);
      }
    };
    await walk(root, 0);
    found.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, root, repos: found };
  }
  async summarizeRepos(runner, targetPaths) {
    const paths = targetPaths && targetPaths.length > 0 ? targetPaths : this.state.repoEntries.map((e) => e.path);
    const out = {};
    for (const p of paths) {
      if (!existsSync2(p)) {
        out[p] = { path: p, exists: false, isGit: false, branch: "", changedCount: 0 };
        continue;
      }
      if (!existsSync2(join2(p, ".git"))) {
        const top = await runner.run(["rev-parse", "--is-inside-work-tree"], p);
        if (top.exitCode !== 0) {
          out[p] = { path: p, exists: true, isGit: false, branch: "", changedCount: 0 };
          continue;
        }
      }
      const [brRun, stRun] = await Promise.all([
        runner.run(["symbolic-ref", "--quiet", "--short", "HEAD"], p),
        runner.run(["status", "--porcelain", "--untracked-files=all"], p)
      ]);
      let branch = brRun.exitCode === 0 ? brRun.stdout.trim() : "";
      if (!branch) {
        const headRun = await runner.run(["rev-parse", "--short", "HEAD"], p);
        branch = headRun.exitCode === 0 ? `@${headRun.stdout.trim()}` : "";
      }
      const changedCount = stRun.exitCode === 0 ? stRun.stdout.split("\n").filter((l) => l.trim() !== "").length : 0;
      out[p] = { path: p, exists: true, isGit: true, branch, changedCount };
    }
    return out;
  }
  getSnapshot() {
    this.syncIfNewer();
    this.reconcileActiveRepo(true);
    const entries = sortEntries(this.state.repoEntries);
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
        hasApiKey: m.apiKey.trim() !== ""
      })),
      ...this.state.windowState ? { windowState: this.state.windowState } : {}
    };
  }
  /** 持久化窗口位置/尺寸/最大化标记；最大化时不覆写上次正常尺寸，无变化时跳过写盘。 */
  saveWindowState(incoming) {
    if (typeof incoming !== "object" || incoming === null) return false;
    this.syncIfNewer();
    const body = incoming;
    const prev = this.state.windowState;
    const next = body.maximized === true ? {
      width: prev?.width ?? 1360,
      height: prev?.height ?? 860,
      ...prev?.x !== void 0 && prev?.y !== void 0 ? { x: prev.x, y: prev.y } : {},
      maximized: true
    } : sanitizeWindowState(incoming);
    if (!next) return false;
    if (prev && prev.width === next.width && prev.height === next.height && prev.x === next.x && prev.y === next.y && Boolean(prev.maximized) === Boolean(next.maximized)) {
      return true;
    }
    this.state.windowState = next;
    this.save();
    return true;
  }
  getAiModels() {
    this.syncIfNewer();
    return this.state.aiModels;
  }
  saveAiModels(incoming) {
    this.syncIfNewer();
    const prevById = new Map(this.state.aiModels.map((m) => [m.id, m]));
    const next = [];
    for (const item of incoming) {
      const baseUrl = typeof item.baseUrl === "string" ? item.baseUrl.trim() : "";
      const model = typeof item.model === "string" ? item.model.trim() : "";
      if (!baseUrl || !model) continue;
      const id = typeof item.id === "string" && item.id.trim() !== "" ? item.id.trim() : `${Date.now()}-${next.length}`;
      const prev = prevById.get(id);
      const apiKey = typeof item.apiKey === "string" && item.apiKey.trim() !== "" ? item.apiKey.trim() : item.keepExistingKey && prev ? prev.apiKey : "";
      next.push({
        id,
        name: typeof item.name === "string" && item.name.trim() !== "" ? item.name.trim() : void 0,
        baseUrl,
        apiKey,
        model,
        reasoningEffort: typeof item.reasoningEffort === "string" && item.reasoningEffort.trim() !== "" ? item.reasoningEffort.trim() : void 0
      });
    }
    this.state.aiModels = next;
    this.save();
  }
  createWorkspaceGate() {
    return async (path) => {
      this.syncIfNewer();
      let canonical;
      try {
        canonical = await realpath2(path);
      } catch {
        return { ok: false, error: { code: "workspace-unknown", message: "path does not resolve on disk" } };
      }
      if (this.state.repoEntries.some((e) => e.path === canonical)) {
        return { ok: true, canonical };
      }
      return { ok: false, error: { code: "workspace-unknown", message: "path is not an opened repository" } };
    };
  }
};
var WIN_FOLDER_PICKER_CS = `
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
    // \u65E0\u63A7\u5236\u53F0\u9690\u85CF\u8FDB\u7A0B\u62C9\u8D77\u7684\u5BF9\u8BDD\u6846\u9700\u663E\u5F0F SW_SHOW \u4E00\u6B21\u5E76\u7F6E\u524D\uFF0C\u53D1\u73B0\u540E\u7ACB\u5373\u505C\u8868\u907F\u514D\u62A2\u7126\u70B9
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
`;
var WIN_FOLDER_PICKER_B64 = Buffer.from(
  `$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
${WIN_FOLDER_PICKER_CS}
'@ -Language CSharp
$picked = [GitPanelFolderPicker]::Pick($env:GIT_PANEL_PICK_TITLE, $env:GIT_PANEL_PICK_DIR)
if ($picked) { [Console]::Out.Write($picked) }`,
  "utf16le"
).toString("base64");
var activePicker = null;
function cleanupDialogs() {
  if (!activePicker) return;
  try {
    activePicker.child.kill();
  } catch {
  }
  activePicker = null;
}
var WIN_RESCUE_CS = `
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
`;
var WIN_RESCUE_B64 = Buffer.from(
  `$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
${WIN_RESCUE_CS}
'@ -Language CSharp
[GitPanelWinRescue]::Move($env:GIT_PANEL_RESCUE_TITLE, [int]$env:GIT_PANEL_RESCUE_X, [int]$env:GIT_PANEL_RESCUE_Y, [int]$env:GIT_PANEL_MATCH_X, [int]$env:GIT_PANEL_MATCH_Y)`,
  "utf16le"
).toString("base64");
function rescueOffscreenWindow(x = 80, y = 60, matchX = 0, matchY = 0, titleSub = "Git Panel") {
  if (process.platform !== "win32") return Promise.resolve(false);
  return new Promise((resolve2) => {
    const child = spawn2("powershell.exe", ["-NoProfile", "-EncodedCommand", WIN_RESCUE_B64], {
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        GIT_PANEL_RESCUE_TITLE: titleSub,
        GIT_PANEL_RESCUE_X: String(Math.round(x)),
        GIT_PANEL_RESCUE_Y: String(Math.round(y)),
        GIT_PANEL_MATCH_X: String(Math.round(matchX)),
        GIT_PANEL_MATCH_Y: String(Math.round(matchY))
      }
    });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
      }
      resolve2(false);
    }, 5e3);
    child.on("error", () => {
      clearTimeout(timer);
      resolve2(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve2(code === 0);
    });
  });
}
function pickDirectoryDialog(initialDir, title = "\u9009\u62E9 Git \u4ED3\u5E93\u76EE\u5F55") {
  if (process.platform !== "win32") {
    return Promise.resolve({ cancelled: true, errorCode: "picker-unsupported", error: "\u5F53\u524D\u7CFB\u7EDF\u6682\u4E0D\u652F\u6301\u539F\u751F\u5F39\u7A97\uFF0C\u8BF7\u76F4\u63A5\u8F93\u5165\u8DEF\u5F84" });
  }
  if (activePicker) {
    return activePicker.promise;
  }
  let childRef;
  const promise = new Promise((resolve2) => {
    const child = spawn2("powershell.exe", ["-NoProfile", "-Sta", "-EncodedCommand", WIN_FOLDER_PICKER_B64], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_PANEL_PICK_TITLE: title,
        GIT_PANEL_PICK_DIR: initialDir ?? ""
      }
    });
    childRef = child;
    let out = "";
    let err = "";
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activePicker?.child === child) activePicker = null;
      resolve2(res);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
      }
      finish({ cancelled: true, errorCode: "picker-timeout", error: "\u9009\u62E9\u6587\u4EF6\u5939\u8D85\u65F6\uFF0C\u8BF7\u91CD\u8BD5\u6216\u76F4\u63A5\u8F93\u5165\u8DEF\u5F84" });
    }, 10 * 6e4);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (c) => {
      out += c;
    });
    child.stderr?.on("data", (c) => {
      err += c;
    });
    child.on("error", (e) => finish({ cancelled: true, error: e.message }));
    child.on("close", () => {
      const selected = out.trim();
      if (selected) finish({ cancelled: false, path: selected });
      else finish({ cancelled: true, ...err.trim() ? { error: err.trim() } : {} });
    });
  });
  activePicker = { child: childRef, promise };
  return promise;
}

// src/host/commit-message.ts
var DIFF_CAP_CHARS = 24e3;
var MESSAGE_CAP_CHARS = 2e3;
var TIMEOUT_MS = 6e4;
var REASON_CAP_CHARS = 160;
var COMMON_RULES = [
  "Describe what the change actually does, not that files were edited. Never invent work that the diff does not show.",
  "Return ONLY the commit message as plain text: no quotes, no Markdown code fences, no explanation, no trailing commentary.",
  "Use a single line unless the change genuinely needs a body; if it does, separate the subject from the body with one blank line."
];
function buildCommitPrompts(lang, subjects, diff) {
  if (lang === "en") {
    const system2 = [
      "You write one git commit message for a staged change set.",
      "Write the commit subject description and any body strictly in concise English.",
      "Follow Conventional Commits prefixes (e.g. feat/fix/refactor/docs/chore/style/perf/test/build) and match only the prefix convention and granularity of the recent commit subjects you are given; always output in English even if recent commits are in another language.",
      ...COMMON_RULES
    ].join("\n");
    const historyBlock2 = subjects.length > 0 ? `Recent commit subjects in this repository (match prefix style and granularity; output strictly in English):
${subjects.map((subject) => `- ${subject}`).join("\n")}` : "This repository has no earlier commits to imitate.";
    return {
      system: system2,
      user: [historyBlock2, "", "Staged changes (git diff --cached):", diff].join("\n")
    };
  }
  const system = [
    "You write one git commit message for a staged change set.",
    "Write the commit subject description and any body strictly in Simplified Chinese (\u7B80\u4F53\u4E2D\u6587).",
    "Keep Conventional Commits type/scope prefixes (e.g. feat/fix/refactor/docs/chore/style/perf/test/build) and technical identifiers or file paths in English as standard: `<type>(<scope>): <\u7B80\u4F53\u4E2D\u6587\u63CF\u8FF0>` or `<type>: <\u7B80\u4F53\u4E2D\u6587\u63CF\u8FF0>`.",
    "Match only the prefix convention and granularity of the recent commit subjects you are given; DO NOT imitate their language if they are in English\u2014always write the description in Simplified Chinese.",
    ...COMMON_RULES
  ].join("\n");
  const historyBlock = subjects.length > 0 ? `\u6700\u8FD1\u63D0\u4EA4\u53C2\u8003\uFF08\u4EC5\u53C2\u7167\u7C7B\u578B\u524D\u7F00\u4E0E\u7C92\u5EA6\uFF0C\u7981\u6B62\u6A21\u4EFF\u82F1\u6587\uFF0C\u63CF\u8FF0\u5FC5\u987B\u4F7F\u7528\u7B80\u4F53\u4E2D\u6587\uFF09\uFF1A
${subjects.map((subject) => `- ${subject}`).join("\n")}` : "\u5F53\u524D\u4ED3\u5E93\u5C1A\u65E0\u5386\u53F2\u63D0\u4EA4\u8BB0\u5F55\u3002";
  return {
    system,
    user: [
      historyBlock,
      "",
      "Output language requirement: Simplified Chinese (\u7B80\u4F53\u4E2D\u6587), e.g. `feat(ui): \u4F18\u5316\u63D0\u4EA4\u5217\u8868\u5BBD\u5EA6\u62D6\u62FD`.",
      "",
      "\u5DF2\u6682\u5B58\u53D8\u66F4\uFF08git diff --cached\uFF09\uFF1A",
      diff
    ].join("\n")
  };
}
function cleanMessage(raw) {
  let text = raw.trim();
  const fence = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text);
  if (fence !== null) text = fence[1].trim();
  text = text.replace(/^["'“”‘’`]+/u, "").replace(/["'“”‘’`]+$/u, "");
  return text.slice(0, MESSAGE_CAP_CHARS).trim();
}
function isEffortRejection(message) {
  return /reasoning effort|reasoning_effort|thinking level/i.test(message) && /not support|unsupported|invalid/i.test(message);
}
function summarizeFailure(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return "unknown error";
  const walk = (input, depth) => {
    if (depth > 6) return input;
    let current = input.trim();
    const prefix = current.match(/^(?:https?:\/\/\S+\s*)?(?:[A-Za-z ]*?\b\d{3}\b[:：]\s*)/);
    if (prefix !== null && prefix[0].length < current.length) {
      current = current.slice(prefix[0].length).trim();
    }
    if (current.startsWith("{") || current.startsWith("[")) {
      try {
        const parsed = JSON.parse(current);
        const display = parsed["displayMsg"];
        const ext = parsed["extError"];
        const nested = parsed["error"];
        const candidate = display?.["en"] ?? display?.["zh"] ?? parsed["msg"] ?? parsed["message"] ?? nested?.["message"] ?? ext?.["message"];
        if (typeof candidate === "string" && candidate.trim() !== "") {
          return walk(candidate, depth + 1);
        }
        return current;
      } catch {
      }
    }
    const brace = current.indexOf("{");
    if (brace > 0) {
      return walk(current.slice(brace), depth + 1);
    }
    return current;
  };
  const summary = walk(text, 0).replace(/\s+/g, " ").trim();
  if (summary === "") return "unknown error";
  return summary.length > REASON_CAP_CHARS ? `${summary.slice(0, REASON_CAP_CHARS)}\u2026` : summary;
}
function resolveChatEndpoint(baseUrl) {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}
async function callOpenAiCompat(candidate, effort, systemPrompt, userPrompt, signal) {
  const endpoint = resolveChatEndpoint(candidate.baseUrl);
  const timeoutSignal = AbortSignal.timeout(TIMEOUT_MS);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const headers = { "content-type": "application/json" };
  if (candidate.apiKey.trim() !== "") {
    headers.authorization = `Bearer ${candidate.apiKey.trim()}`;
  }
  const body = {
    model: candidate.model,
    temperature: 0.2,
    stream: false,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ]
  };
  if (effort !== void 0 && effort !== "") {
    body.reasoning_effort = effort;
  }
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: combinedSignal
    });
    const rawText = await res.text();
    if (!res.ok) {
      return { text: "", failure: `http ${res.status}: ${rawText || res.statusText}` };
    }
    const json2 = JSON.parse(rawText);
    if (json2.error?.message) {
      return { text: "", failure: String(json2.error.message) };
    }
    const content = json2.choices?.[0]?.message?.content;
    return { text: typeof content === "string" ? content : "", failure: null };
  } catch (error) {
    return { text: "", failure: error instanceof Error ? error.message : String(error) };
  }
}
async function testAiModel(candidate) {
  const res = await callOpenAiCompat(candidate, candidate.reasoningEffort, "Reply concisely.", "Reply with OK only.");
  if (res.failure !== null) return { ok: false, message: summarizeFailure(res.failure) };
  return { ok: true, message: cleanMessage(res.text) || "OK" };
}
async function generateCommitMessage(models, service, root, onEvent, signal, lang = "zh") {
  const emit = async (event) => {
    if (onEvent === void 0) return;
    try {
      await onEvent(event);
    } catch {
    }
  };
  if (models.length === 0) {
    const error2 = { code: "no-model", message: "\u5C1A\u672A\u914D\u7F6E AI \u6A21\u578B\uFF0C\u8BF7\u5148\u70B9\u51FB\u9876\u90E8\u300CAI \u6A21\u578B\u300D\u5B8C\u6210\u914D\u7F6E\u3002" };
    await emit({ type: "result", ok: false, error: error2 });
    return { ok: false, error: error2 };
  }
  const staged = await service.stagedContext(root);
  if (!staged.ok) {
    await emit({ type: "result", ok: false, error: staged.error });
    return { ok: false, error: staged.error };
  }
  if (staged.diff.trim() === "") {
    const error2 = { code: "empty-stage", message: "nothing is staged" };
    await emit({ type: "result", ok: false, error: error2 });
    return { ok: false, error: error2 };
  }
  const diff = staged.diff.length > DIFF_CAP_CHARS ? `${staged.diff.slice(0, DIFF_CAP_CHARS)}
... (diff truncated)` : staged.diff;
  const { system, user: input } = buildCommitPrompts(lang, staged.subjects, diff);
  const attempts = [];
  for (let i = 0; i < models.length; i += 1) {
    if (signal?.aborted) break;
    const candidate = models[i];
    const next = i + 1 < models.length ? models[i + 1] : void 0;
    const providerLabel = candidate.name || new URL(resolveChatEndpoint(candidate.baseUrl)).host;
    await emit({
      type: "attempt",
      index: i + 1,
      total: models.length,
      provider: providerLabel,
      model: candidate.model,
      ...candidate.reasoningEffort ? { reasoningEffort: candidate.reasoningEffort } : {}
    });
    let { text, failure } = await callOpenAiCompat(candidate, candidate.reasoningEffort, system, input, signal);
    if (failure !== null && candidate.reasoningEffort && isEffortRejection(failure)) {
      await emit({
        type: "effort-retry",
        index: i + 1,
        provider: providerLabel,
        model: candidate.model,
        droppedEffort: candidate.reasoningEffort
      });
      const retry = await callOpenAiCompat(candidate, void 0, system, input, signal);
      if (retry.failure === null) {
        text = retry.text;
        failure = null;
      } else {
        failure = retry.failure;
      }
    }
    if (failure !== null) {
      const reason2 = summarizeFailure(failure);
      attempts.push(`${providerLabel}/${candidate.model}: ${reason2}`);
      await emit({
        type: "fallback",
        index: i + 1,
        total: models.length,
        provider: providerLabel,
        model: candidate.model,
        reason: reason2,
        detail: failure,
        ...next ? { nextProvider: next.name || next.baseUrl, nextModel: next.model } : {}
      });
      continue;
    }
    const message = cleanMessage(text);
    if (message !== "") {
      await emit({ type: "result", ok: true, message });
      return { ok: true, message };
    }
    const reason = "the model returned an empty message";
    attempts.push(`${providerLabel}/${candidate.model}: ${reason}`);
    await emit({
      type: "fallback",
      index: i + 1,
      total: models.length,
      provider: providerLabel,
      model: candidate.model,
      reason,
      ...next ? { nextProvider: next.name || next.baseUrl, nextModel: next.model } : {}
    });
  }
  const error = {
    code: "generate-failed",
    message: attempts.length === 0 ? "all fallback models failed" : `\u6240\u6709\u6258\u5E95\u6A21\u578B\u5747\u5931\u8D25\uFF08\u5171 ${attempts.length} \u4E2A\uFF0C\u8BE6\u89C1\u4E0A\u65B9\u9010\u6761\u8BB0\u5F55\uFF09`
  };
  await emit({ type: "result", ok: false, error });
  return { ok: false, error };
}

// src/host/routes.ts
var BODY_CAP_BYTES = 1 << 20;
async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const part = chunk;
    total += part.length;
    if (total > BODY_CAP_BYTES) {
      req.destroy();
      return null;
    }
    chunks.push(part);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function json(res, envelope, status = 200) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(envelope));
}
function ndjsonStream(res) {
  res.writeHead(200, {
    "content-type": "application/x-ndjson; charset=utf-8",
    "cache-control": "no-store",
    "x-accel-buffering": "no"
  });
  let closed = false;
  return {
    write(event) {
      if (closed) return;
      try {
        res.write(`${JSON.stringify(event)}
`);
      } catch {
        closed = true;
      }
    },
    end() {
      if (closed) return;
      closed = true;
      try {
        res.end();
      } catch {
      }
    },
    isClosed: () => closed || res.writableEnded === true || res.destroyed === true
  };
}
function field(payload, key) {
  if (typeof payload !== "object" || payload === null) return null;
  const value = payload[key];
  return typeof value === "string" && value !== "" ? value : null;
}
var BAD_REQUEST = { code: "internal", message: "malformed request" };
function createApiHandler(service, store, control) {
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    if (!path.startsWith("/git-panel/") && !path.startsWith("/api/")) {
      return false;
    }
    if (path === "/api/repos/state" && req.method === "GET") {
      json(res, { ok: true, value: store.getSnapshot() });
      return true;
    }
    if (req.method !== "POST") {
      json(res, { ok: false, error: { code: "internal", message: "method not allowed" } }, 405);
      return true;
    }
    const payload = await readJsonBody(req);
    if (path.startsWith("/api/")) {
      try {
        switch (path) {
          case "/api/repos/state": {
            json(res, { ok: true, value: store.getSnapshot() });
            return true;
          }
          case "/api/repos/open": {
            const inputPath = field(payload, "path");
            if (inputPath === null) {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            const opened = await store.openRepo(inputPath);
            if (!opened.ok) {
              json(res, { ok: false, error: { code: opened.code, message: opened.error } });
              return true;
            }
            json(res, { ok: true, value: store.getSnapshot() });
            return true;
          }
          case "/api/repos/select": {
            const inputPath = field(payload, "path");
            if (inputPath === null) {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            if (!store.selectRepo(inputPath)) {
              const opened = await store.openRepo(inputPath);
              if (!opened.ok) {
                json(res, { ok: false, error: { code: opened.code, message: opened.error } });
                return true;
              }
            }
            json(res, { ok: true, value: store.getSnapshot() });
            return true;
          }
          case "/api/repos/remove": {
            const inputPath = field(payload, "path");
            if (inputPath === null) {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            store.removeRepo(inputPath);
            json(res, { ok: true, value: store.getSnapshot() });
            return true;
          }
          case "/api/repos/pick": {
            const initialDir = field(payload, "initialDir") ?? store.getSnapshot().activeRepo;
            const title = field(payload, "title") ?? void 0;
            const picked = await pickDirectoryDialog(initialDir, title);
            if (picked.cancelled) {
              json(res, { ok: true, value: { cancelled: true, snapshot: store.getSnapshot(), error: picked.error, ...picked.errorCode ? { errorCode: picked.errorCode } : {} } });
              return true;
            }
            const opened = await store.openRepo(picked.path);
            if (!opened.ok) {
              json(res, { ok: false, error: { code: opened.code, message: opened.error } });
              return true;
            }
            json(res, { ok: true, value: { cancelled: false, path: opened.canonical, snapshot: store.getSnapshot() } });
            return true;
          }
          case "/api/repos/scan": {
            const dirInput = field(payload, "dir");
            const title = field(payload, "title") ?? "\u9009\u62E9\u8981\u626B\u63CF Git \u4ED3\u5E93\u7684\u7236\u76EE\u5F55";
            let targetDir = dirInput;
            if (targetDir === null) {
              const picked = await pickDirectoryDialog(store.getSnapshot().activeRepo, title);
              if (picked.cancelled) {
                json(res, { ok: true, value: { cancelled: true, root: "", repos: [], error: picked.error, ...picked.errorCode ? { errorCode: picked.errorCode } : {} } });
                return true;
              }
              targetDir = picked.path;
            }
            const rawDepth = Number(payload?.maxDepth);
            const maxDepth = Number.isInteger(rawDepth) && rawDepth >= 1 && rawDepth <= 5 ? rawDepth : 3;
            const scanned = await store.scanGitRepos(targetDir, maxDepth);
            if (!scanned.ok) {
              json(res, { ok: false, error: { code: scanned.code, message: scanned.error } });
              return true;
            }
            json(res, { ok: true, value: { cancelled: false, root: scanned.root, repos: scanned.repos } });
            return true;
          }
          case "/api/repos/batch-add": {
            const rawPaths = payload?.paths;
            if (!Array.isArray(rawPaths)) {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            const cleanPaths = rawPaths.filter((p) => typeof p === "string" && p.trim() !== "");
            const outcome = await store.batchAddRepos(cleanPaths);
            json(res, { ok: true, value: { ...outcome, snapshot: store.getSnapshot() } });
            return true;
          }
          case "/api/repos/update": {
            const inputPath = field(payload, "path");
            if (inputPath === null) {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            const body = payload;
            const patch = {};
            if (typeof body.alias === "string") patch.alias = body.alias;
            if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
            store.updateRepo(inputPath, patch);
            json(res, { ok: true, value: store.getSnapshot() });
            return true;
          }
          case "/api/repos/prune": {
            const removed = store.pruneMissingRepos();
            json(res, { ok: true, value: { removed, snapshot: store.getSnapshot() } });
            return true;
          }
          case "/api/repos/summary": {
            const rawPaths = payload?.paths;
            const paths = Array.isArray(rawPaths) ? rawPaths.filter((p) => typeof p === "string" && p.trim() !== "") : void 0;
            const summaries = await store.summarizeRepos(service.runner, paths);
            json(res, { ok: true, value: summaries });
            return true;
          }
          case "/api/window/state": {
            store.saveWindowState(payload);
            json(res, { ok: true, value: store.getSnapshot().windowState ?? null });
            return true;
          }
          case "/api/window/rescue": {
            const body = typeof payload === "object" && payload !== null ? payload : {};
            const x = typeof body.x === "number" && Number.isFinite(body.x) ? Math.round(body.x) : 80;
            const y = typeof body.y === "number" && Number.isFinite(body.y) ? Math.round(body.y) : 60;
            const matchX = typeof body.curX === "number" && Number.isFinite(body.curX) ? Math.round(body.curX) : 0;
            const matchY = typeof body.curY === "number" && Number.isFinite(body.curY) ? Math.round(body.curY) : 0;
            const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : "Git Panel";
            const moved = await rescueOffscreenWindow(x, y, matchX, matchY, title);
            if (moved && typeof body.width === "number" && typeof body.height === "number") {
              store.saveWindowState({ x, y, width: body.width, height: body.height, maximized: false });
            }
            json(res, { ok: true, value: { moved, windowState: store.getSnapshot().windowState ?? null } });
            return true;
          }
          case "/api/server/restart": {
            if (!control?.restart) {
              json(res, { ok: false, error: { code: "unsupported", message: "restart unavailable" } }, 501);
              return true;
            }
            res.once("finish", () => {
              setTimeout(() => control.restart?.(), 20);
            });
            json(res, { ok: true, value: { restarting: true } });
            return true;
          }
          case "/api/server/shutdown": {
            if (!control?.shutdown) {
              json(res, { ok: false, error: { code: "unsupported", message: "shutdown unavailable" } }, 501);
              return true;
            }
            res.once("finish", () => {
              setTimeout(() => control.shutdown?.(), 20);
            });
            json(res, { ok: true, value: { stopping: true } });
            return true;
          }
          case "/api/ai/save": {
            const models = payload?.models;
            if (!Array.isArray(models)) {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            store.saveAiModels(models);
            json(res, { ok: true, value: store.getSnapshot() });
            return true;
          }
          case "/api/ai/test": {
            const body = payload;
            if (!body || typeof body.baseUrl !== "string" || typeof body.model !== "string") {
              json(res, { ok: false, error: BAD_REQUEST }, 400);
              return true;
            }
            const saved = body.id ? store.getAiModels().find((m) => m.id === body.id) : void 0;
            const apiKey = typeof body.apiKey === "string" && body.apiKey.trim() !== "" ? body.apiKey.trim() : body.keepExistingKey && saved ? saved.apiKey : "";
            const result = await testAiModel({
              id: body.id ?? "test",
              name: body.name,
              baseUrl: body.baseUrl,
              apiKey,
              model: body.model,
              reasoningEffort: body.reasoningEffort
            });
            json(res, result.ok ? { ok: true, value: result } : { ok: false, error: { code: "ai-test-failed", message: result.message } });
            return true;
          }
          default:
            json(res, { ok: false, error: { code: "internal", message: `unknown route ${path}` } }, 404);
            return true;
        }
      } catch (error) {
        json(res, { ok: false, error: { code: "internal", message: error instanceof Error ? error.message : String(error) } });
        return true;
      }
    }
    const root = field(payload, "path");
    if (root === null) {
      json(res, { ok: false, error: BAD_REQUEST }, 400);
      return true;
    }
    try {
      switch (path) {
        case "/git-panel/current": {
          const value = await service.current(root);
          json(res, { ok: true, value });
          return true;
        }
        case "/git-panel/branches": {
          const value = await service.branches(root);
          json(res, { ok: true, value });
          return true;
        }
        case "/git-panel/graph": {
          const value = await service.graph(root);
          json(res, { ok: true, value });
          return true;
        }
        case "/git-panel/tree": {
          const dir = typeof payload?.dir === "string" ? payload.dir : "";
          const value = await service.listDir(root, dir);
          json(res, { ok: true, value });
          return true;
        }
        case "/git-panel/switch": {
          const branch = field(payload, "branch");
          if (branch === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.switchBranch(root, branch);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/pull": {
          const value = await service.pull(root);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/fetch": {
          const value = await service.fetchAll(root);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/rename": {
          const branch = field(payload, "branch");
          const newName = field(payload, "newName");
          if (branch === null || newName === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.renameBranch(root, branch, newName);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/delete": {
          const branch = field(payload, "branch");
          if (branch === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.deleteBranch(root, branch);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/delete-remote": {
          const branch = field(payload, "branch");
          if (branch === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.deleteRemoteBranch(root, branch);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/merge": {
          const branch = field(payload, "branch");
          if (branch === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.mergeBranch(root, branch);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/status": {
          const value = await service.status(root);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/commit": {
          const message = field(payload, "message");
          if (message === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.commit(root, message);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/generate-commit-message": {
          const lang = field(payload, "lang") === "en" ? "en" : "zh";
          const stream = ndjsonStream(res);
          const abort = new AbortController();
          req.on("close", () => abort.abort());
          try {
            const value = await generateCommitMessage(store.getAiModels(), service, root, (event) => {
              if (!stream.isClosed()) stream.write(event);
            }, abort.signal, lang);
            if (!stream.isClosed()) {
              stream.write(value.ok ? { type: "done", value: { message: value.message } } : { type: "done", error: value.error });
            }
          } finally {
            stream.end();
          }
          return true;
        }
        case "/git-panel/push": {
          const remote = field(payload, "remote");
          const setUpstream = payload?.setUpstream === true;
          const value = await service.push(root, remote ?? void 0, setUpstream);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/sync": {
          const value = await service.sync(root);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/stash-list": {
          const value = await service.stashList(root);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/stash-summary": {
          const value = await service.stashSummary(root);
          json(res, value.ok ? { ok: true, value: { entries: value.entries, files: value.files } } : { ok: false, error: value.error });
          return true;
        }
        case "/git-panel/stash-push": {
          const message = field(payload, "message");
          const value = await service.stashPush(root, message ?? void 0);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/stash-pop": {
          const value = await service.stashPop(root);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/diff": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const rawScope = payload?.scope;
          const scope = rawScope === "staged" || rawScope === "unstaged" ? rawScope : "worktree";
          const value = await service.diffFile(root, file, scope);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/diff-stat": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const rawScope = payload?.scope;
          const scope = rawScope === "staged" || rawScope === "unstaged" ? rawScope : "worktree";
          const value = await service.diffStatOf(root, file, scope);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/show-head": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.showHead(root, file);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/show-index": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.showIndex(root, file);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/save-file": {
          const file = field(payload, "file");
          const content = typeof payload?.content === "string" ? payload.content : null;
          if (file === null || content === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.saveFile(root, file, content);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/read-file": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.readFile(root, file);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/cancel": {
          service.runner?.cancel?.();
          json(res, { ok: true, value: { cancelled: true } });
          return true;
        }
        case "/git-panel/set-credential": {
          const host = field(payload, "host");
          const username = field(payload, "username");
          const password = field(payload, "password");
          if (!host || !username || !password) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          try {
            const { homedir: homedir4 } = await import("node:os");
            const { join: join4 } = await import("node:path");
            const { readFileSync: readFileSync4, writeFileSync: writeFileSync3, existsSync: existsSync4 } = await import("node:fs");
            const credPath = join4(homedir4(), ".git-credentials");
            const encodedUser = encodeURIComponent(username);
            const encodedPass = encodeURIComponent(password);
            const currentContent = existsSync4(credPath) ? readFileSync4(credPath, "utf8") : "";
            const lines = currentContent.split("\n").filter((l) => l.includes(`@${host}`) === false);
            lines.push(`https://${encodedUser}:${encodedPass}@${host}`);
            writeFileSync3(credPath, lines.join("\n").trim() + "\n", { encoding: "utf8", mode: 384 });
            await service.runner.run(["config", "--global", `credential.https://${host}.provider`, "generic"], root);
            await service.runner.run(["config", "--global", `credential.https://${host}.modalPrompt`, "false"], root);
            await service.runner.run(["config", "--global", "--replace-all", `credential.https://${host}.helper`, "store"], root);
            json(res, { ok: true, value: "\u51ED\u636E\u5DF2\u5B89\u5168\u7ED1\u5B9A\u81F3\u5F53\u524D\u4ED3\u5E93\uFF01" });
          } catch (e) {
            json(res, { ok: false, error: { code: "credential-failed", message: e instanceof Error ? e.message : "\u4FDD\u5B58\u51ED\u636E\u5931\u8D25" } });
          }
          return true;
        }
        case "/git-panel/file-status": {
          const value = await service.fileStatus(root);
          json(res, value.ok ? { ok: true, value: value.value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/stage": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.stageFile(root, file);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/unstage": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.unstageFile(root, file);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/discard": {
          const file = field(payload, "file");
          const untracked = payload.untracked === true;
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.discardFile(root, file, untracked);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/open-path": {
          const file = field(payload, "file");
          if (file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const reveal = payload.reveal === true;
          const value = await service.openPath(root, file, reveal);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/cherry-pick": {
          const sha = field(payload, "sha");
          if (sha === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.cherryPick(root, sha);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/revert": {
          const sha = field(payload, "sha");
          if (sha === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.revertCommit(root, sha);
          json(res, value.ok ? { ok: true, value } : { ok: false, error: value.error ?? BAD_REQUEST });
          return true;
        }
        case "/git-panel/commit-detail": {
          const sha = field(payload, "sha");
          if (sha === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.commitDetail(root, sha);
          json(res, { ok: true, value });
          return true;
        }
        case "/git-panel/commit-file-diff": {
          const sha = field(payload, "sha");
          const file = field(payload, "file");
          const oldPath = typeof payload.oldPath === "string" ? payload.oldPath : void 0;
          if (sha === null || file === null) {
            json(res, { ok: false, error: BAD_REQUEST }, 400);
            return true;
          }
          const value = await service.commitFileDiff(root, sha, file, oldPath);
          json(res, { ok: true, value });
          return true;
        }
        default:
          json(res, { ok: false, error: { code: "internal", message: `unknown route ${path}` } }, 404);
          return true;
      }
    } catch (error) {
      const gitError = error.gitError ?? { code: "internal", message: String(error instanceof Error ? error.message : error) };
      if (res.headersSent) {
        try {
          res.end();
        } catch {
        }
        return true;
      }
      json(res, { ok: false, error: gitError });
      return true;
    }
  };
}

// src/host/cli.ts
function getLockFilePath() {
  return process.env.GIT_PANEL_LOCK_FILE || join3(homedir3(), ".git-panel", "running.json");
}
function parseArgs(argv) {
  let targetPath;
  let port = 0;
  let openMode = "app";
  let writeLock = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-open") {
      openMode = "none";
    } else if (arg === "--browser") {
      openMode = "browser";
    } else if (arg === "--lock") {
      writeLock = true;
    } else if (arg === "--port" && i + 1 < argv.length) {
      const parsed = Number(argv[++i]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) port = parsed;
    } else if (arg.startsWith("--port=")) {
      const parsed = Number(arg.slice("--port=".length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) port = parsed;
    } else if (!arg.startsWith("-")) {
      targetPath = resolve(arg);
    }
  }
  return { targetPath, port, openMode, writeLock };
}
var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8"
};
function findEdgeOrChrome() {
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
    ];
    for (const p of candidates) {
      if (existsSync3(p)) return p;
    }
  }
  return null;
}
function seedEdgePlacement(profileDir, win) {
  try {
    const defDir = join3(profileDir, "Default");
    mkdirSync2(defDir, { recursive: true });
    const prefFile = join3(defDir, "Preferences");
    let prefs = {};
    if (existsSync3(prefFile)) {
      try {
        prefs = JSON.parse(readFileSync3(prefFile, "utf8"));
      } catch {
        prefs = {};
      }
    }
    const left = typeof win.x === "number" ? Math.round(win.x) : 120;
    const top = typeof win.y === "number" ? Math.round(win.y) : 80;
    const width = win.width >= 360 && win.width <= 7680 ? Math.round(win.width) : 1360;
    const height = win.height >= 260 && win.height <= 4320 ? Math.round(win.height) : 860;
    const browserObj = typeof prefs.browser === "object" && prefs.browser !== null ? { ...prefs.browser } : {};
    browserObj.window_placement = {
      left,
      top,
      right: left + width,
      bottom: top + height,
      maximized: win.maximized === true
    };
    prefs.browser = browserObj;
    writeFileSync2(prefFile, JSON.stringify(prefs), "utf8");
  } catch {
  }
}
function launchUi(url, mode, windowState) {
  if (mode === "app") {
    const browser = findEdgeOrChrome();
    if (browser) {
      const profileDir = process.env.GIT_PANEL_EDGE_PROFILE || join3(homedir3(), ".git-panel", "edge-profile");
      try {
        mkdirSync2(profileDir, { recursive: true });
      } catch {
      }
      const launchArgs = [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        "--no-first-run",
        "--no-default-browser-check"
      ];
      if (windowState?.maximized) {
        seedEdgePlacement(profileDir, windowState);
        launchArgs.push("--start-maximized");
      } else {
        const w = windowState && windowState.width >= 360 && windowState.width <= 7680 ? Math.round(windowState.width) : 1360;
        const h = windowState && windowState.height >= 260 && windowState.height <= 4320 ? Math.round(windowState.height) : 860;
        launchArgs.push(`--window-size=${w},${h}`);
        if (windowState && typeof windowState.x === "number" && typeof windowState.y === "number" && windowState.x >= -4096 && windowState.x <= 7680 && windowState.y >= -2160 && windowState.y <= 4320) {
          launchArgs.push(`--window-position=${Math.round(windowState.x)},${Math.round(windowState.y)}`);
        }
      }
      const child = spawn3(browser, launchArgs, {
        detached: true,
        stdio: "ignore"
      });
      child.unref();
      if (process.platform === "win32" && !process.env.GIT_PANEL_NO_BIND) {
        const here = dirname3(fileURLToPath(import.meta.url));
        const launcherExe = process.env.GIT_PANEL_LAUNCHER || [join3(here, "..", "bin", "GitPanel.exe"), join3(here, "..", "..", "bin", "GitPanel.exe")].find(
          (p) => existsSync3(p)
        );
        if (launcherExe && existsSync3(launcherExe)) {
          const binder = spawn3(launcherExe, ["--bind-window", String(child.pid ?? 0), profileDir], {
            detached: true,
            windowsHide: true,
            stdio: "ignore"
          });
          binder.unref();
        }
      }
      return;
    }
  }
  if (process.platform === "win32") {
    const child = spawn3("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
    child.unref();
  } else {
    const cmd = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn3(cmd, [url], { detached: true, stdio: "ignore" });
    child.unref();
  }
}
async function tryReuseRunningInstance(args) {
  if (args.port !== 0) return false;
  const lockFile = getLockFilePath();
  if (!existsSync3(lockFile)) return false;
  try {
    const info = JSON.parse(readFileSync3(lockFile, "utf8"));
    const port = Number(info.port);
    if (!Number.isInteger(port) || port <= 0) return false;
    const url = `http://127.0.0.1:${port}`;
    const probe = await fetch(`${url}/api/repos/state`, { signal: AbortSignal.timeout(400) });
    if (!probe.ok) return false;
    const probeBody = await probe.json().catch(() => null);
    if (args.targetPath) {
      await fetch(`${url}/api/repos/open`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: args.targetPath }),
        signal: AbortSignal.timeout(1e3)
      }).catch(() => {
      });
    }
    console.log(`[git-panel] reusing running instance at ${url}`);
    if (args.openMode !== "none") {
      launchUi(url, args.openMode, probeBody?.value?.windowState);
    }
    return true;
  } catch {
    return false;
  }
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (await tryReuseRunningInstance(args)) {
    return;
  }
  const store = new RepoStore();
  if (args.targetPath) {
    const res = await store.openRepo(args.targetPath);
    if (!res.ok) {
      console.warn(`[git-panel] \u65E0\u6CD5\u6253\u5F00\u6307\u5B9A\u8DEF\u5F84\uFF1A${res.error}`);
    }
  } else if (!store.getSnapshot().activeRepo) {
    const cwd = process.cwd();
    if (existsSync3(join3(cwd, ".git"))) {
      await store.openRepo(cwd);
    }
  }
  const manageLock = args.port === 0 || args.writeLock;
  let actualPort = args.port;
  let terminating = false;
  const terminate = (mode) => {
    if (terminating) return;
    terminating = true;
    cleanupDialogs();
    if (mode === "exit" && manageLock) {
      const lockFile = getLockFilePath();
      try {
        if (existsSync3(lockFile)) {
          const info = JSON.parse(readFileSync3(lockFile, "utf8"));
          if (info.pid === process.pid) unlinkSync(lockFile);
        }
      } catch {
      }
    }
    service.runner?.cancel?.();
    const finish = () => {
      if (mode === "restart") {
        const entryScript = fileURLToPath(import.meta.url);
        const nextArgs = [entryScript, "--port", String(actualPort), "--no-open", ...manageLock ? ["--lock"] : []];
        const child = spawn3(process.execPath, nextArgs, {
          detached: true,
          windowsHide: true,
          stdio: "ignore",
          cwd: process.cwd(),
          env: process.env
        });
        child.unref();
      }
      process.exit(0);
    };
    setTimeout(finish, 1500).unref();
    server.closeAllConnections?.();
    server.close(finish);
  };
  const service = new GitService(subprocessRunner(), store.createWorkspaceGate());
  const apiHandler = createApiHandler(service, store, {
    restart: () => terminate("restart"),
    shutdown: () => terminate("exit")
  });
  const distDir = dirname3(fileURLToPath(import.meta.url));
  const publicDir = join3(distDir, "public");
  let fileIconsCache = null;
  const readFileIcon = (name) => {
    if (!/^[a-z0-9_.-]+$/i.test(name)) return null;
    if (!fileIconsCache) {
      const packPath = join3(publicDir, "file-icons.json");
      if (!existsSync3(packPath)) return null;
      try {
        fileIconsCache = JSON.parse(readFileSync3(packPath, "utf8"));
      } catch {
        fileIconsCache = {};
      }
    }
    return fileIconsCache[name] ?? null;
  };
  const server = createServer(async (req, res) => {
    try {
      const handled = await apiHandler(req, res);
      if (handled) return;
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname.startsWith("/file-icons/") && url.pathname.endsWith(".svg")) {
        const iconName = url.pathname.slice("/file-icons/".length, -".svg".length);
        const svg = readFileIcon(iconName);
        if (!svg) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, {
          "content-type": "image/svg+xml; charset=utf-8",
          "cache-control": "public, max-age=86400"
        });
        res.end(svg);
        return;
      }
      const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
      if (rel.includes("..")) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const filePath = join3(publicDir, rel);
      if (!existsSync3(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = filePath.slice(filePath.lastIndexOf("."));
      res.writeHead(200, { "content-type": MIME_TYPES[ext] ?? "application/octet-stream" });
      res.end(readFileSync3(filePath));
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      }
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
  server.listen(args.port, "127.0.0.1", () => {
    const addr = server.address();
    actualPort = typeof addr === "object" && addr ? addr.port : args.port;
    const url = `http://127.0.0.1:${actualPort}`;
    if (manageLock) {
      const lockFile = getLockFilePath();
      try {
        mkdirSync2(dirname3(lockFile), { recursive: true });
        writeFileSync2(lockFile, JSON.stringify({ port: actualPort, pid: process.pid }), "utf8");
      } catch {
      }
    }
    console.log(`[git-panel] running at ${url}`);
    if (args.openMode !== "none") {
      launchUi(url, args.openMode, store.getSnapshot().windowState);
    }
  });
  process.on("SIGINT", () => terminate("exit"));
  process.on("SIGTERM", () => terminate("exit"));
}
void main();
//# sourceMappingURL=cli.mjs.map
