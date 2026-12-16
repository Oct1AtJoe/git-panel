use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::git_runner::GitRunner;
use crate::models::{
    AiModelConfig, AiModelSnapshot, AppConfigSnapshot, GitError, NestedRepo, RepoEntry, RepoSummary,
    ScannedRepo, WindowState,
};

const MIN_WIN_W: i32 = 360;
const MAX_WIN_W: i32 = 7680;
const MIN_WIN_H: i32 = 260;
const MAX_WIN_H: i32 = 4320;

const SKIP_SCAN_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "dist",
    "build",
    "target",
    ".next",
    ".turbo",
    "__pycache__",
    ".venv",
    "venv",
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedState {
    #[serde(default)]
    repo_entries: Vec<RepoEntry>,
    #[serde(default)]
    repos: Option<Vec<String>>,
    #[serde(default)]
    active_repo: String,
    #[serde(default)]
    nested_aliases: HashMap<String, String>,
    #[serde(default)]
    ai_models: Vec<AiModelConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    window_state: Option<WindowState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelInput {
    pub id: Option<String>,
    pub name: Option<String>,
    pub base_url: Option<String>,
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub keep_existing_key: Option<bool>,
}

pub fn user_home_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(p) = std::env::var_os("USERPROFILE").filter(|s| !s.is_empty()) {
            return PathBuf::from(p);
        }
    }
    if let Some(p) = std::env::var_os("HOME").filter(|s| !s.is_empty()) {
        return PathBuf::from(p);
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// 剥离 Windows canonicalize 产生的 `\\?\` 与 `\\?\UNC\` 前缀，保证与 Node `realpath()` 一致。
pub fn normalize_path_str(path: &Path) -> String {
    let raw = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{}", rest);
        }
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }
    raw.into_owned()
}

pub fn canonicalize_str(input: &str) -> std::io::Result<String> {
    let canon = fs::canonicalize(input)?;
    Ok(normalize_path_str(&canon))
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn mtime_of(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).ok().and_then(|m| m.modified().ok())
}

fn finite_int(val: Option<&Value>, min: i32, max: i32) -> Option<i32> {
    let num = val?.as_f64()?;
    if !num.is_finite() {
        return None;
    }
    let rounded = num.round() as i64;
    if rounded >= i64::from(min) && rounded <= i64::from(max) {
        Some(rounded as i32)
    } else {
        None
    }
}

fn sanitize_window_state_value(raw: &Value) -> Option<WindowState> {
    let obj = raw.as_object()?;
    let width = finite_int(obj.get("width"), MIN_WIN_W, MAX_WIN_W)?;
    let height = finite_int(obj.get("height"), MIN_WIN_H, MAX_WIN_H)?;
    let x = finite_int(obj.get("x"), -4096, MAX_WIN_W);
    let y = finite_int(obj.get("y"), -2160, MAX_WIN_H);
    let maximized = obj.get("maximized").and_then(|v| v.as_bool()) == Some(true);
    let (sx, sy) = match (x, y) {
        (Some(vx), Some(vy)) => (Some(vx), Some(vy)),
        _ => (None, None),
    };
    Some(WindowState {
        x: sx,
        y: sy,
        width,
        height,
        maximized: if maximized { Some(true) } else { None },
    })
}

fn sanitize_window_state_struct(w: &WindowState) -> Option<WindowState> {
    if !(MIN_WIN_W..=MAX_WIN_W).contains(&w.width) || !(MIN_WIN_H..=MAX_WIN_H).contains(&w.height) {
        return None;
    }
    let (sx, sy) = match (w.x, w.y) {
        (Some(vx), Some(vy))
            if (-4096..=MAX_WIN_W).contains(&vx) && (-2160..=MAX_WIN_H).contains(&vy) =>
        {
            (Some(vx), Some(vy))
        }
        _ => (None, None),
    };
    Some(WindowState {
        x: sx,
        y: sy,
        width: w.width,
        height: w.height,
        maximized: if w.maximized == Some(true) { Some(true) } else { None },
    })
}

fn sort_entries(entries: Vec<RepoEntry>) -> Vec<RepoEntry> {
    let mut pinned = Vec::new();
    let mut normal = Vec::new();
    for entry in entries {
        if entry.pinned == Some(true) {
            pinned.push(entry);
        } else {
            normal.push(entry);
        }
    }
    pinned.extend(normal);
    pinned
}

fn path_compare_key(path: &str) -> String {
    let mut s = path.replace('\\', "/");
    while s.len() > 1 && s.ends_with('/') {
        s.pop();
    }
    #[cfg(windows)]
    {
        s = s.to_lowercase();
    }
    s
}

fn is_strict_child_path(parent: &str, child: &str) -> bool {
    let p = path_compare_key(parent);
    let c = path_compare_key(child);
    if p.is_empty() || c == p {
        return false;
    }
    c.starts_with(&format!("{}/", p))
}

fn is_nested_repo_candidate(entries: &[RepoEntry], candidate: &str) -> bool {
    if !Path::new(candidate).join(".git").exists() {
        return false;
    }
    entries
        .iter()
        .any(|e| is_strict_child_path(&e.path, candidate))
}

fn relative_path_under(parent: &str, child: &str) -> String {
    let p = parent.replace('\\', "/");
    let p = p.trim_end_matches('/');
    let c = child.replace('\\', "/");
    let c = c.trim_end_matches('/');
    let pk = path_compare_key(p);
    let ck = path_compare_key(c);
    let prefix = format!("{}/", pk);
    if ck.starts_with(&prefix) {
        let skip = p.chars().count() + 1;
        let rel: String = c.chars().skip(skip).collect();
        if !rel.is_empty() {
            return rel;
        }
    }
    c.rsplit('/').next().unwrap_or(c).to_string()
}

fn resolve_valid_active_repo(entries: &[RepoEntry], candidate: &str) -> String {
    if !candidate.is_empty()
        && Path::new(candidate).exists()
        && (entries.iter().any(|e| e.path == candidate)
            || is_nested_repo_candidate(entries, candidate))
    {
        return candidate.to_string();
    }
    entries
        .iter()
        .find(|e| Path::new(&e.path).exists())
        .map(|e| e.path.clone())
        .unwrap_or_default()
}

struct StoreInner {
    state_file: PathBuf,
    state: PersistedState,
    last_mtime: Option<SystemTime>,
}

impl StoreInner {
    fn parse_state_file(file: &Path) -> Option<PersistedState> {
        let raw_text = fs::read_to_string(file).ok()?;
        let clean_text = raw_text.trim_start_matches('\u{feff}');
        let raw_val: Value = serde_json::from_str(clean_text).ok()?;
        let raw_obj = raw_val.as_object()?;

        let mut seen = HashSet::new();
        let mut entries = Vec::new();

        if let Some(arr) = raw_obj.get("repoEntries").and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(path) = item.get("path").and_then(|v| v.as_str()) {
                    let trimmed = path.trim();
                    if !trimmed.is_empty() && seen.insert(path.to_string()) {
                        let alias = item
                            .get("alias")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty());
                        let pinned = if item.get("pinned").and_then(|v| v.as_bool()) == Some(true) {
                            Some(true)
                        } else {
                            None
                        };
                        let added_at = item
                            .get("addedAt")
                            .and_then(|v| v.as_u64());
                        entries.push(RepoEntry {
                            path: path.to_string(),
                            alias,
                            pinned,
                            added_at,
                        });
                    }
                }
            }
        } else if let Some(arr) = raw_obj.get("repos").and_then(|v| v.as_array()) {
            let now = now_millis();
            for item in arr {
                if let Some(path) = item.as_str() {
                    if !path.trim().is_empty() && seen.insert(path.to_string()) {
                        entries.push(RepoEntry {
                            path: path.to_string(),
                            alias: None,
                            pinned: None,
                            added_at: Some(now),
                        });
                    }
                }
            }
        }

        let ordered = sort_entries(entries);
        let raw_active = raw_obj
            .get("activeRepo")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let active_repo = resolve_valid_active_repo(&ordered, raw_active);

        let mut ai_models = Vec::new();
        if let Some(arr) = raw_obj.get("aiModels").and_then(|v| v.as_array()) {
            for item in arr {
                if let Ok(model) = serde_json::from_value::<AiModelConfig>(item.clone()) {
                    if !model.base_url.is_empty() && !model.model.is_empty() {
                        ai_models.push(model);
                    }
                }
            }
        }

        let window_state = raw_obj
            .get("windowState")
            .and_then(sanitize_window_state_value);

        let mut nested_aliases = HashMap::new();
        if let Some(obj) = raw_obj.get("nestedAliases").and_then(|v| v.as_object()) {
            for (key, val) in obj {
                let k = key.trim();
                if let Some(alias) = val.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    if !k.is_empty() {
                        nested_aliases.insert(key.clone(), alias.to_string());
                    }
                }
            }
        }

        Some(PersistedState {
            repo_entries: ordered,
            repos: None,
            active_repo,
            nested_aliases,
            ai_models,
            window_state,
        })
    }

    fn load_from_disk(state_file: &Path) -> (PersistedState, Option<SystemTime>) {
        if let Some(primary) = Self::parse_state_file(state_file) {
            return (primary, mtime_of(state_file));
        }
        let bak = PathBuf::from(format!("{}.bak", state_file.to_string_lossy()));
        if let Some(backup) = Self::parse_state_file(&bak) {
            return (backup, None);
        }
        (PersistedState::default(), None)
    }

    fn sync_if_newer(&mut self) {
        if !self.state_file.exists() {
            return;
        }
        let disk_mtime = mtime_of(&self.state_file);
        if disk_mtime != self.last_mtime {
            let (st, mt) = Self::load_from_disk(&self.state_file);
            self.state = st;
            self.last_mtime = mt;
        }
    }

    fn reconcile_active_repo(&mut self, persist_if_changed: bool) {
        self.state.repo_entries = sort_entries(std::mem::take(&mut self.state.repo_entries));
        let next = resolve_valid_active_repo(&self.state.repo_entries, &self.state.active_repo);
        if next != self.state.active_repo {
            self.state.active_repo = next;
            if persist_if_changed {
                self.save();
            }
        }
    }

    fn save(&mut self) {
        self.state.repo_entries = sort_entries(std::mem::take(&mut self.state.repo_entries));
        self.state.repos = Some(
            self.state
                .repo_entries
                .iter()
                .map(|e| e.path.clone())
                .collect(),
        );
        if let Some(parent) = self.state_file.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if self.last_mtime.is_some() && self.state_file.exists() {
            let bak = PathBuf::from(format!("{}.bak", self.state_file.to_string_lossy()));
            let _ = fs::copy(&self.state_file, &bak);
        }
        let tmp = PathBuf::from(format!(
            "{}.{}.tmp",
            self.state_file.to_string_lossy(),
            std::process::id()
        ));
        if let Ok(json_str) = serde_json::to_string_pretty(&self.state) {
            if fs::write(&tmp, json_str.as_bytes()).is_ok() {
                let _ = fs::rename(&tmp, &self.state_file);
                self.last_mtime = mtime_of(&self.state_file).or_else(|| Some(SystemTime::now()));
            }
        }
    }

    fn resolve_stored_path(&self, input: &str) -> String {
        if self.state.repo_entries.iter().any(|e| e.path == input) {
            return input.to_string();
        }
        canonicalize_str(input).unwrap_or_else(|_| input.to_string())
    }

    fn snapshot(&self) -> AppConfigSnapshot {
        let entries = sort_entries(self.state.repo_entries.clone());
        let repos = entries.iter().map(|e| e.path.clone()).collect();
        let ai_models = self
            .state
            .ai_models
            .iter()
            .map(|m| AiModelSnapshot {
                id: m.id.clone(),
                name: m.name.clone(),
                base_url: m.base_url.clone(),
                model: m.model.clone(),
                reasoning_effort: m.reasoning_effort.clone(),
                has_api_key: !m.api_key.trim().is_empty(),
            })
            .collect();
        AppConfigSnapshot {
            repos,
            repo_entries: entries,
            active_repo: self.state.active_repo.clone(),
            nested_aliases: self.state.nested_aliases.clone(),
            ai_models,
            window_state: self.state.window_state.clone(),
        }
    }
}

pub struct ConfigStore {
    inner: Mutex<StoreInner>,
}

impl ConfigStore {
    pub fn new(custom_state_file: Option<PathBuf>) -> Self {
        let state_file = custom_state_file
            .or_else(|| {
                std::env::var_os("GIT_PANEL_STATE_FILE")
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
            })
            .unwrap_or_else(|| user_home_dir().join(".git-panel").join("state.json"));
        let (state, last_mtime) = StoreInner::load_from_disk(&state_file);
        Self {
            inner: Mutex::new(StoreInner {
                state_file,
                state,
                last_mtime,
            }),
        }
    }

    pub fn get_snapshot(&self) -> AppConfigSnapshot {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        guard.reconcile_active_repo(true);
        guard.snapshot()
    }

    pub fn get_window_state(&self) -> Option<WindowState> {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        guard.state.window_state.clone()
    }

    pub fn open_repo(&self, input_path: &str, activate: bool) -> Result<String, GitError> {
        let trimmed = input_path.trim().trim_matches(|c| c == '"' || c == '\'');
        if trimmed.is_empty() {
            return Err(GitError::simple("empty-path", "路径不能为空"));
        }
        let Ok(canonical) = canonicalize_str(trimmed) else {
            return Err(GitError::simple(
                "path-not-accessible",
                format!("目录不存在或无法访问：{}", trimmed),
            ));
        };
        if !Path::new(&canonical).is_dir() {
            return Err(GitError::simple("not-directory", "目标路径不是目录"));
        }

        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        if !guard
            .state
            .repo_entries
            .iter()
            .any(|e| e.path == canonical)
        {
            guard.state.repo_entries.push(RepoEntry {
                path: canonical.clone(),
                alias: None,
                pinned: None,
                added_at: Some(now_millis()),
            });
        }
        if activate || guard.state.active_repo.is_empty() {
            guard.state.active_repo = canonical.clone();
        }
        guard.save();
        Ok(canonical)
    }

    pub fn batch_add_repos(&self, paths: &[String]) -> (Vec<String>, Vec<String>) {
        let mut added = Vec::new();
        let mut failed = Vec::new();
        for raw in paths {
            match self.open_repo(raw, false) {
                Ok(c) => added.push(c),
                Err(_) => failed.push(raw.clone()),
            }
        }
        if !added.is_empty() {
            let mut guard = self.inner.lock().unwrap();
            if guard.state.active_repo.is_empty() {
                guard.state.active_repo = added[0].clone();
                guard.save();
            }
        }
        (added, failed)
    }

    pub fn select_repo(&self, canonical: &str) -> bool {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        let key = guard.resolve_stored_path(canonical);
        let is_entry = guard.state.repo_entries.iter().any(|e| e.path == key);
        if !is_entry && !is_nested_repo_candidate(&guard.state.repo_entries, &key) {
            return false;
        }
        guard.state.active_repo = key;
        guard.save();
        true
    }

    pub fn update_repo(&self, canonical: &str, alias: Option<String>, pinned: Option<bool>) -> bool {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        let key = guard.resolve_stored_path(canonical);
        if let Some(entry) = guard
            .state
            .repo_entries
            .iter_mut()
            .find(|e| e.path == key)
        {
            if let Some(a) = alias {
                let clean = a.trim().to_string();
                entry.alias = if clean.is_empty() { None } else { Some(clean) };
            }
            if let Some(p) = pinned {
                entry.pinned = if p { Some(true) } else { None };
            }
            guard.save();
            return true;
        }
        if !is_nested_repo_candidate(&guard.state.repo_entries, &key) {
            return false;
        }
        // 嵌套子仓库：仅持久化别名，忽略 pinned（置顶按根组控制）。
        if let Some(a) = alias {
            let clean = a.trim().to_string();
            let key_id = path_compare_key(&key);
            let stale: Vec<String> = guard
                .state
                .nested_aliases
                .keys()
                .filter(|k| path_compare_key(k) == key_id)
                .cloned()
                .collect();
            for k in stale {
                guard.state.nested_aliases.remove(&k);
            }
            if !clean.is_empty() {
                guard.state.nested_aliases.insert(key, clean);
            }
            guard.save();
        }
        true
    }

    pub fn remove_repo(&self, canonical: &str) {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        let key = guard.resolve_stored_path(canonical);
        let key_id = path_compare_key(&key);
        guard.state.repo_entries.retain(|e| {
            path_compare_key(&e.path) != key_id && !is_strict_child_path(&key, &e.path)
        });
        let stale_keys: Vec<String> = guard
            .state
            .nested_aliases
            .keys()
            .filter(|k| path_compare_key(k) == key_id || is_strict_child_path(&key, k))
            .cloned()
            .collect();
        for k in stale_keys {
            guard.state.nested_aliases.remove(&k);
        }
        let active = guard.state.active_repo.clone();
        if !active.is_empty()
            && (path_compare_key(&active) == key_id || is_strict_child_path(&key, &active))
        {
            let ordered = sort_entries(guard.state.repo_entries.clone());
            guard.state.active_repo = resolve_valid_active_repo(&ordered, "");
        }
        guard.save();
    }

    pub fn prune_missing_repos(&self) -> usize {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        let before = guard.state.repo_entries.len();
        guard
            .state
            .repo_entries
            .retain(|e| Path::new(&e.path).exists());
        guard.reconcile_active_repo(false);
        let removed = before.saturating_sub(guard.state.repo_entries.len());
        if removed > 0 {
            guard.save();
        }
        removed
    }

    pub fn scan_git_repos(&self, root_dir: &str, max_depth: usize) -> Result<(String, Vec<ScannedRepo>), GitError> {
        let trimmed = root_dir.trim().trim_matches(|c| c == '"' || c == '\'');
        if trimmed.is_empty() {
            return Err(GitError::simple("empty-scan-dir", "扫描目录不能为空"));
        }
        let Ok(root) = canonicalize_str(trimmed) else {
            return Err(GitError::simple(
                "path-not-accessible",
                format!("目录不存在或无法访问：{}", trimmed),
            ));
        };
        if !Path::new(&root).is_dir() {
            return Err(GitError::simple("not-directory", "所选路径不是目录"));
        }

        let existing: HashSet<String> = {
            let mut guard = self.inner.lock().unwrap();
            guard.sync_if_newer();
            guard
                .state
                .repo_entries
                .iter()
                .map(|e| e.path.clone())
                .collect()
        };

        let mut found = Vec::new();
        let mut visited = HashSet::new();
        walk_scan_dir(
            Path::new(&root),
            0,
            max_depth,
            &existing,
            &mut visited,
            &mut found,
        );
        found.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.name.cmp(&b.name)));
        Ok((root, found))
    }

    pub fn discover_nested_repos(&self, max_depth: usize) -> Vec<NestedRepo> {
        let depth_limit = if (1..=5).contains(&max_depth) {
            max_depth
        } else {
            3
        };
        let roots: Vec<String> = {
            let mut guard = self.inner.lock().unwrap();
            guard.sync_if_newer();
            guard
                .state
                .repo_entries
                .iter()
                .map(|e| e.path.clone())
                .filter(|p| Path::new(p).is_dir())
                .collect()
        };
        if roots.is_empty() {
            return Vec::new();
        }

        let mut found: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for root in &roots {
            let mut visited = HashSet::new();
            collect_nested_repos(
                Path::new(root),
                0,
                depth_limit,
                &path_compare_key(root),
                &mut visited,
                &mut found,
                &mut seen,
            );
        }

        let mut pool: Vec<String> = roots.clone();
        for f in &found {
            let fk = path_compare_key(f);
            if !pool.iter().any(|p| path_compare_key(p) == fk) {
                pool.push(f.clone());
            }
        }

        let mut out = Vec::new();
        for path in found {
            let path_key = path_compare_key(&path);
            let mut best: Option<(usize, String)> = None;
            for candidate in &pool {
                let cand_key = path_compare_key(candidate);
                if cand_key == path_key {
                    continue;
                }
                if is_strict_child_path(candidate, &path) {
                    let len = cand_key.len();
                    if best.as_ref().map(|(l, _)| len > *l).unwrap_or(true) {
                        best = Some((len, candidate.clone()));
                    }
                }
            }
            let Some((_, parent_path)) = best else {
                continue;
            };
            let relative_path = relative_path_under(&parent_path, &path);
            out.push(NestedRepo {
                path,
                parent_path,
                relative_path,
            });
        }
        out.sort_by(|a, b| {
            path_compare_key(&a.path)
                .cmp(&path_compare_key(&b.path))
                .then_with(|| a.path.cmp(&b.path))
        });
        out
    }

    pub async fn summarize_repos(
        &self,
        runner: &GitRunner,
        target_paths: Option<Vec<String>>,
    ) -> HashMap<String, RepoSummary> {
        let paths = match target_paths {
            Some(list) if !list.is_empty() => list,
            _ => {
                let mut seen = HashSet::new();
                let mut all = Vec::new();
                let entries_paths: Vec<String> = {
                    let mut guard = self.inner.lock().unwrap();
                    guard.sync_if_newer();
                    guard
                        .state
                        .repo_entries
                        .iter()
                        .map(|e| e.path.clone())
                        .collect()
                };
                for p in entries_paths {
                    if seen.insert(path_compare_key(&p)) {
                        all.push(p);
                    }
                }
                for nested in self.discover_nested_repos(3) {
                    if seen.insert(path_compare_key(&nested.path)) {
                        all.push(nested.path);
                    }
                }
                all
            }
        };

        let mut out = HashMap::new();
        for p in paths {
            let path_obj = Path::new(&p);
            if !path_obj.exists() {
                out.insert(
                    p.clone(),
                    RepoSummary {
                        path: p,
                        exists: false,
                        is_git: false,
                        branch: String::new(),
                        changed_count: 0,
                    },
                );
                continue;
            }
            if !path_obj.join(".git").exists() {
                let top = runner.run(&["rev-parse", "--is-inside-work-tree"], &p).await;
                if top.exit_code != Some(0) {
                    out.insert(
                        p.clone(),
                        RepoSummary {
                            path: p,
                            exists: true,
                            is_git: false,
                            branch: String::new(),
                            changed_count: 0,
                        },
                    );
                    continue;
                }
            }

            let (br_run, st_run) = tokio::join!(
                runner.run(&["symbolic-ref", "--quiet", "--short", "HEAD"], &p),
                runner.run(&["status", "--porcelain", "--untracked-files=all"], &p),
            );
            let mut branch = if br_run.exit_code == Some(0) {
                br_run.stdout.trim().to_string()
            } else {
                String::new()
            };
            if branch.is_empty() {
                let head_run = runner.run(&["rev-parse", "--short", "HEAD"], &p).await;
                if head_run.exit_code == Some(0) {
                    branch = format!("@{}", head_run.stdout.trim());
                }
            }
            let changed_count = if st_run.exit_code == Some(0) {
                st_run
                    .stdout
                    .lines()
                    .filter(|l| !l.trim().is_empty())
                    .count()
            } else {
                0
            };
            out.insert(
                p.clone(),
                RepoSummary {
                    path: p,
                    exists: true,
                    is_git: true,
                    branch,
                    changed_count,
                },
            );
        }
        out
    }

    pub fn save_window_state_value(&self, incoming: &Value) -> bool {
        let Some(obj) = incoming.as_object() else {
            return false;
        };
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        let prev = guard.state.window_state.clone();
        let next = if obj.get("maximized").and_then(|v| v.as_bool()) == Some(true) {
            WindowState {
                width: prev.as_ref().map(|p| p.width).unwrap_or(1360),
                height: prev.as_ref().map(|p| p.height).unwrap_or(860),
                x: prev.as_ref().and_then(|p| p.x),
                y: prev.as_ref().and_then(|p| p.y),
                maximized: Some(true),
            }
        } else {
            let Some(sanitized) = sanitize_window_state_value(incoming) else {
                return false;
            };
            sanitized
        };
        self.save_window_state_locked(&mut guard, next)
    }

    pub fn save_window_state_struct(&self, incoming: WindowState) -> bool {
        let Some(sanitized) = sanitize_window_state_struct(&incoming) else {
            return false;
        };
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        self.save_window_state_locked(&mut guard, sanitized)
    }

    fn save_window_state_locked(&self, guard: &mut StoreInner, next: WindowState) -> bool {
        if let Some(prev) = &guard.state.window_state {
            if prev.width == next.width
                && prev.height == next.height
                && prev.x == next.x
                && prev.y == next.y
                && (prev.maximized == Some(true)) == (next.maximized == Some(true))
            {
                return true;
            }
        }
        guard.state.window_state = Some(next);
        guard.save();
        true
    }

    pub fn get_ai_models(&self) -> Vec<AiModelConfig> {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        guard.state.ai_models.clone()
    }

    pub fn save_ai_models(&self, incoming: Vec<AiModelInput>) {
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        let prev_by_id: HashMap<String, AiModelConfig> = guard
            .state
            .ai_models
            .iter()
            .map(|m| (m.id.clone(), m.clone()))
            .collect();

        let now = now_millis();
        let mut next = Vec::new();
        for item in incoming {
            let base_url = item.base_url.unwrap_or_default().trim().to_string();
            let model = item.model.unwrap_or_default().trim().to_string();
            if base_url.is_empty() || model.is_empty() {
                continue;
            }
            let id = item
                .id
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("{}-{}", now, next.len()));
            let prev = prev_by_id.get(&id);
            let raw_key = item.api_key.unwrap_or_default().trim().to_string();
            let api_key = if !raw_key.is_empty() {
                raw_key
            } else if item.keep_existing_key == Some(true) {
                prev.map(|p| p.api_key.clone()).unwrap_or_default()
            } else {
                String::new()
            };
            let name = item
                .name
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let reasoning_effort = item
                .reasoning_effort
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            next.push(AiModelConfig {
                id,
                name,
                base_url,
                api_key,
                model,
                reasoning_effort,
            });
        }
        guard.state.ai_models = next;
        guard.save();
    }

    pub fn require_workspace(&self, path: &str) -> Result<String, GitError> {
        let Ok(canonical) = canonicalize_str(path) else {
            return Err(GitError::simple(
                "workspace-unknown",
                "path does not resolve on disk",
            ));
        };
        let mut guard = self.inner.lock().unwrap();
        guard.sync_if_newer();
        if guard.state.repo_entries.iter().any(|e| e.path == canonical)
            || is_nested_repo_candidate(&guard.state.repo_entries, &canonical)
        {
            Ok(canonical)
        } else {
            Err(GitError::simple(
                "workspace-unknown",
                "path is not an opened repository",
            ))
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn collect_nested_repos(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    root_key: &str,
    visited: &mut HashSet<String>,
    found: &mut Vec<String>,
    seen: &mut HashSet<String>,
) {
    if depth >= max_depth {
        return;
    }
    let dir_key = path_compare_key(&normalize_path_str(dir));
    if !visited.insert(dir_key) {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP_SCAN_DIRS.contains(&name.as_str()) {
            continue;
        }
        let child_path = normalize_path_str(&entry.path());
        let child_key = path_compare_key(&child_path);
        if child_key == root_key {
            continue;
        }
        if entry.path().join(".git").exists() && seen.insert(child_key) {
            found.push(child_path);
        }
        collect_nested_repos(
            &entry.path(),
            depth + 1,
            max_depth,
            root_key,
            visited,
            found,
            seen,
        );
    }
}

fn walk_scan_dir(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    existing: &HashSet<String>,
    visited: &mut HashSet<String>,
    found: &mut Vec<ScannedRepo>,
) {
    let dir_str = normalize_path_str(dir);
    if !visited.insert(dir_str.clone()) {
        return;
    }
    if dir.join(".git").exists() {
        let name = dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| dir_str.clone());
        let already_added = existing.contains(&dir_str);
        found.push(ScannedRepo {
            path: dir_str,
            name,
            already_added,
        });
        // 不再早退：继续向下发现嵌套子仓库。
    }
    if depth >= max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP_SCAN_DIRS.contains(&name.as_str()) {
            continue;
        }
        walk_scan_dir(&entry.path(), depth + 1, max_depth, existing, visited, found);
    }
}
