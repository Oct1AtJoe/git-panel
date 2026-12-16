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

fn git_init(dir: &PathBuf) {
    fs::create_dir_all(dir).unwrap();
    let status = Command::new("git")
        .args(["init", "--quiet"])
        .current_dir(dir)
        .env_remove("GIT_CONFIG_COUNT")
        .env_remove("GIT_CONFIG_VALUE_0")
        .status()
        .expect("git init failed to spawn");
    assert!(status.success(), "git init failed in {:?}", dir);
}

#[test]
fn scan_discovers_nested_repos() {
    let base = make_temp_dir("scan_nested");
    let parent = base.join("A");
    git_init(&parent);
    git_init(&parent.join("A1"));
    git_init(&parent.join("packages").join("A2"));
    // submodule 风格 .git 文件
    let submod = parent.join("submod");
    fs::create_dir_all(&submod).unwrap();
    fs::write(submod.join(".git"), "gitdir: ../.git/modules/submod\n").unwrap();

    let store = ConfigStore::new(Some(base.join("state.json")));
    let (_root, found) = store
        .scan_git_repos(&base.to_string_lossy(), 3)
        .unwrap();
    let names: Vec<String> = found.iter().map(|r| r.name.clone()).collect();
    for expected in ["A", "A1", "A2", "submod"] {
        assert!(
            names.iter().any(|n| n == expected),
            "missing nested repo {} in {:?}",
            expected,
            names
        );
    }
    assert_eq!(found.len(), 4, "unexpected scan results: {:?}", names);
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn discover_nested_repos_assigns_nearest_parent_and_avoids_prefix_confusion() {
    let base = make_temp_dir("discover_nested");
    let a = base.join("A");
    git_init(&a);
    let a1 = a.join("A1");
    git_init(&a1);
    let a1_sub = a1.join("sub");
    git_init(&a1_sub);
    let a2 = a.join("packages").join("A2");
    git_init(&a2);
    let other = base.join("A_other");
    git_init(&other);
    let other_child = other.join("child");
    git_init(&other_child);

    let store = ConfigStore::new(Some(base.join("state.json")));
    store.open_repo(&a.to_string_lossy(), false).unwrap();
    store.open_repo(&other.to_string_lossy(), false).unwrap();

    let nested = store.discover_nested_repos(3);
    let canon = |p: &PathBuf| canonicalize_str(&p.to_string_lossy()).unwrap();
    let find = |p: &PathBuf| {
        let target = canon(p);
        nested
            .iter()
            .find(|n| canonicalize_str(&n.path).unwrap() == target)
            .cloned()
    };

    let n_a1 = find(&a1).expect("A1 should be discovered");
    assert_eq!(canonicalize_str(&n_a1.parent_path).unwrap(), canon(&a));
    assert_eq!(n_a1.relative_path, "A1");

    let n_a1_sub = find(&a1_sub).expect("A1/sub should be discovered");
    assert_eq!(canonicalize_str(&n_a1_sub.parent_path).unwrap(), canon(&a1));
    assert_eq!(n_a1_sub.relative_path, "sub");

    let n_a2 = find(&a2).expect("A2 should be discovered");
    assert_eq!(canonicalize_str(&n_a2.parent_path).unwrap(), canon(&a));
    assert_eq!(n_a2.relative_path, "packages/A2");

    let n_other_child = find(&other_child).expect("A_other/child should be discovered");
    assert_eq!(
        canonicalize_str(&n_other_child.parent_path).unwrap(),
        canon(&other)
    );
    assert_eq!(n_other_child.relative_path, "child");

    // A 不是 A_other 的祖先：A_other 及其子仓库的 parent 绝不能是 A
    for n in &nested {
        let parent = canonicalize_str(&n.parent_path).unwrap();
        if parent == canon(&a) {
            assert!(
                canonicalize_str(&n.path).unwrap().starts_with(&canon(&a)),
                "{} misattributed to A",
                n.path
            );
        }
    }
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn nested_repo_select_alias_and_group_remove() {
    let base = make_temp_dir("nested_store");
    let a = base.join("A");
    git_init(&a);
    let a1 = a.join("A1");
    git_init(&a1);
    let a1_sub = a1.join("sub");
    git_init(&a1_sub);
    let a_exp = a.join("explicit_child");
    git_init(&a_exp);
    let b = base.join("B");
    git_init(&b);

    let store = ConfigStore::new(Some(base.join("state.json")));
    let a_str = store.open_repo(&a.to_string_lossy(), true).unwrap();
    store.open_repo(&a_exp.to_string_lossy(), false).unwrap();
    let b_str = store.open_repo(&b.to_string_lossy(), false).unwrap();

    let a1_str = canonicalize_str(&a1.to_string_lossy()).unwrap();
    let a1_sub_str = canonicalize_str(&a1_sub.to_string_lossy()).unwrap();

    // require_workspace 放行嵌套子仓库，拒绝无关普通目录
    assert!(store.require_workspace(&a1_str).is_ok());
    assert!(store.require_workspace(&a1_sub_str).is_ok());
    let plain = base.join("plain");
    fs::create_dir_all(&plain).unwrap();
    assert!(store.require_workspace(&plain.to_string_lossy()).is_err());

    // select_repo 放行嵌套子仓库且不污染 repo_entries
    assert!(store.select_repo(&a1_str));
    let snap = store.get_snapshot();
    assert_eq!(snap.active_repo, a1_str);
    assert!(!snap.repo_entries.iter().any(|e| e.path == a1_str));

    // update_repo 持久化 nested_aliases，忽略 pinned 且不写入 repo_entries
    assert!(store.update_repo(&a1_str, Some("子一号".to_string()), Some(true)));
    let snap = store.get_snapshot();
    assert_eq!(
        snap.nested_aliases.get(&a1_str).map(|s| s.as_str()),
        Some("子一号")
    );
    assert!(!snap.repo_entries.iter().any(|e| e.path == a1_str));
    assert!(snap.repo_entries.iter().all(|e| e.pinned != Some(true)));
    let persisted = fs::read_to_string(base.join("state.json")).unwrap();
    assert!(persisted.contains("nestedAliases"));
    assert!(persisted.contains("子一号"));

    // 清除别名
    assert!(store.update_repo(&a1_str, Some(String::new()), None));
    assert!(store
        .get_snapshot()
        .nested_aliases
        .get(&a1_str)
        .is_none());
    assert!(store.update_repo(&a1_sub_str, Some("孙仓库".to_string()), None));

    // remove_repo(A) 清理显式子条目、nested_aliases 并重算 active_repo
    store.select_repo(&a1_str);
    store.remove_repo(&a_str);
    let snap = store.get_snapshot();
    assert!(!snap.repo_entries.iter().any(|e| e.path == a_str));
    assert!(!snap
        .repo_entries
        .iter()
        .any(|e| e.path == canonicalize_str(&a_exp.to_string_lossy()).unwrap()));
    assert!(!snap.nested_aliases.contains_key(&a1_sub_str));
    assert!(!snap.nested_aliases.contains_key(&a1_str));
    assert_eq!(snap.active_repo, b_str);
    let _ = fs::remove_dir_all(&base);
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
