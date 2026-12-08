use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::{Notify, Semaphore};

use crate::config_store::user_home_dir;

pub const OUTPUT_CAP_BYTES: usize = 1 << 20;
const MAX_CONCURRENT_LOCAL: usize = 3;

#[derive(Debug, Clone)]
pub struct GitRunResult {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

struct InFlightEntry {
    notify: Arc<Notify>,
}

pub struct GitRunner {
    local_sem: Semaphore,
    seq: AtomicU64,
    inflight: Mutex<HashMap<u64, InFlightEntry>>,
}

impl GitRunner {
    pub fn new() -> Self {
        Self {
            local_sem: Semaphore::new(MAX_CONCURRENT_LOCAL),
            seq: AtomicU64::new(1),
            inflight: Mutex::new(HashMap::new()),
        }
    }

    /// 中止当前全部在飞的 Git 进程（供前端「取消」按钮与退出前清理调用）。
    pub fn cancel_all(&self) {
        let entries: Vec<Arc<Notify>> = {
            let guard = self.inflight.lock().unwrap();
            guard.values().map(|e| Arc::clone(&e.notify)).collect()
        };
        for notify in entries {
            notify.notify_waiters();
        }
    }

    pub async fn run(&self, argv: &[&str], cwd: &str) -> GitRunResult {
        let owned: Vec<String> = argv.iter().map(|s| (*s).to_string()).collect();
        self.run_owned(&owned, cwd).await
    }

    pub async fn run_owned(&self, argv: &[String], cwd: &str) -> GitRunResult {
        let is_network = argv
            .iter()
            .any(|a| matches!(a.as_str(), "pull" | "fetch" | "push" | "clone"));
        let _permit = if !is_network {
            Some(self.local_sem.acquire().await.ok())
        } else {
            None
        };

        let home_dir = user_home_dir();
        let cred_path = home_dir.join(".git-credentials");
        let mut full_argv: Vec<String> = Vec::with_capacity(argv.len() + 4);
        if cred_path.exists() {
            let cred_arg = cred_path.to_string_lossy().replace('\\', "/");
            full_argv.push("-c".into());
            full_argv.push(format!("credential.helper=store --file={}", cred_arg));
            full_argv.push("-c".into());
            full_argv.push("credential.useHttpPath=false".into());
        }
        full_argv.extend(argv.iter().cloned());

        let mut cmd = Command::new("git");
        cmd.args(&full_argv)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
            if let Ok(up) = std::env::var("USERPROFILE") {
                if !up.is_empty() {
                    cmd.env("USERPROFILE", &up);
                    cmd.env("HOME", std::env::var("HOME").unwrap_or(up));
                }
            } else {
                let h = home_dir.to_string_lossy().into_owned();
                cmd.env("USERPROFILE", &h);
                cmd.env("HOME", &h);
            }
            if std::env::var_os("APPDATA").is_none() {
                cmd.env("APPDATA", home_dir.join("AppData").join("Roaming"));
            }
            if std::env::var_os("LOCALAPPDATA").is_none() {
                cmd.env("LOCALAPPDATA", home_dir.join("AppData").join("Local"));
            }
        }

        cmd.env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "never")
            .env("GCM_MODAL_PROMPT", "false")
            .env("LANGUAGE", "en")
            .env("LC_ALL", "en_US.UTF-8")
            .env("LANG", "en_US.UTF-8")
            .env("GIT_PAGER", "cat")
            .env("NO_PROXY", "*sjfood.us,localhost,127.0.0.1")
            .env("no_proxy", "*sjfood.us,localhost,127.0.0.1");

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                return GitRunResult {
                    exit_code: Some(1),
                    stdout: String::new(),
                    stderr: e.to_string(),
                };
            }
        };

        let id = self.seq.fetch_add(1, Ordering::Relaxed);
        let cancel_notify = Arc::new(Notify::new());
        {
            let mut guard = self.inflight.lock().unwrap();
            guard.insert(
                id,
                InFlightEntry {
                    notify: Arc::clone(&cancel_notify),
                },
            );
        }

        let stdout_pipe = child.stdout.take();
        let stderr_pipe = child.stderr.take();
        let out_handle = tokio::spawn(read_capped(stdout_pipe, OUTPUT_CAP_BYTES));
        let err_handle = tokio::spawn(read_capped(stderr_pipe, OUTPUT_CAP_BYTES));

        let timeout_ms = if is_network { 90_000 } else { 20_000 };
        let mut timed_out = false;
        let mut cancelled = false;

        let status = tokio::select! {
            res = child.wait() => res.ok(),
            _ = tokio::time::sleep(Duration::from_millis(timeout_ms)) => {
                timed_out = true;
                let _ = child.kill().await;
                let _ = child.wait().await;
                None
            }
            _ = cancel_notify.notified() => {
                cancelled = true;
                let _ = child.kill().await;
                let _ = child.wait().await;
                None
            }
        };

        {
            let mut guard = self.inflight.lock().unwrap();
            guard.remove(&id);
        }

        let stdout = out_handle.await.unwrap_or_default();
        let stderr = err_handle.await.unwrap_or_default();

        if timed_out {
            return GitRunResult {
                exit_code: Some(1),
                stdout,
                stderr: "E_TIMEOUT: operation timed out".to_string(),
            };
        }
        if cancelled {
            return GitRunResult {
                exit_code: Some(1),
                stdout,
                stderr: "operation cancelled".to_string(),
            };
        }

        let code = status.and_then(|s| s.code()).or(Some(1));
        if code != Some(0) {
            let trimmed_err = stderr.trim();
            let err_msg = if !trimmed_err.is_empty() {
                trimmed_err.to_string()
            } else {
                format!("git exited with code {}", code.unwrap_or(1))
            };
            GitRunResult {
                exit_code: code,
                stdout,
                stderr: err_msg,
            }
        } else {
            GitRunResult {
                exit_code: Some(0),
                stdout,
                stderr,
            }
        }
    }
}

async fn read_capped<R: tokio::io::AsyncRead + Unpin>(
    pipe: Option<R>,
    cap: usize,
) -> String {
    let Some(mut reader) = pipe else {
        return String::new();
    };
    let mut collected: Vec<u8> = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if collected.len() < cap {
                    let take = (cap - collected.len()).min(n);
                    collected.extend_from_slice(&buf[..take]);
                }
            }
        }
    }
    String::from_utf8_lossy(&collected).into_owned()
}
