use std::fs;
use std::path::{Path, PathBuf};

pub const PROGRAM: &str = env!("CARGO_BIN_EXE_nitling");
const BRANCH: &str = r#"{"id":"app-feat","title":"Feat","base":"main","repo":"app",
    "git_folder":"/no-such-folder/.git","worktree":"/no-such-folder","branch":"feat"}"#;
const REVIEW: &str = r#"{"branch":"feat","base":"main","comments":[
    {"path":"a.txt","commit":"abc","lines":[],"text":"Why twice?"}]}"#;

pub fn empty_folder(test_name: &str) -> PathBuf {
    let name = format!("nitling-{test_name}-{}", std::process::id());
    let folder = std::env::temp_dir().join(name);
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).unwrap();
    folder
}

pub fn data_dir_with_branch(test_name: &str) -> PathBuf {
    let data_dir = empty_folder(test_name);
    fs::create_dir_all(data_dir.join("branches")).unwrap();
    fs::create_dir_all(data_dir.join("sent/app-feat")).unwrap();
    fs::write(data_dir.join("branches/app-feat.json"), BRANCH).unwrap();
    data_dir
}

pub fn send_comment(data_dir: &Path) -> PathBuf {
    let file = data_dir.join("sent/app-feat/0001.json");
    fs::write(&file, REVIEW).unwrap();
    file
}
