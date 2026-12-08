use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::config_store::{canonicalize_str, normalize_path_str, user_home_dir, ConfigStore};
use crate::git_runner::{GitRunResult, GitRunner};
use crate::models::{
    BranchRow, BranchesView, CommitDetail, CommitDetailTotals, CommitFileDiffResult,
    CommitFileItem, DiffScope, FileNumstat, FileStatusEntry, FileStatusView, FileTreeEntry,
    GitError, GraphCommit, GraphView, OpResult, WorkspaceFileRead,
};

const DIFF_TEXT_CAP_BYTES: usize = 1 << 21;
const EMPTY_TREE_SHA: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const COMMIT_CACHE_LIMIT: usize = 400;
const REC: char = '\u{001e}';
const FIELD: char = '\u{001f}';

#[derive(Clone)]
struct RootDirs {
    toplevel: String,
    git_dir: String,
}

pub struct GitService {
    pub runner: Arc<GitRunner>,
    store: Arc<ConfigStore>,
    commit_parent_cache: Mutex<HashMap<String, String>>,
    commit_file_diff_cache: Mutex<HashMap<String, CommitFileDiffResult>>,
    roots: Mutex<HashMap<String, RootDirs>>,
    branch_cache: Mutex<HashMap<String, (Instant, String)>>,
    file_status_cache: Mutex<HashMap<String, (Instant, FileStatusView)>>,
}

impl GitService {
    pub fn new(runner: Arc<GitRunner>, store: Arc<ConfigStore>) -> Self {
        Self {
            runner,
            store,
            commit_parent_cache: Mutex::new(HashMap::new()),
            commit_file_diff_cache: Mutex::new(HashMap::new()),
            roots: Mutex::new(HashMap::new()),
            branch_cache: Mutex::new(HashMap::new()),
            file_status_cache: Mutex::new(HashMap::new()),
        }
    }

    fn require_workspace(&self, path: &str) -> Result<String, GitError> {
        self.store.require_workspace(path)
    }

    fn cache_set<V: Clone>(map: &Mutex<HashMap<String, V>>, key: String, value: V) {
        let mut guard = map.lock().unwrap();
        if guard.len() >= COMMIT_CACHE_LIMIT {
            guard.clear();
        }
        guard.insert(key, value);
    }

    async fn roots_of(&self, canonical: &str) -> RootDirs {
        if let Some(cached) = self.roots.lock().unwrap().get(canonical).cloned() {
            return cached;
        }
        let (top_run, dir_run) = tokio::join!(
            self.runner.run(&["rev-parse", "--show-toplevel"], canonical),
            self.runner.run(&["rev-parse", "--git-dir"], canonical),
        );
        let top_raw = if top_run.exit_code == Some(0) {
            top_run.stdout.trim()
        } else {
            ""
        };
        let toplevel = if top_raw.is_empty() {
            canonical.to_string()
        } else {
            canonicalize_str(top_raw).unwrap_or_else(|_| top_raw.replace('/', "\\"))
        };
        let raw_dir = if dir_run.exit_code == Some(0) {
            dir_run.stdout.trim()
        } else {
            ".git"
        };
        let git_dir_path = if Path::new(raw_dir).is_absolute() {
            PathBuf::from(raw_dir)
        } else {
            Path::new(canonical).join(raw_dir)
        };
        let dirs = RootDirs {
            toplevel,
            git_dir: normalize_path_str(&git_dir_path),
        };
        self.roots
            .lock()
            .unwrap()
            .insert(canonical.to_string(), dirs.clone());
        dirs
    }

    async fn repo_name(&self, canonical: &str) -> String {
        let roots = self.roots_of(canonical).await;
        Path::new(&roots.toplevel)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| canonical.to_string())
    }

    pub async fn current_branch(&self, canonical: &str) -> String {
        {
            let guard = self.branch_cache.lock().unwrap();
            if let Some((at, val)) = guard.get(canonical) {
                if at.elapsed() < Duration::from_millis(1000) {
                    return val.clone();
                }
            }
        }
        let run = self
            .runner
            .run(&["symbolic-ref", "--quiet", "--short", "HEAD"], canonical)
            .await;
        let value = if run.exit_code == Some(0) {
            run.stdout.trim().to_string()
        } else {
            String::new()
        };
        self.branch_cache
            .lock()
            .unwrap()
            .insert(canonical.to_string(), (Instant::now(), value.clone()));
        value
    }

    pub async fn current(&self, path: &str) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let (repo, current) = tokio::join!(self.repo_name(&canonical), self.current_branch(&canonical));
        Ok(json!({ "repo": repo, "current": current }))
    }

    pub async fn branches(&self, path: &str) -> Result<BranchesView, GitError> {
        let canonical = self.require_workspace(path)?;
        let (repo, current) = tokio::join!(self.repo_name(&canonical), self.current_branch(&canonical));
        let fmt = format!(
            "--format=%(refname){0}%(objectname:short){0}%(committerdate:iso8601){0}%(subject){0}%(authorname){0}%(upstream:short){0}%(upstream:track){1}",
            FIELD, REC
        );
        let run = self
            .runner
            .run(
                &[
                    "for-each-ref",
                    "--sort=-committerdate",
                    &fmt,
                    "refs/heads",
                    "refs/remotes",
                ],
                &canonical,
            )
            .await;
        if run.exit_code != Some(0) {
            let msg = non_empty_or(&run.stderr, "not a git repository");
            return Err(GitError::simple("not-a-repo", msg));
        }

        let mut local = Vec::new();
        let mut remote = Vec::new();
        for record in split_records(&run.stdout) {
            let parts: Vec<&str> = record.split(FIELD).collect();
            let reference = parts.first().copied().unwrap_or("");
            let sha = parts.get(1).copied().unwrap_or("");
            if reference.is_empty() || sha.is_empty() {
                continue;
            }
            let date = parts.get(2).copied().unwrap_or("");
            let subject = parts.get(3).copied().unwrap_or("");
            let author = parts.get(4).copied().unwrap_or("");
            let upstream = parts.get(5).copied().unwrap_or("");
            let track = parts.get(6).copied().unwrap_or("");

            let is_remote = reference.starts_with("refs/remotes/");
            let name = if is_remote {
                &reference["refs/remotes/".len()..]
            } else if let Some(rest) = reference.strip_prefix("refs/heads/") {
                rest
            } else {
                reference
            };

            let (ahead, behind) = if !is_remote && !upstream.is_empty() {
                (
                    Some(parse_track_num(track, "ahead ")),
                    Some(parse_track_num(track, "behind ")),
                )
            } else {
                (None, None)
            };

            let row = BranchRow {
                name: sanitize(name),
                sha: sanitize(sha),
                date: sanitize(date),
                subject: truncate_chars(&sanitize(subject), 80),
                author: truncate_chars(&sanitize(author), 60),
                current: Some(!is_remote && name == current),
                ahead,
                behind,
            };
            if is_remote {
                remote.push(row);
            } else {
                local.push(row);
            }
        }

        let sort_rows = |mut rows: Vec<BranchRow>| -> Vec<BranchRow> {
            rows.sort_by(|x, y| {
                if x.name == current && y.name != current {
                    return std::cmp::Ordering::Less;
                }
                if y.name == current && x.name != current {
                    return std::cmp::Ordering::Greater;
                }
                // ISO-8601 时间按字符串与 RFC3339 兼容倒序比较（git iso8601 格式固定 YYYY-MM-DD HH:MM:SS +/-HHMM）
                match y.date.cmp(&x.date) {
                    std::cmp::Ordering::Equal => x.name.cmp(&y.name),
                    ord => ord,
                }
            });
            rows
        };

        let local = sort_rows(local);
        let remote = sort_rows(remote);
        Ok(BranchesView {
            repo,
            current,
            local,
            remote,
        })
    }

    pub async fn graph(&self, path: &str) -> Result<GraphView, GitError> {
        let canonical = self.require_workspace(path)?;
        let log_fmt = format!(
            "--pretty=format:%H{0}%P{0}%an{0}%ai{0}%s{1}",
            FIELD, REC
        );
        let tip_fmt = format!("--format=%(refname:short){0}%(objectname){1}", FIELD, REC);

        let log_args = ["log", "--all", "--date-order", "--max-count=300", &log_fmt];
        let tip_args = ["for-each-ref", &tip_fmt, "refs/heads", "refs/remotes"];

        let (repo, current, log_run, tip_run) = tokio::join!(
            self.repo_name(&canonical),
            self.current_branch(&canonical),
            self.runner.run(&log_args, &canonical),
            self.runner.run(&tip_args, &canonical),
        );

        if log_run.exit_code != Some(0) {
            return Err(GitError::simple(
                "not-a-repo",
                non_empty_or(&log_run.stderr, "not a git repository"),
            ));
        }

        let mut commits = Vec::new();
        let mut seen = HashSet::new();
        for record in split_records(&log_run.stdout) {
            let parts: Vec<&str> = record.split(FIELD).collect();
            let sha = parts.first().copied().unwrap_or("");
            if sha.is_empty() || !seen.insert(sha.to_string()) {
                continue;
            }
            let parents_raw = parts.get(1).copied().unwrap_or("");
            let parents = if parents_raw.is_empty() {
                Vec::new()
            } else {
                parents_raw.split(' ').map(|s| s.to_string()).collect()
            };
            let author = sanitize(parts.get(2).copied().unwrap_or(""));
            let date = sanitize(parts.get(3).copied().unwrap_or(""));
            let subject = truncate_chars(&sanitize(parts.get(4).copied().unwrap_or("")), 100);
            commits.push(GraphCommit {
                sha: sha.to_string(),
                parents,
                author,
                date,
                subject,
            });
        }

        let mut tips = HashMap::new();
        for record in split_records(&tip_run.stdout) {
            let mut parts = record.split(FIELD);
            if let (Some(name), Some(sha)) = (parts.next(), parts.next()) {
                if !name.is_empty() && !sha.is_empty() {
                    tips.insert(name.to_string(), sha.to_string());
                }
            }
        }

        Ok(GraphView {
            repo,
            current,
            commits,
            tips,
        })
    }

    pub async fn switch_branch(&self, path: &str, branch: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = if let Some(local_name) = branch.strip_prefix("origin/") {
            self.runner
                .run(&["switch", "-c", local_name, "--track", branch], &canonical)
                .await
        } else {
            self.runner.run(&["switch", branch], &canonical).await
        };
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "switch-failed",
                    combine_git_failure(&run, &format!("git switch {} failed", branch)),
                ),
            ));
        }
        self.branch_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn pull(&self, path: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self.runner.run(&["pull"], &canonical).await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple("pull-failed", combine_git_failure(&run, "git pull failed")),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn fetch_all(&self, path: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self
            .runner
            .run(&["fetch", "--all", "--prune"], &canonical)
            .await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple("fetch-failed", combine_git_failure(&run, "git fetch failed")),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn rename_branch(&self, path: &str, from: &str, to: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self.runner.run(&["branch", "-m", from, to], &canonical).await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "rename-failed",
                    combine_git_failure(&run, "git branch -m failed"),
                ),
            ));
        }
        self.branch_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn delete_branch(&self, path: &str, branch: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self
            .runner
            .run(&["branch", "-D", branch], &canonical)
            .await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "delete-failed",
                    combine_git_failure(&run, "git branch -D failed"),
                ),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn delete_remote_branch(&self, path: &str, branch: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let Some(slash) = branch.find('/') else {
            return Ok(OpResult::fail(
                "",
                GitError::simple("bad-branch", format!("invalid remote branch: {}", branch)),
            ));
        };
        if slash == 0 || slash == branch.len() - 1 {
            return Ok(OpResult::fail(
                "",
                GitError::simple("bad-branch", format!("invalid remote branch: {}", branch)),
            ));
        }
        let remote = &branch[..slash];
        let name = &branch[slash + 1..];
        let run = self
            .runner
            .run(&["push", remote, "--delete", name], &canonical)
            .await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "delete-failed",
                    combine_git_failure(&run, "git push --delete failed"),
                ),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn merge_branch(&self, path: &str, branch: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self
            .runner
            .run(&["merge", "--no-edit", branch], &canonical)
            .await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple("merge-failed", combine_git_failure(&run, "git merge failed")),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn status(&self, path: &str) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let (run, diff_run, cached_run) = tokio::join!(
            self.runner
                .run(&["status", "--porcelain", "--untracked-files=all"], &canonical),
            self.runner
                .run(&["-c", "core.quotepath=false", "diff", "--numstat"], &canonical),
            self.runner.run(
                &["-c", "core.quotepath=false", "diff", "--cached", "--numstat"],
                &canonical,
            ),
        );
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "status-failed",
                non_empty_or(&run.stderr, "git status failed"),
            ));
        }
        let lines: Vec<&str> = run
            .stdout
            .lines()
            .filter(|l| !l.trim().is_empty())
            .collect();
        let output = lines.join("\n");
        let mut unstaged_stats = if diff_run.exit_code == Some(0) {
            parse_numstat(&diff_run.stdout)
        } else {
            HashMap::new()
        };
        let staged_stats = if cached_run.exit_code == Some(0) {
            parse_numstat(&cached_run.stdout)
        } else {
            HashMap::new()
        };

        let mut untracked = Vec::new();
        for line in &lines {
            if let Some(rest) = line.strip_prefix("?? ") {
                let file = rest.trim();
                if !file.is_empty() && safe_relative(file) {
                    untracked.push(file.to_string());
                }
            }
        }
        if !untracked.is_empty() {
            let root_path = PathBuf::from(&canonical);
            let mut tasks = Vec::new();
            for file in untracked.into_iter().take(50) {
                let full = resolve_under(&root_path, &file);
                if inside_path(&root_path, &full) {
                    tasks.push(tokio::task::spawn_blocking(move || {
                        let cnt = count_file_lines(&full);
                        (file, cnt)
                    }));
                }
            }
            for task in tasks {
                if let Ok((file, Some(cnt))) = task.await {
                    unstaged_stats.insert(
                        file,
                        FileNumstat {
                            insertions: cnt,
                            deletions: 0,
                        },
                    );
                }
            }
        }

        let roots = self.roots_of(&canonical).await;
        let merge_msg_path = Path::new(&roots.git_dir).join("MERGE_MSG");
        let merge_msg = fs::read_to_string(merge_msg_path)
            .ok()
            .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
            .unwrap_or_default();

        Ok(json!({
            "ok": true,
            "output": output,
            "mergeMsg": merge_msg,
            "stagedStats": staged_stats,
            "unstagedStats": unstaged_stats,
        }))
    }

    pub async fn stage_file(&self, path: &str, file: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_git_rel(file)?;
        let run = self.runner.run(&["add", "--", name], &canonical).await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple("stage-failed", combine_git_failure(&run, "git add failed")),
            ));
        }
        self.file_status_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn unstage_file(&self, path: &str, file: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_git_rel(file)?;
        let run = self
            .runner
            .run(&["reset", "HEAD", "--", name], &canonical)
            .await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "unstage-failed",
                    combine_git_failure(&run, "git reset failed"),
                ),
            ));
        }
        self.file_status_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn discard_file(
        &self,
        path: &str,
        file: &str,
        untracked: bool,
    ) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_git_rel(file)?;
        let run = if untracked {
            self.runner
                .run(&["clean", "-fd", "--", name], &canonical)
                .await
        } else {
            self.runner.run(&["checkout", "--", name], &canonical).await
        };
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple("discard-failed", combine_git_failure(&run, "discard failed")),
            ));
        }
        self.file_status_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn diff_file(
        &self,
        path: &str,
        file: &str,
        scope: DiffScope,
    ) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_git_rel(file)?;
        let run = match scope {
            DiffScope::Staged => self.runner.run(&["diff", "--cached", "--", name], &canonical).await,
            DiffScope::Unstaged => self.runner.run(&["diff", "--", name], &canonical).await,
            DiffScope::Worktree => self.runner.run(&["diff", "HEAD", "--", name], &canonical).await,
        };
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "diff-failed",
                non_empty_or(&run.stderr, "git diff failed"),
            ));
        }
        Ok(json!({ "ok": true, "output": run.stdout }))
    }

    pub async fn diff_stat_of(
        &self,
        path: &str,
        file: &str,
        scope: DiffScope,
    ) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_git_rel(file)?;
        let run = match scope {
            DiffScope::Staged => {
                self.runner
                    .run(&["diff", "--cached", "--numstat", "--", name], &canonical)
                    .await
            }
            DiffScope::Unstaged => {
                self.runner
                    .run(&["diff", "--numstat", "--", name], &canonical)
                    .await
            }
            DiffScope::Worktree => {
                self.runner
                    .run(&["diff", "HEAD", "--numstat", "--", name], &canonical)
                    .await
            }
        };
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "diff-failed",
                non_empty_or(&run.stderr, "git diff --numstat failed"),
            ));
        }
        let line = run.stdout.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
        let mut cols = line.split('\t');
        let parse_col = |raw: Option<&str>| -> Option<usize> {
            let s = raw?.trim();
            if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) {
                s.parse::<usize>().ok()
            } else {
                None
            }
        };
        let added = parse_col(cols.next());
        let removed = parse_col(cols.next());
        Ok(json!({ "ok": true, "added": added, "removed": removed }))
    }

    pub async fn staged_context(&self, path: &str) -> Result<(String, Vec<String>), GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self.runner.run(&["diff", "--cached"], &canonical).await;
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "diff-failed",
                non_empty_or(&run.stderr, "git diff --cached failed"),
            ));
        }
        let log = self
            .runner
            .run(&["log", "-5", "--format=%s"], &canonical)
            .await;
        let subjects = if log.exit_code == Some(0) {
            log.stdout
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect()
        } else {
            Vec::new()
        };
        Ok((run.stdout, subjects))
    }

    pub async fn show_head(&self, path: &str, file: &str) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_safe_rel(file)?;
        let roots = self.roots_of(&canonical).await;
        let tracked = to_tracked_rel(&canonical, &roots.toplevel, name)?;
        let spec = format!("HEAD:{}", tracked);
        let run = self.runner.run(&["show", &spec], &roots.toplevel).await;
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "show-failed",
                non_empty_or(&run.stderr, "git show HEAD failed"),
            ));
        }
        Ok(json!({ "ok": true, "output": run.stdout }))
    }

    pub async fn show_index(&self, path: &str, file: &str) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_safe_rel(file)?;
        let roots = self.roots_of(&canonical).await;
        let tracked = to_tracked_rel(&canonical, &roots.toplevel, name)?;
        let spec = format!(":{}", tracked);
        let run = self.runner.run(&["show", &spec], &roots.toplevel).await;
        if run.exit_code != Some(0) {
            let stderr = run.stderr.trim();
            let lower = stderr.to_ascii_lowercase();
            if lower.contains("does not exist")
                || lower.contains("not in the index")
                || lower.contains("exists on disk, but not in")
            {
                return Err(GitError::simple(
                    "not-in-index",
                    if stderr.is_empty() { "not in index" } else { stderr },
                ));
            }
            return Err(GitError::simple(
                "show-failed",
                if stderr.is_empty() { "git show :file failed" } else { stderr },
            ));
        }
        Ok(json!({ "ok": true, "output": run.stdout }))
    }

    pub async fn read_file(&self, path: &str, file: &str) -> Result<WorkspaceFileRead, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_safe_rel(file)?;
        let root_path = PathBuf::from(&canonical);
        let abs = resolve_under(&root_path, name);
        if !inside_path(&root_path, &abs) {
            return Err(GitError::simple("outside-workspace", "文件位于工作区外"));
        }
        let meta = match fs::metadata(&abs) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(WorkspaceFileRead {
                    ok: true,
                    text: String::new(),
                    bytes: 0,
                    binary: false,
                    truncated: false,
                    missing: Some(true),
                    error: None,
                });
            }
            Err(e) => return Err(GitError::simple("read-failed", e.to_string())),
        };
        if meta.is_dir() {
            return Err(GitError::simple("not-a-file", "这是一个目录"));
        }
        let buf = fs::read(&abs).map_err(|e| GitError::simple("read-failed", e.to_string()))?;
        let bytes = buf.len() as u64;
        let binary = buf.contains(&0);
        let truncated = buf.len() > DIFF_TEXT_CAP_BYTES;
        let text = if binary {
            String::new()
        } else {
            let end = buf.len().min(DIFF_TEXT_CAP_BYTES);
            String::from_utf8_lossy(&buf[..end]).into_owned()
        };
        Ok(WorkspaceFileRead {
            ok: true,
            text,
            bytes,
            binary,
            truncated,
            missing: None,
            error: None,
        })
    }

    pub async fn save_file(&self, path: &str, file: &str, content: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let name = validate_safe_rel(file)?;
        let root_path = PathBuf::from(&canonical);
        let abs = resolve_under(&root_path, name);
        if !inside_path(&root_path, &abs) {
            return Ok(OpResult::fail(
                "",
                GitError::simple("outside-workspace", "文件位于工作区外"),
            ));
        }
        match fs::write(&abs, content.as_bytes()) {
            Ok(()) => Ok(OpResult::ok("saved")),
            Err(e) => Ok(OpResult::fail(
                "",
                GitError::simple("write-failed", e.to_string()),
            )),
        }
    }

    pub async fn file_status(&self, path: &str) -> Result<FileStatusView, GitError> {
        let canonical = self.require_workspace(path)?;
        {
            let guard = self.file_status_cache.lock().unwrap();
            if let Some((at, view)) = guard.get(&canonical) {
                if at.elapsed() < Duration::from_millis(2000) {
                    return Ok(view.clone());
                }
            }
        }
        let roots = self.roots_of(&canonical).await;
        let run = self
            .runner
            .run(
                &["status", "--porcelain", "-z", "--untracked-files=normal"],
                &roots.toplevel,
            )
            .await;
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "status-failed",
                non_empty_or(&run.stderr, "git status failed"),
            ));
        }

        let canonical_p = Path::new(&canonical);
        let toplevel_p = Path::new(&roots.toplevel);
        let chunks: Vec<&str> = run.stdout.split('\0').collect();
        let mut entries = Vec::new();
        let mut idx = 0usize;
        while idx < chunks.len() {
            let entry = chunks[idx];
            idx += 1;
            if entry.len() < 4 {
                continue;
            }
            let code = &entry[..2];
            let target = &entry[3..];
            if code.starts_with('R') || code.starts_with('C') {
                idx += 1;
            }
            let abs = toplevel_p.join(target);
            if let Ok(rel) = abs.strip_prefix(canonical_p) {
                let local = rel
                    .to_string_lossy()
                    .replace('\\', "/");
                if !local.is_empty() && !local.starts_with("../") && local != ".." {
                    entries.push(FileStatusEntry {
                        path: local,
                        code: code.to_string(),
                    });
                }
            }
        }
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        let view = FileStatusView {
            workspace: canonical.clone(),
            toplevel: roots.toplevel,
            entries,
        };
        self.file_status_cache
            .lock()
            .unwrap()
            .insert(canonical, (Instant::now(), view.clone()));
        Ok(view)
    }

    pub fn open_path(
        &self,
        app: &AppHandle,
        path: &str,
        file: &str,
        reveal: bool,
    ) -> Result<OpResult, GitError> {
        let root = self.require_workspace(path)?;
        if !safe_relative(file) {
            return Ok(OpResult::fail(
                "",
                GitError::simple("bad-path", format!("非法路径：{}", file)),
            ));
        }
        let root_p = PathBuf::from(&root);
        let abs = resolve_under(&root_p, file);
        if !inside_path(&root_p, &abs) || !abs.exists() {
            return Ok(OpResult::fail(
                "",
                GitError::simple("not-found", format!("文件不存在：{}", file)),
            ));
        }
        let abs_str = normalize_path_str(&abs);
        if reveal {
            let res = app.opener().reveal_item_in_dir(&abs);
            match res {
                Ok(()) => Ok(OpResult::ok(format!("已在文件夹中打开：{}", file))),
                Err(e) => Ok(OpResult::fail("", GitError::simple("open-failed", e.to_string()))),
            }
        } else {
            let res = app.opener().open_path(&abs_str, None::<&str>);
            match res {
                Ok(()) => Ok(OpResult::ok(format!("已用系统默认程序打开：{}", file))),
                Err(e) => Ok(OpResult::fail("", GitError::simple("open-failed", e.to_string()))),
            }
        }
    }

    pub async fn cherry_pick(&self, path: &str, sha: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let clean = sha.trim();
        if clean.is_empty() {
            return Ok(OpResult::fail("", GitError::simple("empty-sha", "sha 不能为空")));
        }
        let run = self.runner.run(&["cherry-pick", clean], &canonical).await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "cherry-pick-failed",
                    combine_git_failure(&run, "git cherry-pick failed"),
                ),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn revert_commit(&self, path: &str, sha: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let clean = sha.trim();
        if clean.is_empty() {
            return Ok(OpResult::fail("", GitError::simple("empty-sha", "sha 不能为空")));
        }
        let run = self
            .runner
            .run(&["revert", "--no-edit", clean], &canonical)
            .await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "revert-failed",
                    combine_git_failure(&run, "git revert failed"),
                ),
            ));
        }
        Ok(OpResult::ok(run.stdout.trim()))
    }

    async fn inspect_push_targets(
        &self,
        canonical: &str,
        branch_hint: Option<&str>,
    ) -> (Vec<String>, Option<String>, String) {
        let branch_fut = async {
            if let Some(h) = branch_hint.map(|s| s.trim()).filter(|s| !s.is_empty()) {
                h.to_string()
            } else {
                self.current_branch(canonical).await
            }
        };
        let (remote_run, push_default_run, upstream_run, detected_branch) = tokio::join!(
            self.runner.run(&["remote"], canonical),
            self.runner
                .run(&["config", "--get", "remote.pushDefault"], canonical),
            self.runner.run(
                &["for-each-ref", "--format=%(upstream:remotename)", "refs/heads"],
                canonical,
            ),
            branch_fut,
        );

        let mut seen = HashSet::new();
        let mut remotes = Vec::new();
        if remote_run.exit_code == Some(0) {
            for line in remote_run.stdout.lines() {
                let name = line.trim();
                if !name.is_empty() && seen.insert(name.to_string()) {
                    remotes.push(name.to_string());
                }
            }
        }
        let push_default = if push_default_run.exit_code == Some(0) {
            push_default_run.stdout.trim().to_string()
        } else {
            String::new()
        };
        let default_remote = if !push_default.is_empty() && seen.contains(&push_default) {
            Some(push_default)
        } else if !remotes.is_empty() {
            let mut counts: HashMap<String, usize> = HashMap::new();
            if upstream_run.exit_code == Some(0) {
                for line in upstream_run.stdout.lines() {
                    let r = line.trim();
                    if !r.is_empty() && seen.contains(r) {
                        *counts.entry(r.to_string()).or_insert(0) += 1;
                    }
                }
            }
            let best = counts
                .into_iter()
                .max_by_key(|(_, c)| *c)
                .map(|(r, _)| r);
            best.or_else(|| {
                if seen.contains("origin") {
                    Some("origin".to_string())
                } else {
                    remotes.first().cloned()
                }
            })
        } else {
            None
        };
        (remotes, default_remote, detected_branch)
    }

    async fn build_push_or_sync_error(
        &self,
        canonical: &str,
        code: &str,
        stdout: String,
        stderr: &str,
        fallback: &str,
    ) -> OpResult {
        let raw_msg = non_empty_or(stderr, fallback);
        let lower = raw_msg.to_ascii_lowercase();
        let no_upstream_branch = extract_no_upstream_branch(&raw_msg);
        let is_no_tracking = no_upstream_branch.is_some()
            || lower.contains("no configured push destination")
            || lower.contains("there is no tracking information for the current branch")
            || lower.contains("no configured pull destination");

        if is_no_tracking {
            let (remotes, default_remote, branch) = self
                .inspect_push_targets(canonical, no_upstream_branch.as_deref())
                .await;
            return OpResult::fail(
                stdout,
                GitError {
                    code: code.to_string(),
                    message: raw_msg,
                    branch: if branch.is_empty() { None } else { Some(branch) },
                    remotes: Some(remotes),
                    default_remote,
                },
            );
        }

        OpResult::fail(stdout, GitError::simple(code, raw_msg))
    }

    pub async fn sync(&self, path: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let pull_run = self.runner.run(&["pull", "--rebase"], &canonical).await;
        if pull_run.exit_code != Some(0) {
            let msg = combine_git_failure(&pull_run, "git pull --rebase failed");
            return Ok(self
                .build_push_or_sync_error(
                    &canonical,
                    "sync-pull-failed",
                    pull_run.stdout,
                    &msg,
                    "git pull --rebase failed",
                )
                .await);
        }
        let push_run = self.runner.run(&["push"], &canonical).await;
        if push_run.exit_code != Some(0) {
            let msg = combine_git_failure(&push_run, "git push failed");
            return Ok(self
                .build_push_or_sync_error(
                    &canonical,
                    "sync-push-failed",
                    push_run.stdout,
                    &msg,
                    "git push failed",
                )
                .await);
        }
        let out = [pull_run.stdout.trim(), push_run.stdout.trim()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        Ok(OpResult::ok(if out.is_empty() {
            "Sync successful".to_string()
        } else {
            out
        }))
    }

    pub async fn commit(&self, path: &str, message: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let clean = message.trim();
        if clean.is_empty() {
            return Ok(OpResult::fail(
                "",
                GitError::simple("empty-message", "commit message 不能为空"),
            ));
        }
        let run = self
            .runner
            .run(&["commit", "-m", clean], &canonical)
            .await;
        if run.exit_code != Some(0) {
            let msg = combine_git_failure(&run, "git commit failed");
            let combined = format!("{}\n{}", msg, run.stdout);
            let is_empty_stage = combined.contains("nothing to commit")
                || combined.contains("no changes added to commit");
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    if is_empty_stage { "empty-stage" } else { "commit-failed" },
                    if is_empty_stage {
                        "暂存区为空，没有要提交的改动".to_string()
                    } else {
                        msg
                    },
                ),
            ));
        }
        self.file_status_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn push(
        &self,
        path: &str,
        remote: Option<&str>,
        set_upstream: bool,
    ) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        if !set_upstream {
            let run = self.runner.run(&["push"], &canonical).await;
            if run.exit_code != Some(0) {
                return Ok(self
                    .build_push_or_sync_error(
                        &canonical,
                        "push-failed",
                        run.stdout,
                        &run.stderr,
                        "git push failed",
                    )
                    .await);
            }
            return Ok(OpResult::ok(run.stdout.trim()));
        }

        let (remotes, default_remote, branch) = self.inspect_push_targets(&canonical, None).await;
        if branch.is_empty() {
            return Ok(OpResult::fail(
                "",
                GitError::simple(
                    "detached-head",
                    "You are not currently on a branch (detached HEAD)",
                ),
            ));
        }
        if remotes.is_empty() {
            return Ok(OpResult::fail(
                "",
                GitError {
                    code: "no-remotes".to_string(),
                    message: "no configured push destination".to_string(),
                    branch: None,
                    remotes: Some(Vec::new()),
                    default_remote: None,
                },
            ));
        }

        let clean_remote = remote.map(|s| s.trim()).filter(|s| !s.is_empty());
        let target_remote = if let Some(r) = clean_remote {
            if r.starts_with('-')
                || r.chars().any(|c| c.is_whitespace())
                || !remotes.iter().any(|x| x == r)
            {
                return Ok(OpResult::fail(
                    "",
                    GitError::simple("invalid-params", format!("未知或非法的远程仓库：{}", r)),
                ));
            }
            r.to_string()
        } else if remotes.len() == 1 {
            remotes[0].clone()
        } else {
            return Ok(OpResult::fail(
                "",
                GitError {
                    code: "push-failed".to_string(),
                    message: format!("The current branch {} has no upstream branch.", branch),
                    branch: Some(branch),
                    remotes: Some(remotes),
                    default_remote,
                },
            ));
        };

        let run = self
            .runner
            .run(&["push", "--set-upstream", &target_remote, &branch], &canonical)
            .await;
        if run.exit_code != Some(0) {
            let msg = combine_git_failure(&run, "git push failed");
            return Ok(self
                .build_push_or_sync_error(
                    &canonical,
                    "push-failed",
                    run.stdout,
                    &msg,
                    "git push failed",
                )
                .await);
        }
        self.branch_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(format!("{}/{}", target_remote, branch)))
    }

    pub async fn stash_list(&self, path: &str) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self.runner.run(&["stash", "list"], &canonical).await;
        if run.exit_code != Some(0) {
            return Err(GitError::simple(
                "stash-list-failed",
                non_empty_or(&run.stderr, "git stash list failed"),
            ));
        }
        Ok(json!({ "ok": true, "output": run.stdout.trim() }))
    }

    pub async fn stash_summary(&self, path: &str) -> Result<Value, GitError> {
        let canonical = self.require_workspace(path)?;
        let list = self
            .runner
            .run(&["stash", "list", "--format=%gd"], &canonical)
            .await;
        if list.exit_code != Some(0) {
            return Err(GitError::simple(
                "stash-list-failed",
                non_empty_or(&list.stderr, "git stash list failed"),
            ));
        }
        let refs: Vec<&str> = list
            .stdout
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect();
        let mut files = 0usize;
        for ref_name in &refs {
            let show = self
                .runner
                .run(
                    &["stash", "show", "--include-untracked", "--name-only", ref_name],
                    &canonical,
                )
                .await;
            if show.exit_code == Some(0) {
                files += show
                    .stdout
                    .lines()
                    .filter(|l| !l.trim().is_empty())
                    .count();
            }
        }
        Ok(json!({ "entries": refs.len(), "files": files }))
    }

    pub async fn stash_push(&self, path: &str, message: Option<&str>) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let clean = message.map(|s| s.trim()).filter(|s| !s.is_empty());
        let run = if let Some(msg) = clean {
            self.runner
                .run(&["stash", "push", "-u", "-m", msg], &canonical)
                .await
        } else {
            self.runner.run(&["stash", "push", "-u"], &canonical).await
        };
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "stash-failed",
                    combine_git_failure(&run, "git stash push failed"),
                ),
            ));
        }
        self.file_status_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn stash_pop(&self, path: &str) -> Result<OpResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let run = self.runner.run(&["stash", "pop"], &canonical).await;
        if run.exit_code != Some(0) {
            return Ok(OpResult::fail(
                run.stdout.clone(),
                GitError::simple(
                    "stash-pop-failed",
                    combine_git_failure(&run, "git stash pop failed"),
                ),
            ));
        }
        self.file_status_cache.lock().unwrap().remove(&canonical);
        Ok(OpResult::ok(run.stdout.trim()))
    }

    pub async fn commit_detail(&self, path: &str, sha: &str) -> Result<CommitDetail, GitError> {
        let canonical = self.require_workspace(path)?;
        let commit_sha = sha.trim();
        if !is_valid_sha(commit_sha) {
            return Err(GitError::simple("invalid-sha", "非法提交哈希"));
        }

        let log_run = self
            .runner
            .run(
                &[
                    "log",
                    "-1",
                    "--format=%H%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%P",
                    commit_sha,
                ],
                &canonical,
            )
            .await;
        if log_run.exit_code != Some(0) || log_run.stdout.trim().is_empty() {
            return Err(GitError::simple("not-found", "未找到指定提交"));
        }

        let parts: Vec<&str> = log_run.stdout.trim().split('\x1f').collect();
        let full_sha = parts.first().copied().unwrap_or("").to_string();
        let subject = parts.get(1).copied().unwrap_or("").to_string();
        let body = parts.get(2).copied().unwrap_or("").to_string();
        let author_name = parts.get(3).copied().unwrap_or("").to_string();
        let author_email = parts.get(4).copied().unwrap_or("").to_string();
        let date = parts.get(5).copied().unwrap_or("").to_string();
        let parents_raw = parts.get(6).copied().unwrap_or("");
        let parents: Vec<String> = parents_raw
            .split(' ')
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        let parent_ref = parents
            .first()
            .cloned()
            .unwrap_or_else(|| EMPTY_TREE_SHA.to_string());

        Self::cache_set(
            &self.commit_parent_cache,
            format!("{}\0{}", canonical, full_sha),
            parent_ref.clone(),
        );

        let name_args = [
            "-c",
            "core.quotepath=false",
            "diff",
            "--name-status",
            "-M",
            &parent_ref,
            &full_sha,
        ];
        let num_args = [
            "-c",
            "core.quotepath=false",
            "diff",
            "--numstat",
            "-M",
            &parent_ref,
            &full_sha,
        ];
        let (name_run, num_run) = tokio::join!(
            self.runner.run(&name_args, &canonical),
            self.runner.run(&num_args, &canonical),
        );

        let numstat_map = parse_numstat(&num_run.stdout);
        let mut files = Vec::new();
        let mut total_added = 0usize;
        let mut total_deleted = 0usize;

        for line in name_run.stdout.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let cols: Vec<&str> = trimmed.split('\t').collect();
            if cols.len() < 2 {
                continue;
            }
            let status = cols[0].chars().next().map(|c| c.to_string()).unwrap_or_else(|| "M".into());
            let (old_path, file_path) = if cols.len() >= 3 {
                (Some(cols[1].to_string()), cols[2].to_string())
            } else {
                (None, cols[1].to_string())
            };
            let stat = numstat_map.get(&file_path).copied().unwrap_or(FileNumstat {
                insertions: 0,
                deletions: 0,
            });
            total_added += stat.insertions;
            total_deleted += stat.deletions;
            files.push(CommitFileItem {
                path: file_path,
                status,
                old_path,
                added: stat.insertions,
                deleted: stat.deletions,
            });
        }

        let file_count = files.len();
        Ok(CommitDetail {
            sha: full_sha,
            subject,
            body,
            author_name,
            author_email,
            date,
            parents,
            files,
            totals: CommitDetailTotals {
                added: total_added,
                deleted: total_deleted,
                file_count,
            },
        })
    }

    pub async fn commit_file_diff(
        &self,
        path: &str,
        sha: &str,
        file: &str,
        old_path: Option<&str>,
    ) -> Result<CommitFileDiffResult, GitError> {
        let canonical = self.require_workspace(path)?;
        let commit_sha = sha.trim();
        let file_path = file.trim();
        if !is_valid_sha(commit_sha) || file_path.is_empty() {
            return Err(GitError::simple("invalid-params", "参数非法"));
        }

        let old_trimmed = old_path.map(|s| s.trim()).filter(|s| !s.is_empty());
        let cache_key = format!(
            "{}\0{}\0{}\0{}",
            canonical,
            commit_sha,
            file_path,
            old_trimmed.unwrap_or("")
        );
        if let Some(cached) = self
            .commit_file_diff_cache
            .lock()
            .unwrap()
            .get(&cache_key)
            .cloned()
        {
            return Ok(cached);
        }

        let parent_key = format!("{}\0{}", canonical, commit_sha);
        let parent_ref = {
            let cached = self.commit_parent_cache.lock().unwrap().get(&parent_key).cloned();
            if let Some(p) = cached {
                p
            } else {
                let p_run = self
                    .runner
                    .run(&["rev-list", "--parents", "-n", "1", commit_sha], &canonical)
                    .await;
                let p = p_run
                    .stdout
                    .trim()
                    .split(' ')
                    .nth(1)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(EMPTY_TREE_SHA)
                    .to_string();
                Self::cache_set(&self.commit_parent_cache, parent_key, p.clone());
                p
            }
        };

        let old_target = old_trimmed.unwrap_or(file_path);
        let old_spec = format!("{}:{}", parent_ref, old_target);
        let new_spec = format!("{}:{}", commit_sha, file_path);
        let old_args = ["show", &old_spec];
        let new_args = ["show", &new_spec];
        let (old_run, new_run) = tokio::join!(
            self.runner.run(&old_args, &canonical),
            self.runner.run(&new_args, &canonical),
        );

        let old_text = if old_run.exit_code == Some(0) {
            old_run.stdout
        } else {
            String::new()
        };
        let new_text = if new_run.exit_code == Some(0) {
            new_run.stdout
        } else {
            String::new()
        };
        let binary = old_text.contains('\0') || new_text.contains('\0');

        let result = CommitFileDiffResult {
            path: file_path.to_string(),
            old_path: old_trimmed.map(|s| s.to_string()),
            old_content: if binary { String::new() } else { old_text },
            new_content: if binary { String::new() } else { new_text },
            binary: Some(binary),
        };
        Self::cache_set(&self.commit_file_diff_cache, cache_key, result.clone());
        Ok(result)
    }

    pub async fn list_dir(&self, path: &str, rel_dir: &str) -> Result<Vec<FileTreeEntry>, GitError> {
        let canonical = self.require_workspace(path)?;
        let clean = rel_dir
            .trim()
            .replace('\\', "/")
            .trim_matches('/')
            .to_string();
        if !clean.is_empty() && !safe_relative(&clean) {
            return Err(GitError::simple(
                "bad-path",
                format!("非法目录路径：{}", rel_dir),
            ));
        }
        let root_p = PathBuf::from(&canonical);
        let target = if clean.is_empty() {
            root_p.clone()
        } else {
            resolve_under(&root_p, &clean)
        };
        if !inside_path(&root_p, &target) {
            return Err(GitError::simple(
                "bad-path",
                format!("目录越界：{}", rel_dir),
            ));
        }
        let Ok(resolved_str) = canonicalize_str(&target.to_string_lossy()) else {
            return Ok(Vec::new());
        };
        if !inside_path(&root_p, Path::new(&resolved_str)) {
            return Ok(Vec::new());
        }
        let Ok(read_dir) = fs::read_dir(&resolved_str) else {
            return Ok(Vec::new());
        };
        let mut items = Vec::new();
        for entry in read_dir.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == ".git" {
                continue;
            }
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            let rel_path = if clean.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", clean, name)
            };
            items.push(FileTreeEntry {
                name,
                path: rel_path,
                kind: if is_dir { "directory".into() } else { "file".into() },
            });
        }
        items.sort_by(|a, b| {
            let a_dir = a.kind == "directory";
            let b_dir = b.kind == "directory";
            if a_dir != b_dir {
                return if a_dir {
                    std::cmp::Ordering::Less
                } else {
                    std::cmp::Ordering::Greater
                };
            }
            a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.name.cmp(&b.name))
        });
        Ok(items)
    }

    pub async fn set_credential(
        &self,
        root: &str,
        host: &str,
        username: &str,
        password: &str,
    ) -> Result<String, GitError> {
        let canonical = self.require_workspace(root)?;
        let cred_path = user_home_dir().join(".git-credentials");
        let existing = fs::read_to_string(&cred_path).unwrap_or_default();
        let needle = format!("@{}", host);
        let mut lines: Vec<String> = existing
            .lines()
            .filter(|l| !l.contains(&needle))
            .map(|l| l.to_string())
            .collect();
        lines.push(format!(
            "https://{}:{}@{}",
            encode_uri_component(username),
            encode_uri_component(password),
            host
        ));
        let final_content = format!("{}\n", lines.join("\n").trim());
        fs::write(&cred_path, final_content.as_bytes())
            .map_err(|e| GitError::simple("credential-failed", e.to_string()))?;

        let cred_prefix = format!("credential.https://{}", host);
        self.runner
            .run(
                &["config", "--global", &format!("{}.provider", cred_prefix), "generic"],
                &canonical,
            )
            .await;
        self.runner
            .run(
                &["config", "--global", &format!("{}.modalPrompt", cred_prefix), "false"],
                &canonical,
            )
            .await;
        self.runner
            .run(
                &[
                    "config",
                    "--global",
                    "--replace-all",
                    &format!("{}.helper", cred_prefix),
                    "store",
                ],
                &canonical,
            )
            .await;

        Ok("凭据已安全绑定至当前仓库！".to_string())
    }
}

fn non_empty_or(raw: &str, fallback: &str) -> String {
    let t = raw.trim();
    if t.is_empty() {
        fallback.to_string()
    } else {
        t.to_string()
    }
}

fn combine_git_failure(run: &GitRunResult, fallback: &str) -> String {
    let err = run.stderr.trim();
    let out = run.stdout.trim();
    if err.is_empty() || (err.starts_with("git exited with code ") && !out.is_empty()) {
        return if out.is_empty() {
            fallback.to_string()
        } else {
            out.to_string()
        };
    }
    let out_low = out.to_ascii_lowercase();
    let err_low = err.to_ascii_lowercase();
    let out_has_clue = out_low.contains("conflict")
        || out_low.contains("automatic merge failed")
        || out_low.contains("fix conflicts")
        || out_low.contains("unmerged")
        || out_low.contains("patch failed");
    let err_has_clue = err_low.contains("conflict") || err_low.contains("automatic merge failed");
    if !out.is_empty() && out_has_clue && !err_has_clue {
        return format!("{}\n{}", err, out);
    }
    err.to_string()
}

fn safe_relative(name: &str) -> bool {
    if name.is_empty() || name.starts_with('/') || name.starts_with('\\') {
        return false;
    }
    let bytes = name.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    name != ".."
        && !name.starts_with("../")
        && !name.contains("/../")
        && !name.ends_with("/..")
        && !name.starts_with("..\\")
        && !name.contains("\\..\\")
        && !name.ends_with("\\..")
}

fn validate_git_rel(file: &str) -> Result<&str, GitError> {
    let name = file.trim();
    if name.is_empty() || name.starts_with('/') || name == ".." || name.contains("/../") {
        return Err(GitError::simple("invalid-file", "非法文件路径"));
    }
    Ok(name)
}

fn validate_safe_rel(file: &str) -> Result<&str, GitError> {
    let name = file.trim();
    if !safe_relative(name) {
        return Err(GitError::simple("invalid-file", "非法文件路径"));
    }
    Ok(name)
}

fn resolve_under(root: &Path, rel: &str) -> PathBuf {
    let mut out = root.to_path_buf();
    for comp in Path::new(&rel.replace('\\', "/")).components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(p) => out.push(p),
            Component::RootDir | Component::Prefix(_) => {}
        }
    }
    out
}

fn inside_path(root: &Path, abs: &Path) -> bool {
    abs == root || abs.starts_with(root)
}

fn to_tracked_rel(canonical: &str, toplevel: &str, name: &str) -> Result<String, GitError> {
    let root_p = PathBuf::from(canonical);
    let abs = resolve_under(&root_p, name);
    if !inside_path(&root_p, &abs) {
        return Err(GitError::simple("outside-workspace", "文件位于工作区外"));
    }
    let top_p = Path::new(toplevel);
    let rel = abs
        .strip_prefix(top_p)
        .map_err(|_| GitError::simple("outside-workspace", "文件位于工作区外"))?;
    Ok(rel.to_string_lossy().replace('\\', "/"))
}

fn sanitize(text: &str) -> String {
    text.chars()
        .map(|c| {
            let cp = c as u32;
            if cp <= 0x1d || cp == 0x7f {
                ' '
            } else {
                c
            }
        })
        .collect()
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

fn split_records(text: &str) -> Vec<&str> {
    text.split(REC)
        .map(|r| r.strip_prefix('\n').unwrap_or(r))
        .filter(|r| !r.is_empty())
        .collect()
}

fn parse_track_num(track: &str, prefix: &str) -> i64 {
    let Some(idx) = track.find(prefix) else {
        return 0;
    };
    let rest = &track[idx + prefix.len()..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<i64>().unwrap_or(0)
}

fn resolve_numstat_rename(raw: &str) -> String {
    if let (Some(l), Some(r)) = (raw.find('{'), raw.find('}')) {
        if l < r {
            let inside_brace = &raw[l + 1..r];
            if let Some(arrow) = inside_brace.find("=>") {
                let replacement = inside_brace[arrow + 2..].trim();
                let mut combined = String::new();
                combined.push_str(&raw[..l]);
                combined.push_str(replacement);
                combined.push_str(&raw[r + 1..]);
                return combined.replace("//", "/").trim().to_string();
            }
        }
    }
    let parts: Vec<&str> = raw.split("=>").collect();
    if parts.len() == 2 {
        return parts[1].trim().to_string();
    }
    raw.to_string()
}

fn parse_numstat(output: &str) -> HashMap<String, FileNumstat> {
    let mut result = HashMap::new();
    for line in output.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 3 {
            continue;
        }
        let ins_str = cols[0].trim();
        let del_str = cols[1].trim();
        let raw_path = cols[2..].join("\t").trim().to_string();
        if raw_path.is_empty() {
            continue;
        }
        let insertions = if ins_str == "-" {
            0
        } else {
            ins_str.parse::<usize>().unwrap_or(0)
        };
        let deletions = if del_str == "-" {
            0
        } else {
            del_str.parse::<usize>().unwrap_or(0)
        };
        let stat = FileNumstat {
            insertions,
            deletions,
        };
        result.insert(raw_path.clone(), stat);
        if raw_path.contains("=>") {
            let new_path = resolve_numstat_rename(&raw_path);
            if !new_path.is_empty() && new_path != raw_path {
                result.insert(new_path, stat);
            }
            result.insert(raw_path.replace("=>", "->"), stat);
        }
    }
    result
}

fn count_file_lines(full_path: &Path) -> Option<usize> {
    let meta = fs::metadata(full_path).ok()?;
    if !meta.is_file() || meta.len() > 2 * 1024 * 1024 {
        return None;
    }
    let buf = fs::read(full_path).ok()?;
    if buf.contains(&0) {
        return None;
    }
    let mut lines = buf.iter().filter(|&&b| b == b'\n').count();
    if !buf.is_empty() && *buf.last()? != b'\n' {
        lines += 1;
    }
    Some(lines)
}

fn is_valid_sha(sha: &str) -> bool {
    let len = sha.len();
    (4..=40).contains(&len) && sha.bytes().all(|b| b.is_ascii_hexdigit())
}

fn extract_no_upstream_branch(msg: &str) -> Option<String> {
    let lower = msg.to_ascii_lowercase();
    let idx = lower.find("current branch ")?;
    let rest = msg[idx + "current branch ".len()..].trim_start();
    let branch: String = rest.chars().take_while(|c| !c.is_whitespace()).collect();
    if branch.is_empty() {
        return None;
    }
    let after = rest[branch.len()..].trim_start().to_ascii_lowercase();
    if after.starts_with("has no upstream branch") {
        Some(branch)
    } else {
        None
    }
}

fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        let keep = matches!(
            b,
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
        );
        if keep {
            out.push(b as char);
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}
