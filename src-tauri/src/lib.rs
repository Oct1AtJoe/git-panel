pub mod ai_commit;
pub mod commands;
pub mod config_store;
pub mod git_runner;
pub mod git_service;
pub mod icon_protocol;
pub mod models;
pub mod window_state;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use tauri::{Emitter, Manager};

use ai_commit::AiAbortRegistry;
use config_store::ConfigStore;
use git_runner::GitRunner;
use git_service::GitService;
use window_state::PickerGuard;

pub struct AppState {
    pub store: Arc<ConfigStore>,
    pub service: Arc<GitService>,
    pub picker: Arc<PickerGuard>,
    pub ai_aborts: Arc<AiAbortRegistry>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = Arc::new(ConfigStore::new(None));
    let runner = Arc::new(GitRunner::new());
    let service = Arc::new(GitService::new(Arc::clone(&runner), Arc::clone(&store)));
    let picker = Arc::new(PickerGuard::new());
    let ai_aborts = Arc::new(AiAbortRegistry::new());

    if let Some(arg_path) = std::env::args().nth(1).filter(|s| !s.starts_with('-')) {
        let _ = store.open_repo(&arg_path, true);
    } else if store.get_snapshot().active_repo.is_empty() {
        if let Ok(cwd) = std::env::current_dir() {
            if cwd.join(".git").exists() {
                let _ = store.open_repo(&cwd.to_string_lossy(), true);
            }
        }
    }

    let store_setup = Arc::clone(&store);
    let runner_exit = Arc::clone(&runner);

    let app = tauri::Builder::default()
        .manage(AppState {
            store,
            service,
            picker,
            ai_aborts,
        })
        .register_uri_scheme_protocol("fileicons", |_ctx, request| {
            icon_protocol::handle_request(request)
        })
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(path_arg) = args.get(1).filter(|s| !s.starts_with('-')) {
                let state = app.state::<AppState>();
                if let Ok(canonical) = state.store.open_repo(path_arg, true) {
                    let _ = app.emit("git-panel://repo-opened", canonical);
                }
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::rpc,
            commands::generate_commit_stream,
            commands::cancel_ai_stream,
        ])
        .setup(move |app| {
            if let Some(win) = app.get_webview_window("main") {
                let ws = store_setup.get_window_state();
                window_state::apply_initial_window_state(&win, ws.as_ref());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |_handle, event| {
        if let tauri::RunEvent::Exit = event {
            runner_exit.cancel_all();
        }
    });
}
