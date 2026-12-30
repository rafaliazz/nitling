//! Counts the files in the folder of a branch that aren't committed yet.

use super::command::git_without_filters;
use super::repo::{CheckedOut, read_checked_out};

/// Changed files, and new ones that git doesn't ignore. Files inside a submodule don't count.
/// It is a problem when the folder is gone or when it isn't on this branch now, like halfway a rebase.
pub fn count_uncommitted(source: &CheckedOut) -> Result<usize, String> {
    let now = read_checked_out(&source.worktree)?;
    if (&now.git_folder, &now.branch) != (&source.git_folder, &source.branch) {
        return Err(format!("{} isn't checked out there.", source.branch));
    }
    let status = [
        "status",
        "--porcelain",
        "-z",
        "--no-renames",
        "--untracked-files=all",
        "--ignore-submodules=dirty",
    ];
    let files = git_without_filters(&source.worktree, &status)?;
    Ok(files.iter().filter(|byte| **byte == 0).count())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    fn git(repo: &Path, arguments: &[&str]) -> bool {
        let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
        let mut git = Command::new("git");
        git.args(own).args(["-c", "commit.gpgsign=false"]);
        let output = git.args(arguments).current_dir(repo).output().unwrap();
        output.status.success()
    }

    fn new_repo(test_name: &str) -> (PathBuf, PathBuf, CheckedOut) {
        let folder = empty_data_dir(test_name);
        let repo = folder.join("repo");
        fs::create_dir_all(&repo).unwrap();
        assert!(git(&repo, &["init", "-q", "-b", "feat"]));
        fs::write(repo.join(".gitignore"), "ignored\n").unwrap();
        fs::write(repo.join("a.txt"), "one\n").unwrap();
        assert!(git(&repo, &["add", "."]) && git(&repo, &["commit", "-q", "-m", "one"]));
        let source = read_checked_out(&repo).unwrap();
        (folder, repo, source)
    }

    #[test]
    fn changed_and_new_files_count_until_they_are_committed() {
        let (folder, repo, source) = new_repo("uncommitted");
        assert_eq!(count_uncommitted(&source), Ok(0));
        fs::write(repo.join("a.txt"), "two\n").unwrap();
        fs::write(repo.join("ignored"), "x").unwrap();
        fs::create_dir(repo.join("new")).unwrap();
        fs::write(repo.join("new/b.txt"), "x").unwrap();
        fs::write(repo.join("new/staged.txt"), "x").unwrap();
        assert!(git(&repo, &["add", "new/staged.txt"]));
        assert!(git(&repo, &["config", "status.showUntrackedFiles", "no"]));
        assert_eq!(count_uncommitted(&source), Ok(3));
        assert!(git(&repo, &["add", "."]) && git(&repo, &["commit", "-q", "-m", "two"]));
        assert_eq!(count_uncommitted(&source), Ok(0));

        let other = repo.join("other");
        fs::create_dir(&other).unwrap();
        assert!(git(&other, &["init", "-q"]));
        fs::write(other.join("c.txt"), "x").unwrap();
        assert_eq!(count_uncommitted(&source), Ok(1));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_the_folder_of_this_branch_counts() {
        let (folder, repo, source) = new_repo("uncommitted-elsewhere");
        let commit = |text: &str| {
            fs::write(repo.join("a.txt"), text).unwrap();
            git(&repo, &["commit", "-q", "-a", "-m", text])
        };
        assert!(git(&repo, &["switch", "-q", "-c", "other"]) && commit("other\n"));
        fs::write(repo.join("b.txt"), "x").unwrap();
        assert!(count_uncommitted(&source).is_err());

        assert!(git(&repo, &["switch", "-q", "feat"]) && commit("feat\n"));
        assert_eq!(count_uncommitted(&source), Ok(1));
        assert!(!git(&repo, &["merge", "-q", "other"]));
        assert_eq!(count_uncommitted(&source), Ok(2));
        assert!(git(&repo, &["merge", "--abort"]));
        assert!(!git(&repo, &["rebase", "-q", "other"]));
        assert!(count_uncommitted(&source).is_err());

        fs::remove_dir_all(&repo).unwrap();
        assert!(count_uncommitted(&source).is_err());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn counting_runs_no_program_of_the_repo_and_writes_nothing() {
        let (folder, repo, source) = new_repo("uncommitted-hostile");
        fs::write(
            repo.join(".gitattributes"),
            "*.txt filter=a=b\n*.md filter=c\n",
        )
        .unwrap();
        fs::write(repo.join("b.md"), "one\n").unwrap();
        assert!(git(&repo, &["add", "."]) && git(&repo, &["commit", "-q", "-m", "two"]));
        let run = "echo ran >> ../ran; cat";
        for (name, value) in [
            ("filter.a=b.clean", run),
            ("filter.a=b.required", "true"),
            ("filter.c.process", run),
            ("core.fsmonitor", run),
            ("core.hooksPath", "../hooks"),
        ] {
            assert!(git(&repo, &["config", name, value]), "{name}");
        }
        fs::create_dir(folder.join("hooks")).unwrap();
        let hook = folder.join("hooks/post-index-change");
        fs::write(&hook, "#!/bin/sh\necho ran >> ../ran\n").unwrap();
        #[cfg(unix)]
        fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        for name in ["a.txt", "b.md"] {
            fs::write(repo.join(name), "two\n").unwrap();
        }
        let index = fs::read(repo.join(".git/index")).unwrap();

        assert_eq!(count_uncommitted(&source), Ok(2));
        assert!(!folder.join("ran").exists());
        assert_eq!(fs::read(repo.join(".git/index")).unwrap(), index);
        git(&repo, &["status"]);
        assert!(folder.join("ran").exists(), "Plain git does run them");
        fs::remove_dir_all(folder).unwrap();
    }
}
