use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::config_store::{canonicalize_str, ConfigStore};
use crate::git_runner::GitRunner;
use crate::git_service::GitService;
use crate::icon_protocol;
use crate::models::DiffScope;
use tauri::http::{Request, StatusCode};

fn make_temp_dir(name: &str) -> PathBuf {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("git_panel_rust_test_{}_{}", name, ts));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn git_cmd(dir: &PathBuf, args: &[&str]) {
    let status = Command::new("git")
        .args(args)
        .current_dir(dir)
        .status()
        .expect("git command failed to spawn");
    assert!(status.success(), "git {:?} failed", args);
}

#[test]
fn full_git_service_and_store_roundtrip() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let base = make_temp_dir("roundtrip");
    let repo_dir = base.join("sample-repo");
    fs::create_dir_all(repo_dir.join("src")).unwrap();

    fs::write(repo_dir.join("src").join("app.ts"), "line1\nline2\n").unwrap();
    fs::write(repo_dir.join("中文文件.txt"), "hello\n").unwrap();
    git_cmd(&repo_dir, &["init"]);
    git_cmd(&repo_dir, &["config", "user.email", "test@example.com"]);
    git_cmd(&repo_dir, &["config", "user.name", "Tester"]);
    git_cmd(&repo_dir, &["add", "."]);
    git_cmd(&repo_dir, &["commit", "-m", "init commit"]);

    let state_file = base.join("state.json");
    let store = Arc::new(ConfigStore::new(Some(state_file)));
    let runner = Arc::new(GitRunner::new());
    let service = GitService::new(Arc::clone(&runner), Arc::clone(&store));

    // 1. 打开、扫描与路径去 UNC 验证
    let opened = store.open_repo(&repo_dir.to_string_lossy(), true).unwrap();
    assert!(!opened.starts_with(r"\\?\"), "UNC prefix must be stripped: {}", opened);

    let (scan_root, scanned) = store.scan_git_repos(&base.to_string_lossy(), 2).unwrap();
    assert_eq!(scan_root, canonicalize_str(&base.to_string_lossy()).unwrap());
    assert_eq!(scanned.len(), 1);
    assert!(scanned[0].already_added);

    rt.block_on(async {
        // 2. 空暂存区提交返回 empty-stage
        let empty_commit = service.commit(&opened, "feat: empty").await.unwrap();
        assert!(!empty_commit.ok);
        assert_eq!(empty_commit.error.as_ref().unwrap().code, "empty-stage");

        // 3. 新增未跟踪 + 修改已跟踪 + 中文路径
        fs::write(repo_dir.join("src").join("app.ts"), "line1\nline2\nline3\n").unwrap();
        fs::write(repo_dir.join("src").join("new.tsx"), "export const x = 1\n").unwrap();

        let status = service.status(&opened).await.unwrap();
        let out = status["output"].as_str().unwrap();
        assert!(out.contains("src/app.ts"));
        assert!(out.contains("src/new.tsx"));
        assert_eq!(status["unstagedStats"]["src/new.tsx"]["insertions"], 1);

        let f_status = service.file_status(&opened).await.unwrap();
        assert_eq!(f_status.entries.len(), 2);

        // 4. 暂存、Diff 作用域、show-index 与 commit
        let st_res = service.stage_file(&opened, "src/app.ts").await.unwrap();
        assert!(st_res.ok);

        let not_in_idx = service.show_index(&opened, "src/new.tsx").await.unwrap_err();
        assert_eq!(not_in_idx.code, "not-in-index");

        let staged_diff = service
            .diff_file(&opened, "src/app.ts", DiffScope::Staged)
            .await
            .unwrap();
        assert!(staged_diff["output"].as_str().unwrap().contains("+line3"));

        let diff_stat = service
            .diff_stat_of(&opened, "src/app.ts", DiffScope::Staged)
            .await
            .unwrap();
        assert_eq!(diff_stat["added"], 1);
        assert_eq!(diff_stat["removed"], 0);

        let commit_ok = service.commit(&opened, "feat: add line3").await.unwrap();
        assert!(commit_ok.ok);

        // 5. graph、branches、commit_detail、commit_file_diff
        let branches = service.branches(&opened).await.unwrap();
        assert!(!branches.current.is_empty());
        assert_eq!(branches.local.len(), 1);

        let graph = service.graph(&opened).await.unwrap();
        assert_eq!(graph.commits.len(), 2);
        let head_sha = &graph.commits[0].sha;

        let detail = service.commit_detail(&opened, head_sha).await.unwrap();
        assert_eq!(detail.files.len(), 1);
        assert_eq!(detail.files[0].path, "src/app.ts");
        assert_eq!(detail.totals.added, 1);

        let file_diff = service
            .commit_file_diff(&opened, head_sha, "src/app.ts", None)
            .await
            .unwrap();
        assert!(!file_diff.old_content.contains("line3"));
        assert!(file_diff.new_content.contains("line3"));

        // 6. stash_push（带 -u 未跟踪）与 stash_summary / stash_pop
        let sp = service.stash_push(&opened, Some("wip stash")).await.unwrap();
        assert!(sp.ok);
        let summary = service.stash_summary(&opened).await.unwrap();
        assert_eq!(summary["entries"], 1);
        assert_eq!(summary["files"], 1);
        let pop = service.stash_pop(&opened).await.unwrap();
        assert!(pop.ok);

        // 7. read_file / save_file / list_dir / 路径越界拦截
        let tree = service.list_dir(&opened, "").await.unwrap();
        assert!(tree.iter().any(|e| e.name == "src" && e.kind == "directory"));
        assert!(!tree.iter().any(|e| e.name == ".git"));

        let outside = service.read_file(&opened, "../state.json").await.unwrap_err();
        assert_eq!(outside.code, "invalid-file");
    });

    let _ = fs::remove_dir_all(&base);
}

#[test]
fn icon_protocol_serves_and_validates() {
    let ok_req = Request::builder()
        .uri("http://fileicons.localhost/typescript.svg")
        .body(Vec::new())
        .unwrap();
    let ok_res = icon_protocol::handle_request(ok_req);
    assert_eq!(ok_res.status(), StatusCode::OK);
    let svg = String::from_utf8(ok_res.into_body()).unwrap();
    assert!(svg.contains("<svg"));

    let bad_req = Request::builder()
        .uri("http://fileicons.localhost/../../secret.svg")
        .body(Vec::new())
        .unwrap();
    let bad_res = icon_protocol::handle_request(bad_req);
    assert_eq!(bad_res.status(), StatusCode::NOT_FOUND);
}
