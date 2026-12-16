use std::collections::HashMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remotes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_remote: Option<String>,
}

impl GitError {
    pub fn simple(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            branch: None,
            remotes: None,
            default_remote: None,
        }
    }
}

pub fn ok_val<T: Serialize>(value: T) -> Value {
    json!({ "ok": true, "value": value })
}

pub fn err_git(error: GitError) -> Value {
    json!({ "ok": false, "error": error })
}

pub fn err_val(code: impl Into<String>, message: impl Into<String>) -> Value {
    err_git(GitError::simple(code, message))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffScope {
    Worktree,
    Staged,
    Unstaged,
}

impl DiffScope {
    pub fn from_opt(raw: Option<&str>) -> Self {
        match raw {
            Some("staged") => Self::Staged,
            Some("unstaged") => Self::Unstaged,
            _ => Self::Worktree,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRow {
    pub name: String,
    pub sha: String,
    pub date: String,
    pub subject: String,
    pub author: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ahead: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub behind: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchesView {
    pub repo: String,
    pub current: String,
    pub local: Vec<BranchRow>,
    pub remote: Vec<BranchRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphCommit {
    pub sha: String,
    pub parents: Vec<String>,
    pub author: String,
    pub date: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphView {
    pub repo: String,
    pub current: String,
    pub commits: Vec<GraphCommit>,
    pub tips: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpResult {
    pub ok: bool,
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GitError>,
}

impl OpResult {
    pub fn ok(output: impl Into<String>) -> Self {
        Self { ok: true, output: output.into(), error: None }
    }

    pub fn fail(output: impl Into<String>, error: GitError) -> Self {
        Self { ok: false, output: output.into(), error: Some(error) }
    }

    pub fn into_envelope(self) -> Value {
        if self.ok {
            ok_val(self)
        } else {
            err_git(self.error.unwrap_or_else(|| GitError::simple("internal", "operation failed")))
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNumstat {
    pub insertions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStatusEntry {
    pub path: String,
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStatusView {
    pub workspace: String,
    pub toplevel: String,
    pub entries: Vec<FileStatusEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileRead {
    pub ok: bool,
    pub text: String,
    pub bytes: u64,
    pub binary: bool,
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GitError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileItem {
    pub path: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub added: usize,
    pub deleted: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetailTotals {
    pub added: usize,
    pub deleted: usize,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub sha: String,
    pub subject: String,
    pub body: String,
    pub author_name: String,
    pub author_email: String,
    pub date: String,
    pub parents: Vec<String>,
    pub files: Vec<CommitFileItem>,
    pub totals: CommitDetailTotals,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileDiffResult {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub old_content: String,
    pub new_content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub binary: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelConfig {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelSnapshot {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub base_url: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
    pub has_api_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoEntry {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pinned: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    pub path: String,
    pub exists: bool,
    pub is_git: bool,
    pub branch: String,
    pub changed_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NestedRepo {
    pub path: String,
    pub parent_path: String,
    pub relative_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedRepo {
    pub path: String,
    pub name: String,
    pub already_added: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<i32>,
    pub width: i32,
    pub height: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maximized: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfigSnapshot {
    pub repos: Vec<String>,
    pub repo_entries: Vec<RepoEntry>,
    pub active_repo: String,
    #[serde(default)]
    pub nested_aliases: HashMap<String, String>,
    pub ai_models: Vec<AiModelSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_state: Option<WindowState>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum GenerateStreamFrame {
    Attempt {
        index: usize,
        total: usize,
        provider: String,
        model: String,
        #[serde(rename = "reasoningEffort", skip_serializing_if = "Option::is_none")]
        reasoning_effort: Option<String>,
    },
    Fallback {
        index: usize,
        total: usize,
        provider: String,
        model: String,
        reason: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
        #[serde(rename = "nextProvider", skip_serializing_if = "Option::is_none")]
        next_provider: Option<String>,
        #[serde(rename = "nextModel", skip_serializing_if = "Option::is_none")]
        next_model: Option<String>,
    },
    EffortRetry {
        index: usize,
        provider: String,
        model: String,
        #[serde(rename = "droppedEffort")]
        dropped_effort: String,
    },
    Done {
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<GeneratedMessageValue>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<GitError>,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct GeneratedMessageValue {
    pub message: String,
}
