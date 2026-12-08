use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use reqwest::Client;
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tokio::sync::Notify;

use crate::git_service::GitService;
use crate::models::{AiModelConfig, GenerateStreamFrame, GeneratedMessageValue, GitError};

const DIFF_CAP_CHARS: usize = 24_000;
const MESSAGE_CAP_CHARS: usize = 2_000;
const REASON_CAP_CHARS: usize = 160;
const TIMEOUT_SECS: u64 = 60;

fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .timeout(Duration::from_secs(TIMEOUT_SECS))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

pub struct AiAbortRegistry {
    tokens: Mutex<HashMap<String, Arc<Notify>>>,
}

impl AiAbortRegistry {
    pub fn new() -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
        }
    }

    pub fn register(&self, op_id: &str) -> Arc<Notify> {
        let notify = Arc::new(Notify::new());
        self.tokens
            .lock()
            .unwrap()
            .insert(op_id.to_string(), Arc::clone(&notify));
        notify
    }

    pub fn remove(&self, op_id: &str) {
        self.tokens.lock().unwrap().remove(op_id);
    }

    pub fn cancel(&self, op_id: &str) -> bool {
        if let Some(n) = self.tokens.lock().unwrap().remove(op_id) {
            n.notify_waiters();
            true
        } else {
            false
        }
    }
}

pub fn build_commit_prompts(lang: &str, subjects: &[String], diff: &str) -> (String, String) {
    let common_rules = [
        "Describe what the change actually does, not that files were edited. Never invent work that the diff does not show.",
        "Return ONLY the commit message as plain text: no quotes, no Markdown code fences, no explanation, no trailing commentary.",
        "Use a single line unless the change genuinely needs a body; if it does, separate the subject from the body with one blank line.",
    ]
    .join("\n");

    if lang == "en" {
        let system = format!(
            "You write one git commit message for a staged change set.\nWrite the commit subject description and any body strictly in concise English.\nFollow Conventional Commits prefixes (e.g. feat/fix/refactor/docs/chore/style/perf/test/build) and match only the prefix convention and granularity of the recent commit subjects you are given; always output in English even if recent commits are in another language.\n{}",
            common_rules
        );
        let history_block = if subjects.is_empty() {
            "This repository has no earlier commits to imitate.".to_string()
        } else {
            let list = subjects
                .iter()
                .map(|s| format!("- {}", s))
                .collect::<Vec<_>>()
                .join("\n");
            format!(
                "Recent commit subjects in this repository (match prefix style and granularity; output strictly in English):\n{}",
                list
            )
        };
        let user = format!(
            "{}\n\nStaged changes (git diff --cached):\n{}",
            history_block, diff
        );
        return (system, user);
    }

    let system = format!(
        "You write one git commit message for a staged change set.\nWrite the commit subject description and any body strictly in Simplified Chinese (简体中文).\nKeep Conventional Commits type/scope prefixes (e.g. feat/fix/refactor/docs/chore/style/perf/test/build) and technical identifiers or file paths in English as standard: `<type>(<scope>): <简体中文描述>` or `<type>: <简体中文描述>`.\nMatch only the prefix convention and granularity of the recent commit subjects you are given; DO NOT imitate their language if they are in English—always write the description in Simplified Chinese.\n{}",
        common_rules
    );
    let history_block = if subjects.is_empty() {
        "当前仓库尚无历史提交记录。".to_string()
    } else {
        let list = subjects
            .iter()
            .map(|s| format!("- {}", s))
            .collect::<Vec<_>>()
            .join("\n");
        format!(
            "最近提交参考（仅参照类型前缀与粒度，禁止模仿英文，描述必须使用简体中文）：\n{}",
            list
        )
    };
    let user = format!(
        "{}\n\nOutput language requirement: Simplified Chinese (简体中文), e.g. `feat(ui): 优化提交列表宽度拖拽`.\n\n已暂存变更（git diff --cached）：\n{}",
        history_block, diff
    );
    (system, user)
}

fn clean_message(raw: &str) -> String {
    let mut text = raw.trim().to_string();
    if text.starts_with("```") {
        if let Some(nl) = text.find('\n') {
            let after_first = &text[nl + 1..];
            let stripped = after_first.trim_end();
            let stripped = stripped.strip_suffix("```").unwrap_or(stripped).trim();
            text = stripped.to_string();
        }
    }
    let text = text.trim_matches(|c| matches!(c, '"' | '\'' | '“' | '”' | '‘' | '’' | '`'));
    text.chars()
        .take(MESSAGE_CAP_CHARS)
        .collect::<String>()
        .trim()
        .to_string()
}

fn is_effort_rejection(msg: &str) -> bool {
    let low = msg.to_ascii_lowercase();
    let has_effort = low.contains("reasoning effort")
        || low.contains("reasoning_effort")
        || low.contains("thinking level");
    let has_reject = low.contains("not support") || low.contains("unsupported") || low.contains("invalid");
    has_effort && has_reject
}

fn strip_status_prefix(input: &str) -> &str {
    let mut rest = input.trim_start();
    if rest.starts_with("http://") || rest.starts_with("https://") {
        if let Some(ws) = rest.find(char::is_whitespace) {
            rest = rest[ws..].trim_start();
        }
    }
    if let Some(colon) = rest.find([':', '：']) {
        let head = &rest[..colon];
        if head.len() < 48 && head.split_whitespace().any(|w| w.len() == 3 && w.bytes().all(|b| b.is_ascii_digit())) {
            let candidate = rest[colon + 1..].trim();
            if !candidate.is_empty() {
                return candidate;
            }
        }
    }
    input.trim()
}

fn summarize_failure(raw: &str) -> String {
    let text = raw.trim();
    if text.is_empty() {
        return "unknown error".to_string();
    }

    fn walk(input: &str, depth: usize) -> String {
        if depth > 6 {
            return input.to_string();
        }
        let current = strip_status_prefix(input);
        if current.starts_with('{') || current.starts_with('[') {
            if let Ok(parsed) = serde_json::from_str::<Value>(current) {
                let candidate = parsed
                    .pointer("/displayMsg/en")
                    .or_else(|| parsed.pointer("/displayMsg/zh"))
                    .or_else(|| parsed.get("msg"))
                    .or_else(|| parsed.get("message"))
                    .or_else(|| parsed.pointer("/error/message"))
                    .or_else(|| parsed.pointer("/extError/message"))
                    .and_then(|v| v.as_str());
                if let Some(c) = candidate.filter(|s| !s.trim().is_empty()) {
                    return walk(c, depth + 1);
                }
                return current.to_string();
            }
        }
        if let Some(brace) = current.find('{') {
            if brace > 0 {
                return walk(&current[brace..], depth + 1);
            }
        }
        current.to_string()
    }

    let walked = walk(text, 0);
    let normalized = walked.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return "unknown error".to_string();
    }
    let count = normalized.chars().count();
    if count > REASON_CAP_CHARS {
        let prefix: String = normalized.chars().take(REASON_CAP_CHARS).collect();
        format!("{}…", prefix)
    } else {
        normalized
    }
}

pub fn resolve_chat_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let low = trimmed.to_ascii_lowercase();
    if low.ends_with("/chat/completions") {
        trimmed.to_string()
    } else if low.ends_with("/v1") {
        format!("{}/chat/completions", trimmed)
    } else {
        format!("{}/v1/chat/completions", trimmed)
    }
}

fn provider_host_label(candidate: &AiModelConfig, endpoint: &str) -> String {
    if let Some(name) = candidate.name.as_deref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        return name.to_string();
    }
    reqwest::Url::parse(endpoint)
        .ok()
        .and_then(|u| u.host_str().map(|s| s.to_string()))
        .unwrap_or_else(|| candidate.base_url.clone())
}

async fn call_openai_compat(
    candidate: &AiModelConfig,
    effort: Option<&str>,
    system_prompt: &str,
    user_prompt: &str,
    cancel: Option<&Arc<Notify>>,
) -> Result<String, String> {
    let endpoint = resolve_chat_endpoint(&candidate.base_url);
    let mut body = json!({
        "model": candidate.model,
        "temperature": 0.2,
        "stream": false,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });
    if let Some(eff) = effort.filter(|s| !s.is_empty()) {
        body["reasoning_effort"] = Value::String(eff.to_string());
    }

    let mut req = http_client()
        .post(&endpoint)
        .header("content-type", "application/json");
    if !candidate.api_key.trim().is_empty() {
        req = req.header("authorization", format!("Bearer {}", candidate.api_key.trim()));
    }

    let send_fut = req.json(&body).send();
    let res = if let Some(notify) = cancel {
        tokio::select! {
            r = send_fut => r,
            _ = notify.notified() => return Err("__CANCELLED__".to_string()),
        }
    } else {
        send_fut.await
    };

    let response = res.map_err(|e| e.to_string())?;
    let status = response.status();
    let raw_text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let snippet = if raw_text.trim().is_empty() {
            status.canonical_reason().unwrap_or("error").to_string()
        } else {
            raw_text
        };
        return Err(format!("http {}: {}", status.as_u16(), snippet));
    }

    let parsed: Value = serde_json::from_str(&raw_text).map_err(|e| e.to_string())?;
    if let Some(err_msg) = parsed.pointer("/error/message").and_then(|v| v.as_str()) {
        return Err(err_msg.to_string());
    }
    let content = parsed
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Ok(content)
}

pub async fn test_ai_model(candidate: &AiModelConfig) -> (bool, String) {
    match call_openai_compat(
        candidate,
        candidate.reasoning_effort.as_deref(),
        "Reply concisely.",
        "Reply with OK only.",
        None,
    )
    .await
    {
        Ok(text) => {
            let clean = clean_message(&text);
            (true, if clean.is_empty() { "OK".to_string() } else { clean })
        }
        Err(err) => (false, summarize_failure(&err)),
    }
}

pub async fn generate_commit_message(
    models: Vec<AiModelConfig>,
    service: &GitService,
    root: &str,
    lang: &str,
    channel: &Channel<GenerateStreamFrame>,
    cancel: Arc<Notify>,
) {
    let send = |frame: GenerateStreamFrame| {
        let _ = channel.send(frame);
    };

    if models.is_empty() {
        send(GenerateStreamFrame::Done {
            value: None,
            error: Some(GitError::simple(
                "no-model",
                "尚未配置 AI 模型，请先点击顶部「AI 模型」完成配置。",
            )),
        });
        return;
    }

    let staged = match service.staged_context(root).await {
        Ok(ctx) => ctx,
        Err(err) => {
            send(GenerateStreamFrame::Done {
                value: None,
                error: Some(err),
            });
            return;
        }
    };
    let (raw_diff, subjects) = staged;
    if raw_diff.trim().is_empty() {
        send(GenerateStreamFrame::Done {
            value: None,
            error: Some(GitError::simple("empty-stage", "nothing is staged")),
        });
        return;
    }

    let diff = if raw_diff.chars().count() > DIFF_CAP_CHARS {
        let head: String = raw_diff.chars().take(DIFF_CAP_CHARS).collect();
        format!("{}\n... (diff truncated)", head)
    } else {
        raw_diff
    };
    let (system_prompt, user_prompt) = build_commit_prompts(lang, &subjects, &diff);

    let total = models.len();
    let mut attempts = Vec::new();

    for (idx, candidate) in models.iter().enumerate() {
        let next = models.get(idx + 1);
        let endpoint = resolve_chat_endpoint(&candidate.base_url);
        let provider_label = provider_host_label(candidate, &endpoint);

        send(GenerateStreamFrame::Attempt {
            index: idx + 1,
            total,
            provider: provider_label.clone(),
            model: candidate.model.clone(),
            reasoning_effort: candidate.reasoning_effort.clone(),
        });

        let mut res = call_openai_compat(
            candidate,
            candidate.reasoning_effort.as_deref(),
            &system_prompt,
            &user_prompt,
            Some(&cancel),
        )
        .await;

        if matches!(res, Err(ref e) if e == "__CANCELLED__") {
            send(GenerateStreamFrame::Done {
                value: None,
                error: Some(GitError::simple("cancelled", "request cancelled")),
            });
            return;
        }

        if let Err(ref failure) = res {
            if let Some(eff) = candidate
                .reasoning_effort
                .as_deref()
                .filter(|s| !s.is_empty())
            {
                if is_effort_rejection(failure) {
                    send(GenerateStreamFrame::EffortRetry {
                        index: idx + 1,
                        provider: provider_label.clone(),
                        model: candidate.model.clone(),
                        dropped_effort: eff.to_string(),
                    });
                    res = call_openai_compat(
                        candidate,
                        None,
                        &system_prompt,
                        &user_prompt,
                        Some(&cancel),
                    )
                    .await;
                    if matches!(res, Err(ref e) if e == "__CANCELLED__") {
                        send(GenerateStreamFrame::Done {
                            value: None,
                            error: Some(GitError::simple("cancelled", "request cancelled")),
                        });
                        return;
                    }
                }
            }
        }

        let next_provider = next.map(|n| n.name.clone().unwrap_or_else(|| n.base_url.clone()));
        let next_model = next.map(|n| n.model.clone());

        match res {
            Err(failure) => {
                let reason = summarize_failure(&failure);
                attempts.push(format!("{}/{}: {}", provider_label, candidate.model, reason));
                send(GenerateStreamFrame::Fallback {
                    index: idx + 1,
                    total,
                    provider: provider_label,
                    model: candidate.model.clone(),
                    reason,
                    detail: Some(failure),
                    next_provider,
                    next_model,
                });
            }
            Ok(raw_text) => {
                let msg = clean_message(&raw_text);
                if !msg.is_empty() {
                    send(GenerateStreamFrame::Done {
                        value: Some(GeneratedMessageValue { message: msg }),
                        error: None,
                    });
                    return;
                }
                let reason = "the model returned an empty message".to_string();
                attempts.push(format!("{}/{}: {}", provider_label, candidate.model, reason));
                send(GenerateStreamFrame::Fallback {
                    index: idx + 1,
                    total,
                    provider: provider_label,
                    model: candidate.model.clone(),
                    reason,
                    detail: None,
                    next_provider,
                    next_model,
                });
            }
        }
    }

    let message = if attempts.is_empty() {
        "all fallback models failed".to_string()
    } else {
        format!("所有托底模型均失败（共 {} 个，详见上方逐条记录）", attempts.len())
    };
    send(GenerateStreamFrame::Done {
        value: None,
        error: Some(GitError::simple("generate-failed", message)),
    });
}
