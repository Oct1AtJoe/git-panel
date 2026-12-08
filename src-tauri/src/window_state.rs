use std::path::Path;
use std::sync::Arc;

use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::{oneshot, Mutex};

use crate::config_store::ConfigStore;
use crate::models::WindowState;

pub struct PickerOutcome {
    pub cancelled: bool,
    pub path: Option<String>,
    pub error: Option<String>,
    pub error_code: Option<String>,
}

/// 单实例互斥目录选择弹窗：避免连续点击弹出多个系统对话框。
pub struct PickerGuard {
    lock: Mutex<()>,
}

impl PickerGuard {
    pub fn new() -> Self {
        Self {
            lock: Mutex::new(()),
        }
    }

    pub async fn pick_directory(
        &self,
        app: &AppHandle,
        initial_dir: Option<&str>,
        title: &str,
    ) -> PickerOutcome {
        let Ok(_guard) = self.lock.try_lock() else {
            return PickerOutcome {
                cancelled: true,
                path: None,
                error: None,
                error_code: None,
            };
        };

        let mut builder = app.dialog().file().set_title(title);
        if let Some(dir) = initial_dir.filter(|s| !s.trim().is_empty()) {
            let p = Path::new(dir);
            if p.is_dir() {
                builder = builder.set_directory(p);
            }
        }

        let (tx, rx) = oneshot::channel();
        builder.pick_folder(move |folder| {
            let _ = tx.send(folder.map(|f| f.to_string()));
        });

        match rx.await {
            Ok(Some(picked)) if !picked.trim().is_empty() => PickerOutcome {
                cancelled: false,
                path: Some(picked),
                error: None,
                error_code: None,
            },
            Ok(_) => PickerOutcome {
                cancelled: true,
                path: None,
                error: None,
                error_code: None,
            },
            Err(e) => PickerOutcome {
                cancelled: true,
                path: None,
                error: Some(e.to_string()),
                error_code: Some("picker-failed".to_string()),
            },
        }
    }
}

fn is_rect_visible_on_monitors(
    win: &WebviewWindow,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) -> bool {
    let Ok(monitors) = win.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    for m in monitors {
        let scale = m.scale_factor();
        let pos = m.position().to_logical::<i32>(scale);
        let size = m.size().to_logical::<i32>(scale);
        let right = pos.x + size.width;
        let bottom = pos.y + size.height;
        // 至少留出 80x40 可抓区域在任一屏幕内
        let visible_x = x <= right - 80 && x + w >= pos.x + 80;
        let visible_y = y <= bottom - 40 && y + h >= pos.y + 40;
        if visible_x && visible_y {
            return true;
        }
    }
    false
}

/// 启动期定位并展现主窗：先设还原坐标与尺寸，再视状态最大化，最后 `.show()` 杜绝闪烁。
pub fn apply_initial_window_state(win: &WebviewWindow, saved: Option<&WindowState>) {
    if let Some(ws) = saved {
        let w = ws.width.clamp(360, 7680) as f64;
        let h = ws.height.clamp(260, 4320) as f64;
        let _ = win.set_size(LogicalSize::new(w, h));
        if let (Some(x), Some(y)) = (ws.x, ws.y) {
            if is_rect_visible_on_monitors(win, x, y, ws.width, ws.height) {
                let _ = win.set_position(LogicalPosition::new(f64::from(x), f64::from(y)));
            } else {
                let _ = win.center();
            }
        }
        if ws.maximized == Some(true) {
            let _ = win.maximize();
        }
    }
    let _ = win.show();
}

/// 离屏窗口救援：直接使用原生 WebviewWindow API 把窗口拉回可视工作区并持久化。
pub fn rescue_window(
    app: &AppHandle,
    store: &Arc<ConfigStore>,
    x: i32,
    y: i32,
    width: Option<i32>,
    height: Option<i32>,
) -> (bool, Option<WindowState>) {
    let Some(win) = app.get_webview_window("main") else {
        return (false, store.get_window_state());
    };
    let _ = win.unminimize();
    if let (Some(w), Some(h)) = (width, height) {
        let cw = w.clamp(360, 7680);
        let ch = h.clamp(260, 4320);
        let _ = win.set_size(LogicalSize::new(f64::from(cw), f64::from(ch)));
        let _ = win.set_position(LogicalPosition::new(f64::from(x), f64::from(y)));
        store.save_window_state_struct(WindowState {
            x: Some(x),
            y: Some(y),
            width: cw,
            height: ch,
            maximized: None,
        });
    } else {
        let _ = win.set_position(LogicalPosition::new(f64::from(x), f64::from(y)));
    }
    (true, store.get_window_state())
}
