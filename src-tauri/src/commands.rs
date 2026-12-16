use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::ai_commit::{generate_commit_message, test_ai_model};
use crate::config_store::AiModelInput;
use crate::models::{err_git, err_val, ok_val, AiModelConfig, DiffScope, GenerateStreamFrame, GitError};
use crate::window_state::rescue_window;
use crate::AppState;

fn field_str<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    payload
        .get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
}

fn bad_request() -> Value {
    err_val("internal", "malformed request")
}

#[tauri::command]
pub async fn rpc(
    route: String,
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if route.starts_with("/api/") {
        return Ok(handle_api_route(&route, payload, app, &state).await);
    }
    if route.starts_with("/git-panel/") {
        return Ok(handle_git_route(&route, payload, app, &state).await);
    }
    Ok(err_val("internal", format!("unknown route {}", route)))
}

#[tauri::command]
pub async fn generate_commit_stream(
    path: String,
    lang: Option<String>,
    op_id: String,
    on_event: Channel<GenerateStreamFrame>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let cancel = state.ai_aborts.register(&op_id);
    let models = state.store.get_ai_models();
    let lang_str = if lang.as_deref() == Some("en") { "en" } else { "zh" };
    generate_commit_message(models, &state.service, &path, lang_str, &on_event, cancel).await;
    state.ai_aborts.remove(&op_id);
    Ok(())
}

#[tauri::command]
pub fn cancel_ai_stream(op_id: String, state: State<'_, AppState>) -> bool {
    state.ai_aborts.cancel(&op_id)
}

async fn handle_api_route(
    route: &str,
    payload: Value,
    app: AppHandle,
    state: &AppState,
) -> Value {
    match route {
        "/api/repos/state" => ok_val(state.store.get_snapshot()),
        "/api/repos/open" => {
            let Some(input_path) = field_str(&payload, "path") else {
                return bad_request();
            };
            match state.store.open_repo(input_path, true) {
                Ok(_) => ok_val(state.store.get_snapshot()),
                Err(e) => err_git(e),
            }
        }
        "/api/repos/select" => {
            let Some(input_path) = field_str(&payload, "path") else {
                return bad_request();
            };
            if !state.store.select_repo(input_path) {
                if let Err(e) = state.store.open_repo(input_path, true) {
                    return err_git(e);
                }
            }
            ok_val(state.store.get_snapshot())
        }
        "/api/repos/remove" => {
            let Some(input_path) = field_str(&payload, "path") else {
                return bad_request();
            };
            state.store.remove_repo(input_path);
            ok_val(state.store.get_snapshot())
        }
        "/api/repos/nested" => {
            let raw_depth = payload.get("maxDepth").and_then(|v| v.as_u64()).unwrap_or(3);
            let max_depth = if (1..=5).contains(&raw_depth) {
                raw_depth as usize
            } else {
                3
            };
            ok_val(state.store.discover_nested_repos(max_depth))
        }
        "/api/repos/pick" => {
            let snapshot = state.store.get_snapshot();
            let initial_dir = field_str(&payload, "initialDir")
                .map(|s| s.to_string())
                .unwrap_or(snapshot.active_repo);
            let title = field_str(&payload, "title").unwrap_or("选择 Git 仓库目录");
            let picked = state
                .picker
                .pick_directory(&app, Some(&initial_dir), title)
                .await;
            if picked.cancelled {
                let mut val = json!({
                    "cancelled": true,
                    "snapshot": state.store.get_snapshot(),
                });
                if let Some(err) = picked.error {
                    val["error"] = Value::String(err);
                }
                if let Some(code) = picked.error_code {
                    val["errorCode"] = Value::String(code);
                }
                return ok_val(val);
            }
            let picked_path = picked.path.unwrap_or_default();
            match state.store.open_repo(&picked_path, true) {
                Ok(canonical) => ok_val(json!({
                    "cancelled": false,
                    "path": canonical,
                    "snapshot": state.store.get_snapshot(),
                })),
                Err(e) => err_git(e),
            }
        }
        "/api/repos/scan" => {
            let title = field_str(&payload, "title").unwrap_or("选择要扫描 Git 仓库的父目录");
            let target_dir = if let Some(dir) = field_str(&payload, "dir") {
                dir.to_string()
            } else {
                let active = state.store.get_snapshot().active_repo;
                let picked = state.picker.pick_directory(&app, Some(&active), title).await;
                if picked.cancelled {
                    let mut val = json!({
                        "cancelled": true,
                        "root": "",
                        "repos": [],
                    });
                    if let Some(err) = picked.error {
                        val["error"] = Value::String(err);
                    }
                    if let Some(code) = picked.error_code {
                        val["errorCode"] = Value::String(code);
                    }
                    return ok_val(val);
                }
                picked.path.unwrap_or_default()
            };
            let raw_depth = payload
                .get("maxDepth")
                .and_then(|v| v.as_u64())
                .unwrap_or(3) as usize;
            let max_depth = if (1..=5).contains(&raw_depth) {
                raw_depth
            } else {
                3
            };
            match state.store.scan_git_repos(&target_dir, max_depth) {
                Ok((root, repos)) => ok_val(json!({
                    "cancelled": false,
                    "root": root,
                    "repos": repos,
                })),
                Err(e) => err_git(e),
            }
        }
        "/api/repos/batch-add" => {
            let Some(arr) = payload.get("paths").and_then(|v| v.as_array()) else {
                return bad_request();
            };
            let clean: Vec<String> = arr
                .iter()
                .filter_map(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .collect();
            let (added, failed) = state.store.batch_add_repos(&clean);
            ok_val(json!({
                "added": added,
                "failed": failed,
                "snapshot": state.store.get_snapshot(),
            }))
        }
        "/api/repos/update" => {
            let Some(input_path) = field_str(&payload, "path") else {
                return bad_request();
            };
            let alias = payload
                .get("alias")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let pinned = payload.get("pinned").and_then(|v| v.as_bool());
            state.store.update_repo(input_path, alias, pinned);
            ok_val(state.store.get_snapshot())
        }
        "/api/repos/prune" => {
            let removed = state.store.prune_missing_repos();
            ok_val(json!({
                "removed": removed,
                "snapshot": state.store.get_snapshot(),
            }))
        }
        "/api/repos/summary" => {
            let paths = payload
                .get("paths")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| s.to_string())
                        .collect::<Vec<_>>()
                });
            let summaries = state
                .store
                .summarize_repos(&state.service.runner, paths)
                .await;
            ok_val(summaries)
        }
        "/api/window/state" => {
            state.store.save_window_state_value(&payload);
            ok_val(state.store.get_snapshot().window_state)
        }
        "/api/window/rescue" => {
            let x = payload
                .get("x")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite())
                .map(|n| n.round() as i32)
                .unwrap_or(80);
            let y = payload
                .get("y")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite())
                .map(|n| n.round() as i32)
                .unwrap_or(60);
            let w = payload
                .get("width")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite())
                .map(|n| n.round() as i32);
            let h = payload
                .get("height")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite())
                .map(|n| n.round() as i32);
            let (moved, window_state) = rescue_window(&app, &state.store, x, y, w, h);
            ok_val(json!({ "moved": moved, "windowState": window_state }))
        }
        "/api/server/restart" => {
            let app_clone = app.clone();
            let runner_clone = Arc::clone(&state.service.runner);
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(60)).await;
                runner_clone.cancel_all();
                app_clone.restart();
            });
            ok_val(json!({ "restarting": true }))
        }
        "/api/server/shutdown" => {
            let app_clone = app.clone();
            let runner_clone = Arc::clone(&state.service.runner);
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(60)).await;
                runner_clone.cancel_all();
                app_clone.exit(0);
            });
            ok_val(json!({ "stopping": true }))
        }
        "/api/ai/save" => {
            let Some(arr) = payload.get("models") else {
                return bad_request();
            };
            let Ok(models) = serde_json::from_value::<Vec<AiModelInput>>(arr.clone()) else {
                return bad_request();
            };
            state.store.save_ai_models(models);
            ok_val(state.store.get_snapshot())
        }
        "/api/ai/test" => {
            let Some(base_url) = payload.get("baseUrl").and_then(|v| v.as_str()) else {
                return bad_request();
            };
            let Some(model) = payload.get("model").and_then(|v| v.as_str()) else {
                return bad_request();
            };
            let id = payload
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("test")
                .to_string();
            let keep_existing = payload
                .get("keepExistingKey")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let raw_key = payload
                .get("apiKey")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let saved_key = if !raw_key.is_empty() {
                raw_key
            } else if keep_existing {
                state
                    .store
                    .get_ai_models()
                    .into_iter()
                    .find(|m| m.id == id)
                    .map(|m| m.api_key)
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let candidate = AiModelConfig {
                id,
                name: payload
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                base_url: base_url.to_string(),
                api_key: saved_key,
                model: model.to_string(),
                reasoning_effort: payload
                    .get("reasoningEffort")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            };
            let (ok, message) = test_ai_model(&candidate).await;
            if ok {
                ok_val(json!({ "ok": true, "message": message }))
            } else {
                err_val("ai-test-failed", message)
            }
        }
        _ => err_val("internal", format!("unknown route {}", route)),
    }
}

async fn handle_git_route(
    route: &str,
    payload: Value,
    app: AppHandle,
    state: &AppState,
) -> Value {
    let Some(root) = field_str(&payload, "path") else {
        return bad_request();
    };
    let svc = &state.service;

    match route {
        "/git-panel/current" => wrap_res(svc.current(root).await),
        "/git-panel/branches" => wrap_res(svc.branches(root).await),
        "/git-panel/graph" => wrap_res(svc.graph(root).await),
        "/git-panel/tree" => {
            let dir = payload.get("dir").and_then(|v| v.as_str()).unwrap_or("");
            wrap_res(svc.list_dir(root, dir).await)
        }
        "/git-panel/switch" => {
            let Some(branch) = field_str(&payload, "branch") else {
                return bad_request();
            };
            wrap_op(svc.switch_branch(root, branch).await)
        }
        "/git-panel/pull" => wrap_op(svc.pull(root).await),
        "/git-panel/fetch" => wrap_op(svc.fetch_all(root).await),
        "/git-panel/rename" => {
            let Some(branch) = field_str(&payload, "branch") else {
                return bad_request();
            };
            let Some(new_name) = field_str(&payload, "newName") else {
                return bad_request();
            };
            wrap_op(svc.rename_branch(root, branch, new_name).await)
        }
        "/git-panel/delete" => {
            let Some(branch) = field_str(&payload, "branch") else {
                return bad_request();
            };
            wrap_op(svc.delete_branch(root, branch).await)
        }
        "/git-panel/delete-remote" => {
            let Some(branch) = field_str(&payload, "branch") else {
                return bad_request();
            };
            wrap_op(svc.delete_remote_branch(root, branch).await)
        }
        "/git-panel/merge" => {
            let Some(branch) = field_str(&payload, "branch") else {
                return bad_request();
            };
            wrap_op(svc.merge_branch(root, branch).await)
        }
        "/git-panel/status" => wrap_res(svc.status(root).await),
        "/git-panel/commit" => {
            let Some(msg) = field_str(&payload, "message") else {
                return bad_request();
            };
            wrap_op(svc.commit(root, msg).await)
        }
        "/git-panel/push" => {
            let remote = field_str(&payload, "remote");
            let set_upstream = payload
                .get("setUpstream")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            wrap_op(svc.push(root, remote, set_upstream).await)
        }
        "/git-panel/sync" => wrap_op(svc.sync(root).await),
        "/git-panel/stash-list" => wrap_res(svc.stash_list(root).await),
        "/git-panel/stash-summary" => wrap_res(svc.stash_summary(root).await),
        "/git-panel/stash-push" => {
            let msg = field_str(&payload, "message");
            wrap_op(svc.stash_push(root, msg).await)
        }
        "/git-panel/stash-pop" => wrap_op(svc.stash_pop(root).await),
        "/git-panel/diff" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            let scope = DiffScope::from_opt(payload.get("scope").and_then(|v| v.as_str()));
            wrap_res(svc.diff_file(root, file, scope).await)
        }
        "/git-panel/diff-stat" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            let scope = DiffScope::from_opt(payload.get("scope").and_then(|v| v.as_str()));
            wrap_res(svc.diff_stat_of(root, file, scope).await)
        }
        "/git-panel/show-head" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            wrap_res(svc.show_head(root, file).await)
        }
        "/git-panel/show-index" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            wrap_res(svc.show_index(root, file).await)
        }
        "/git-panel/save-file" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            let Some(content) = payload.get("content").and_then(|v| v.as_str()) else {
                return bad_request();
            };
            wrap_op(svc.save_file(root, file, content).await)
        }
        "/git-panel/read-file" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            match svc.read_file(root, file).await {
                Ok(v) if v.ok => ok_val(v),
                Ok(v) => err_git(
                    v.error
                        .unwrap_or_else(|| GitError::simple("internal", "read failed")),
                ),
                Err(e) => err_git(e),
            }
        }
        "/git-panel/cancel" => {
            svc.runner.cancel_all();
            ok_val(json!({ "cancelled": true }))
        }
        "/git-panel/set-credential" => {
            let Some(host) = field_str(&payload, "host") else {
                return bad_request();
            };
            let Some(username) = field_str(&payload, "username") else {
                return bad_request();
            };
            let Some(password) = field_str(&payload, "password") else {
                return bad_request();
            };
            wrap_res(svc.set_credential(root, host, username, password).await)
        }
        "/git-panel/file-status" => wrap_res(svc.file_status(root).await),
        "/git-panel/stage" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            wrap_op(svc.stage_file(root, file).await)
        }
        "/git-panel/unstage" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            wrap_op(svc.unstage_file(root, file).await)
        }
        "/git-panel/discard" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            let untracked = payload
                .get("untracked")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            wrap_op(svc.discard_file(root, file, untracked).await)
        }
        "/git-panel/open-path" => {
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            let reveal = payload
                .get("reveal")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            wrap_op(svc.open_path(&app, root, file, reveal))
        }
        "/git-panel/cherry-pick" => {
            let Some(sha) = field_str(&payload, "sha") else {
                return bad_request();
            };
            wrap_op(svc.cherry_pick(root, sha).await)
        }
        "/git-panel/revert" => {
            let Some(sha) = field_str(&payload, "sha") else {
                return bad_request();
            };
            wrap_op(svc.revert_commit(root, sha).await)
        }
        "/git-panel/commit-detail" => {
            let Some(sha) = field_str(&payload, "sha") else {
                return bad_request();
            };
            wrap_res(svc.commit_detail(root, sha).await)
        }
        "/git-panel/commit-file-diff" => {
            let Some(sha) = field_str(&payload, "sha") else {
                return bad_request();
            };
            let Some(file) = field_str(&payload, "file") else {
                return bad_request();
            };
            let old_path = payload.get("oldPath").and_then(|v| v.as_str());
            wrap_res(svc.commit_file_diff(root, sha, file, old_path).await)
        }
        _ => err_val("internal", format!("unknown route {}", route)),
    }
}

fn wrap_res<T: serde::Serialize>(res: Result<T, GitError>) -> Value {
    match res {
        Ok(v) => ok_val(v),
        Err(e) => err_git(e),
    }
}

fn wrap_op(res: Result<crate::models::OpResult, GitError>) -> Value {
    match res {
        Ok(op) => op.into_envelope(),
        Err(e) => err_git(e),
    }
}
